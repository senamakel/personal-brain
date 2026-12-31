import type { Db } from './db.ts'
import { withheld } from './ai/access.ts'
import { embedConfig } from './documents/config.ts'
import { countDocuments } from './documents/embed.ts'
import { AGENTS, CLEANERS, CRITIC, DOCUMENT_BUILDER, embeddingModel, EXTRACTORS, factModel, jsonlReader, SOURCES, type ToolInfo } from './ingest/catalog.ts'

export const pipelineTypes = /* GraphQL */ `
  "How one source's data gets in, and how far it has been processed"
  type Pipeline {
    "A person's source and their messages' channel"
    source: String!
    label: String!
    "active: has data, which can be only notes or events. ready: a reader exists, no data yet. planned: no reader yet."
    status: String!
    "How to get the data in, or null if planned"
    command: String
    people: Int!
    messages: Int!
    "When new people were last added"
    lastImportAt: String
    stages: [Stage!]!
  }
  "Import counts people and messages, clean and extract count messages, embed counts documents, and agents counts jobs"
  type Stage {
    "import, clean, extract, embed or agents"
    key: String!
    label: String!
    done: Int!
    pending: Int!
    "Only tracked for agents. A failed extraction stays pending."
    failed: Int!
    "Messages kept away from AI, by person or because the source is off. Only for extract and embed."
    skipped: Int!
    "Only stored for agents"
    tokens: Int!
    cost: Float!
    "What this stage produced: people and messages, facts, documents, or insights"
    output: Int!
    tools: [Tool!]!
  }
  "Counts are null when they aren't tracked per tool"
  type Tool {
    name: String!
    "reader, rule, model or agent"
    kind: String!
    description: String!
    done: Int
    pending: Int
    failed: Int
    output: Int
  }
  extend type Query {
    "Active ones first, then ready, then planned"
    pipelines: [Pipeline!]!
  }
`

type Counts = { done?: number; pending?: number; failed?: number; skipped?: number; tokens?: number; cost?: number; output?: number }
type PeopleRow = { source: string; n: number; last: string }
type MessageRow = { source: string; n: number; cleaned: number; extracted: number }
type FactRow = { source: string; origin: string; kind: string; n: number }
type JobRow = { source: string; kind: string; done: number; pending: number; failed: number; tokens: number; cost: number }
type InsightRow = { source: string; agent: string; n: number }

export const labelOf = (source: string) => (Object.hasOwn(SOURCES, source) ? SOURCES[source].label : source.charAt(0).toUpperCase() + source.slice(1))
const STATUSES = ['active', 'ready', 'planned']
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const stage = (key: string, label: string, counts: Counts, tools: (ToolInfo & Counts)[]) => ({
  key, label, done: 0, pending: 0, failed: 0, skipped: 0, tokens: 0, cost: 0, output: 0, ...counts, tools,
})

