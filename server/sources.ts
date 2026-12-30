import type { Db } from './db.ts'
import { labelOf, pipelines } from './pipelines.ts'

export const sourceTypes = /* GraphQL */ `
  "What came in from one place, and how fresh it is"
  type Source {
    "A person's source and their messages' channel"
    source: String!
    label: String!
    "active: has data. ready: a reader exists, no data yet. planned: no reader yet."
    status: String!
    "How to get the data in, or null if planned"
    command: String
    people: Int!
    received: Int!
    sent: Int!
    notes: Int!
    "Meetings and calls"
    events: Int!
    "The first and the latest that has happened"
    firstEventAt: String
    lastEventAt: String
    facts: Int!
    "The facts that are needs, offers and plans"
    signals: Int!
    insights: Int!
    "The insights that are neither done nor dismissed"
    openInsights: Int!
    firstMessageAt: String
    lastMessageAt: String
    "Messages the fact extractor is done with, including those too short to be worth sending to a model"
    read: Int!
    "The last import that worked. Null if none was recorded."
    lastImportAt: String
    "Newest first"
    imports: [Import!]!
    "Whoever came in before imports were recorded, or null"
    unrecorded: Unrecorded
  }
  "One file given to pnpm ingest. A file with several sources counts as one import for each."
  type Import {
    id: ID!
    "Null if it failed before saying what is in the file"
    source: String
    "Its name, without the folder"
    file: String!
    startedAt: String!
    "Null while it runs, and for good if it was killed"
    endedAt: String
    "New ones"
    people: Int!
    "New ones"
    messages: Int!
    "New ones"
    notes: Int!
    "New ones"
    events: Int!
    "Nothing is stored when an import fails"
    error: String
  }
  type Unrecorded {
    people: Int!
    "When the first of them was added"
    firstAt: String!
    lastAt: String!
  }
  extend type Query {
    "Active ones first, then ready, then planned. People added by hand are not a source."
    sources: [Source!]!
    "Imports that belong to no active source, mostly because they failed. Newest first."
    strayImports: [Import!]!
  }
`

type MessageRow = { source: string; received: number; sent: number; first: string | null; last: string | null }
type FactRow = { source: string; n: number; signals: number }
type InsightRow = { source: string; n: number; open: number }
type Import = {
  id: number; source: string | null; file: string; startedAt: string; endedAt: string | null
  people: number; messages: number; notes: number; events: number; error: string | null; accountId: number | null
}
type Unrecorded = { source: string; people: number; firstAt: string; lastAt: string }

const imports = (db: Db) =>
  db.prepare('SELECT id, source, file, started_at AS startedAt, ended_at AS endedAt, people, messages, notes, events, error, account_id AS accountId FROM imports ORDER BY id DESC').all() as Import[]

export function sources(db: Db) {
  const all = <T extends { source: string }>(sql: string) => new Map((db.prepare(sql).all() as T[]).map((row) => [row.source, row]))
  const messages = all<MessageRow>(
    // Anything can be in sent_at, so only what looks like a date counts.
    `SELECT channel AS source, sum(NOT from_me) AS received, sum(from_me) AS sent,
       min(sent_at) FILTER (WHERE sent_at GLOB '[12][0-9][0-9][0-9]-*') AS first, max(sent_at) FILTER (WHERE sent_at GLOB '[12][0-9][0-9][0-9]-*') AS last
     FROM messages GROUP BY 1`,
  )
  const facts = all<FactRow>(
    "SELECT p.source, count(*) AS n, sum(f.kind IN ('need', 'offer', 'plan')) AS signals FROM facts f JOIN people p ON p.id = f.person_id GROUP BY 1",
  )
  const insights = all<InsightRow>(
    `SELECT p.source, count(DISTINCT i.id) AS n, count(DISTINCT i.id) FILTER (WHERE coalesce(i.props ->> '$.status', 'open') = 'open') AS open
     FROM insights i JOIN insight_people ip ON ip.insight_id = i.id JOIN people p ON p.id = ip.person_id GROUP BY 1`,
  )
  // Importing always gives people an id from their source. Those without one were added through the API.
  const unrecorded = all<Unrecorded>(
    `SELECT p.source, count(*) AS people, min(created_at) AS firstAt, max(created_at) AS lastAt
     FROM people p LEFT JOIN (SELECT source, min(started_at) AS since FROM imports GROUP BY 1) i ON i.source = p.source
     WHERE external_id IS NOT NULL AND (since IS NULL OR created_at < since) GROUP BY 1`,
  )
  // The world scope is what you write yourself.
  const notes = all<{ source: string; n: number }>("SELECT scope AS source, count(*) AS n FROM notes WHERE scope NOT IN ('world', 'manual') GROUP BY 1")
  const events = all<{ source: string; n: number; first: string; last: string | null }>(
    `SELECT source, count(*) AS n, min(starts_at) AS first, max(CASE WHEN repeats IS NULL THEN starts_at WHEN next_at <= now THEN next_at ELSE last_at END) FILTER (WHERE repeats IS NOT NULL OR starts_at <= now) AS last
     FROM events, (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS now) GROUP BY 1`,
  )
  const history = imports(db)

  const processed = pipelines(db)
  // Pipelines only knows sources with people or messages, but some have nothing but notes or calls.
  const known = new Set(processed.map((p) => p.source))
  const others = [...new Set([...notes.keys(), ...events.keys()])].filter((source) => !known.has(source))
    .map((source) => ({ source, label: labelOf(source), status: 'active', command: null, people: 0, stages: [] }))
  const rows = [...processed.map((p) => (notes.has(p.source) || events.has(p.source) ? { ...p, status: 'active' } : p)), ...others]
  return [...rows.filter((p) => p.status === 'active'), ...rows.filter((p) => p.status !== 'active')].map(({ source, label, status, command, people, stages }) => {
    const { received = 0, sent = 0, first = null, last = null } = messages.get(source) ?? {}
    const mine = history.filter((i) => i.source === source)
    return {
      source, label, status, command, people, received, sent,
      notes: notes.get(source)?.n ?? 0,
      events: events.get(source)?.n ?? 0,
      firstEventAt: events.get(source)?.first ?? null,
      lastEventAt: events.get(source)?.last ?? null,
      facts: facts.get(source)?.n ?? 0,
      signals: facts.get(source)?.signals ?? 0,
      insights: insights.get(source)?.n ?? 0,
      openInsights: insights.get(source)?.open ?? 0,
      firstMessageAt: first,
      lastMessageAt: last,
      read: stages.find((s) => s.key === 'extract')?.done ?? 0,
      lastImportAt: mine.find((i) => i.endedAt && !i.error)?.endedAt ?? null,
      imports: mine,
      unrecorded: unrecorded.get(source) ?? null,
    }
  })
}

export function strayImports(db: Db) {
  const active = new Set(db.prepare('SELECT source FROM people UNION SELECT channel FROM messages UNION SELECT scope FROM notes UNION SELECT source FROM events').all().map((row) => row.source))
  const history = imports(db)
  return history.filter((i) =>
    i.source === null
      // Solved once the same file went in after all.
      ? !history.some((later) => later.id > i.id && later.file === i.file && later.endedAt && !later.error)
      : !active.has(i.source),
  )
}
