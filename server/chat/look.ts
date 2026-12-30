import { deep, withheld } from '../ai/access.ts'
import { contactWith } from '../events.ts'
import type { Db } from '../db.ts'
import { hideContacts } from '../documents/text.ts'
import { SOURCES } from '../ingest/catalog.ts'
import { dashboardResolvers } from '../dashboard.ts'
import { pipelines } from '../pipelines.ts'
import { openGroup } from '../groups.ts'
import { isPrivate, parseProps, tagsOf } from '../props.ts'
import { topics } from '../topics.ts'
import { usageResolvers } from '../usage.ts'
import { cut, day, findFacts, matcher, showMessage } from './find.ts'

// Reading one thing in full, and the numbers behind the other pages of the dashboard.

type Row = Record<string, any>
const PROFILE_CHARS = 14_000

export function readPerson(db: Db, today: Date, id: number, options: { messages?: number; before?: string } = {}) {
  const p = db.prepare("SELECT * FROM people WHERE id = ? AND NOT (source = 'manual' AND external_id IS 'me')").get(id) as Row | undefined
  if (!p) return null
  const { tags: _, ...props } = parseProps(p.props)
  const totals = db.prepare('SELECT count(*) AS total, coalesce(sum(from_me), 0) AS sent, min(sent_at) AS first, max(sent_at) AS last FROM direct_messages WHERE person_id = ?').get(id) as Row
  const latest = db
    .prepare(`SELECT id, from_me AS fromMe, sent_at AS sentAt, clean_body AS text FROM direct_messages WHERE person_id = ?1 AND clean_body <> '' AND (?2 IS NULL OR sent_at < ?2) ORDER BY sent_at DESC, id DESC LIMIT ?3`)
    .all(id, options.before ?? null, options.messages ?? 25) as { id: number; fromMe: number; sentAt: string; text: string }[]
  const messages: object[] = []
  let size = 0
  for (const m of latest) {
    size += Math.min(m.text.length, 800)
    if (size > PROFILE_CHARS) break
    messages.unshift(showMessage({ ...m, name: p.name }, today, 800))
  }
  const known = db
    .prepare(
      `SELECT p.id AS person_id, p.name, count(*) OVER () AS total FROM connections c JOIN people p ON p.id = CASE c.source_id WHEN ?1 THEN c.target_id ELSE c.source_id END
       WHERE ?1 IN (c.source_id, c.target_id) AND NOT (p.source = 'manual' AND p.external_id IS 'me') ORDER BY c.strength DESC LIMIT 10`,
    )
    .all(id) as Row[]
  // What you wrote about them yourself. The tag is meant for notes, but anyone who writes it here means it too.
  const notes = p.notes && !isPrivate({ title: '', body: p.notes, props: {} }) ? cut(p.notes, 1_000) : undefined
  const { facts, total: factTotal } = findFacts(db, today, { person_id: id }, 40)
  const met = contactWith(db, id, today)
  return {
    person_id: p.id, name: p.name, role: p.role, company: p.company, source: p.source, tags: tagsOf(parseProps(p.props)),
    topic: topics(db).find((t) => t.people.includes(String(id)))?.name ?? null,
    ...(Object.keys(props).length && { properties: deep(props, hideContacts) }),
    ...(notes && { notes_by_the_user: notes }),
    facts_in_total: factTotal,
    facts: facts.map(({ kind, value, message_id, date, said_in_a_group }) => ({ kind, value, message_id, date, ...(said_in_a_group && { said_in_a_group }) })),
    insights: findInsights(db, today, { person_id: id, status: 'any' }, 10).insights,
    knows: { total: known[0]?.total ?? 0, closest: known.map(({ person_id, name }) => ({ person_id, name })) },
    ...(met && { meetings_and_calls: { ...met, note: 'Only dates and counts. last_contact is about messages.' } }),
    messages_in_total: totals.total, written_by_the_user: totals.sent, first_contact: day(totals.first), last_contact: day(totals.last),
    messages_shown: messages.length,
    // Oldest first.
    messages,
  }
}