export function pipelines(db: Db) {
  const all = <T>(sql: string) => db.prepare(sql).all() as T[]
  const people = all<PeopleRow>("SELECT source, count(*) AS n, max(created_at) AS last FROM people WHERE source <> 'manual' GROUP BY 1")
  const messages = all<MessageRow>(
    `SELECT channel AS source, count(*) AS n, count(clean_body) AS cleaned, count(extracted_at) AS extracted
     FROM messages WHERE channel <> 'manual' GROUP BY 1`,
  )
  const facts = all<FactRow>('SELECT p.source, f.origin, f.kind, count(*) AS n FROM facts f JOIN people p ON p.id = f.person_id GROUP BY 1, 2, 3')
  const jobs = all<JobRow>(
    `SELECT p.source, j.kind, sum(j.status = 'done') AS done, sum(j.status IN ('queued', 'running') AND j.id IN (SELECT id FROM ai_jobs)) AS pending,
       sum(j.status = 'failed') AS failed, sum(j.tokens) AS tokens, sum(j.cost) AS cost
     FROM jobs j JOIN people p ON p.id = j.person_id GROUP BY 1, 2`,
  )
  // Some sources have neither people nor messages, such as Notion.
  const others = all<{ source: string }>("SELECT DISTINCT scope AS source FROM notes WHERE scope <> 'world' UNION SELECT source FROM events").map((r) => r.source)
  // The follow-up agent also does the second looks.
  const insights = all<InsightRow>(
    `SELECT p.source, CASE i.created_by WHEN 'second-look' THEN 'follow-up' ELSE i.created_by END AS agent, count(DISTINCT i.id) AS n
     FROM insights i JOIN insight_people ip ON ip.insight_id = i.id JOIN people p ON p.id = ip.person_id GROUP BY 1, 2`,
  )

  const embedder = embedConfig()
  const documents = countDocuments(db, embedder)
  const unread = new Map(all<{ source: string; n: number }>('SELECT channel AS source, count(*) AS n FROM ai_messages WHERE extracted_at IS NULL GROUP BY 1').map((r) => [r.source, r.n]))
  const kept = new Map(withheld(db).map((w) => [w.source, w.off ? w.messages : w.privateMessages]))

  const sources = new Set([...Object.keys(SOURCES), ...people.map((p) => p.source), ...messages.map((m) => m.source), ...others])
  return [...sources]
    .map((source) => {
      const from = <T extends { source: string }>(rows: T[]) => rows.filter((r) => r.source === source)
      const [{ n: persons, last } = { n: 0, last: null }] = from(people)
      const [{ n: texts, cleaned, extracted } = { n: 0, cleaned: 0, extracted: 0 }] = from(messages)
      const { documents: texted, vectors } = documents.find((d) => d.scope === source) ?? { documents: 0, vectors: 0 }
      const known = Object.hasOwn(SOURCES, source) ? SOURCES[source] : undefined
      const active = persons + texts > 0 || others.includes(source)
      const reader = known?.reader ?? (active ? jsonlReader(source) : undefined)
      const { command = null, ...readerTool } = reader ?? {}

      const byRule = from(facts).filter((f) => f.origin === 'rule')
      const byModel = from(facts).filter((f) => f.origin !== 'rule')
      const cleaning = { done: cleaned, pending: texts - cleaned }
      const agents = Object.entries(AGENTS).map(([kind, tool]) => ({
        tool,
        output: sum(from(insights).filter((i) => i.agent === kind).map((i) => i.n)),
        job: from(jobs).find((j) => j.kind === kind) ?? { done: 0, pending: 0, failed: 0, tokens: 0, cost: 0 },
      }))
      const jobTotal = (key: 'done' | 'pending' | 'failed' | 'tokens' | 'cost') => sum(agents.map((a) => a.job[key]))

      return {
        source,
        label: labelOf(source),
        status: active ? 'active' : reader ? 'ready' : 'planned',
        command,
        people: persons,
        messages: texts,
        lastImportAt: last,
        stages: [
          // Which reader brought something in isn't recorded, so it has no counts of its own.
          stage('import', 'Import', { done: persons + texts, output: persons + texts }, reader ? [readerTool as ToolInfo] : []),
          stage('clean', 'Clean', { ...cleaning, output: sum(byRule.map((f) => f.n)) }, [
            ...CLEANERS.map((tool) => ({ ...tool, ...cleaning })),
            ...Object.entries(EXTRACTORS).map(([kind, tool]) => ({ ...tool, output: sum(byRule.filter((f) => f.kind === kind).map((f) => f.n)) })),
          ]),
          stage('extract', 'Extract facts', { done: extracted, pending: unread.get(source) ?? 0, skipped: kept.get(source) ?? 0, output: sum(byModel.map((f) => f.n)) },
            byModel.length
              ? [...new Set(byModel.map((f) => f.origin))].map((model) => ({
                  ...factModel(model), output: sum(byModel.filter((f) => f.origin === model).map((f) => f.n)),
                }))
              : [{ ...factModel(), output: 0 }],
          ),
          stage('embed', 'Embed', { done: vectors, pending: texted - vectors, skipped: kept.get(source) ?? 0, output: texted }, [
            { ...DOCUMENT_BUILDER, done: texted },
            { ...embeddingModel(embedder?.model), done: vectors, pending: texted - vectors },
          ]),
          stage('agents', 'Find insights', {
            done: jobTotal('done'), pending: jobTotal('pending'), failed: jobTotal('failed'),
            tokens: jobTotal('tokens'), cost: jobTotal('cost'), output: sum(agents.map((a) => a.output)),
          }, [
            ...agents.map(({ tool, output, job: { done, pending, failed } }) => ({ ...tool, done, pending, failed, output })),
            CRITIC,
          ]),
        ],
      }
    })
    // Sorting is stable, so sources without data stay in the order of the catalog.
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || b.people + b.messages - a.people - a.messages)
}