export type InsightFilter = { status?: 'open' | 'done' | 'dismissed' | 'any'; about?: string; person_id?: number; source?: string; found_by?: string }
export function findInsights(db: Db, today: Date, filter: InsightFilter, limit = 10) {
  const rows = db
    .prepare(
      `SELECT id, title, body, score, created_by AS foundBy, created_at AS createdAt, coalesce(props ->> '$.status', 'open') AS status,
         (SELECT json_group_array(json_object('person_id', p.id, 'name', p.name)) FROM insight_people JOIN people p ON p.id = person_id WHERE insight_id = insights.id) AS people
       FROM insights WHERE (?1 IS NULL OR id IN (SELECT insight_id FROM insight_people WHERE person_id = ?1))
         AND (?2 IS NULL OR id IN (SELECT insight_id FROM insight_people JOIN people p ON p.id = person_id WHERE p.source = ?2)) AND (?3 IS NULL OR created_by = ?3)
       ORDER BY score DESC, id DESC`,
    )
    .all(filter.person_id ?? null, filter.source ?? null, filter.found_by ?? null) as Row[]
  const about = matcher(filter.about ?? '')
  const matching = rows.filter((i) => about(`${i.title}\n${i.body}\n${i.people}`))
  const byStatus: Record<string, number> = {}
  for (const i of matching) byStatus[i.status] = (byStatus[i.status] ?? 0) + 1
  const status = filter.status ?? 'open'
  const found = matching.filter((i) => status === 'any' || i.status === status)
  const evidence = db.prepare(
    `SELECT m.id, m.from_me AS fromMe, m.sent_at AS sentAt, coalesce(m.clean_body, '') AS text, p.name, g.name AS groupName FROM insight_messages c JOIN messages m ON m.id = c.message_id
     JOIN people p ON p.id = m.person_id LEFT JOIN groups g ON g.id = m.group_id WHERE c.insight_id = ? AND ${openGroup('m.group_id')} ORDER BY m.sent_at LIMIT 4`,
  )
  const insights = found.slice(0, limit).map((i) => ({
    insight_id: i.id, title: i.title, body: cut(i.body, 500), score: i.score, status: i.status, found_by: i.foundBy, found_on: day(i.createdAt),
    people: JSON.parse(i.people) as { person_id: number; name: string }[],
    evidence: (evidence.all(i.id) as any[]).map((m) => showMessage(m, today, 250)),
  }))
  return { total: found.length, by_status: byStatus, shown: insights.length, cut_off: found.length > insights.length, insights }
}

export function readNotes(db: Db, includeDone: boolean) {
  const rows = db.prepare("SELECT kind, title, body, done, props FROM notes WHERE scope = 'world' ORDER BY done, id").all() as Row[]
  const shared = rows.filter((n) => !isPrivate({ title: n.title, body: n.body, props: parseProps(n.props) }))
  // "main", because on the chat's connection the plain table has no private ones.
  const { n: all } = db.prepare("SELECT count(*) AS n FROM main.notes WHERE scope = 'world'").get() as { n: number }
  const wanted = shared.filter((n) => includeDone || !n.done)
  const notes = wanted.slice(0, 40).map((n) => ({ kind: n.kind, title: n.title, body: cut(n.body, 800), done: Boolean(n.done), tags: tagsOf(parseProps(n.props)) }))
  return { total: wanted.length, shown: notes.length, private_notes_you_cannot_see: all - shared.length, notes }
}

export function statistics(db: Db, source: string | null) {
  const { Query } = dashboardResolvers(db)
  const { activity, factKinds, ...totals } = Query.stats(null, { scope: source })
  const years: Record<string, { sent: number; received: number }> = {}
  for (const { month, sent, received } of activity as Row[]) {
    const year = (years[month.slice(0, 4)] ??= { sent: 0, received: 0 })
    year.sent += sent
    year.received += received
  }
  const ids = new Set((db.prepare('SELECT id FROM people WHERE ?1 IS NULL OR source = ?1').all(source) as { id: number }[]).map((p) => String(p.id)))
  return {
    counted_in: source ?? 'all sources',
    people: totals.people, people_the_user_wrote_to: totals.talkedTo, messages: totals.messages, facts: totals.facts, insights: totals.insights,
    people_and_messages_by_source: db
      .prepare(
        `SELECT source, count(*) AS people, (SELECT count(*) FROM direct_messages WHERE channel = p.source) AS messages
         FROM people p WHERE NOT (source = 'manual' AND external_id IS 'me') AND (?1 IS NULL OR source = ?1) GROUP BY source ORDER BY 2 DESC`,
      )
      .all(source),
    // A person is in one topic at most, so these don't overlap.
    topics: topics(db).map((t) => ({ topic: t.name, people: t.people.filter((id) => ids.has(id)).length })),
    tags: (Query.tags(null, { scope: source }) as Row[]).slice(0, 40).map((t) => ({ tag: t.name, people: t.count })),
    facts_by_kind: Object.fromEntries((factKinds as Row[]).map((k) => [k.name, k.count])),
    insights_by_status: findInsights(db, new Date(), { status: 'any', source: source ?? undefined }, 0).by_status,
    messages_by_year: years,
    messages_by_month: (activity as Row[]).slice(-12),
  }
}

/** What the model can say about the gaps: how many, never who. A source is named only if it is one of the well-known ones. */
export function keptAway(db: Db) {
  const all = withheld(db)
  const off = all.filter((w) => w.off)
  return {
    people_kept_private: all.reduce((n, w) => n + w.privatePeople, 0),
    sources_switched_off: off.length,
    ...(off.length && { switched_off: off.map((w) => w.source).filter((s) => Object.hasOwn(SOURCES, s)) }),
  }
}

export function pipelineStatus(db: Db) {
  const off = new Set(withheld(db).filter((w) => w.off).map((w) => w.source))
  const failed = db.prepare("SELECT kind, error, count(*) AS jobs FROM jobs WHERE status = 'failed' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 5").all() as Row[]
  return {
    not_visible_to_you: keptAway(db),
    sources: pipelines(db).filter((p) => !off.has(p.source)).map((p) => ({
      source: p.source, status: p.status, people: p.people, messages: p.messages, last_import: day(p.lastImportAt),
      ...(p.status === 'active' && { stages: p.stages.map(({ key, done, pending, failed, output }) => ({ stage: key, done, pending, failed, output })) }),
      ...(p.status === 'ready' && { how_to_import: p.command }),
    })),
    failed_jobs: failed.map((f) => ({ ...f, error: cut(f.error ?? '', 200) })),
    meaning: 'import brings people and messages in, clean strips them, extract finds facts with a model, agents look for insights.',
  }
}

const round = (dollars: number) => Number(dollars.toPrecision(3))
/** Everything the models cost, added up here so that the model doesn't have to. */
export async function costs(db: Db, range: 'DAY' | 'WEEK' | 'MONTH' | 'ALL') {
  const { traced, untraced, status, problem } = (await usageResolvers(db).Query.usage(null, { range })) as Row
  const groups = (traced?.groups ?? []) as Row[]
  const by = (key: string) => {
    const totals: Record<string, { dollars: number; tokens: number; calls: number; failed: number }> = {}
    for (const g of groups) {
      const t = (totals[g[key]] ??= { dollars: 0, tokens: 0, calls: 0, failed: 0 })
      t.dollars += g.cost
      t.tokens += g.inputTokens + g.outputTokens
      t.calls += g.calls
      t.failed += g.errors
    }
    return Object.fromEntries(Object.entries(totals).map(([k, t]) => [k, { ...t, dollars: round(t.dollars) }]))
  }
  const recorded = groups.reduce((sum, g) => sum + g.cost, 0)
  const other = untraced.cost + untraced.answersCost
  return {
    period: { DAY: 'last 24 hours', WEEK: 'last 7 days', MONTH: 'last 30 days', ALL: 'all time' }[range],
    ...(traced
      ? { recorded_dollars: round(recorded), by_stage: by('stage'), by_agent: by('agent'), by_model: by('model') }
      : { recorded_dollars: null, why: { off: 'Langfuse, which records costs, is not set up', down: 'Langfuse, which records costs, is not running' }[status as string] ?? problem }),
    not_recorded: { dollars: round(other), agent_jobs: { jobs: untraced.jobs, dollars: round(untraced.cost) }, chat_answers: { answers: untraced.answers, dollars: round(untraced.answersCost) }, when: 'all time, the dates are unknown' },
    ...(range === 'ALL' && { total_known_dollars: round(recorded + other) }),
    ...(untraced.messages > 0 && { unknown: `${untraced.messages} messages were read by the fact extractor before costs were recorded. What that cost is unknown.` }),
    stages: 'extract finds facts in messages, agents look for insights, chat is this conversation and others like it.',
  }
}

/** Kept apart from everything else, so that addresses and numbers only go to the model when they are needed. */
export function contactDetails(db: Db, ids: number[]) {
  const people = db
    .prepare(
      `SELECT id AS person_id, name, email, (SELECT json_group_array(json_object('kind', kind, 'value', value, 'message_id', message_id)) FROM facts
         WHERE person_id = people.id AND kind IN ('email', 'phone', 'link')) AS found
       FROM people WHERE id IN (SELECT value FROM json_each(?)) AND NOT (source = 'manual' AND external_id IS 'me')`,
    )
    .all(JSON.stringify(ids)) as Row[]
  return { people: people.map(({ found, ...p }) => ({ ...p, found_in_messages: JSON.parse(found) })) }
}
