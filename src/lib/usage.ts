import type { NameCount, PersonRef } from '@/lib/api'
import { dollars, plural, short } from '@/lib/format'

/** What a group of calls used, and how the Usage page adds it up. */
export type Amounts = { calls: number; failed: number; inputTokens: number; outputTokens: number; cost: number; unpriced: number; ms: number }
export type AiPlace = 'openrouter' | 'local' | 'remote'
export type Group = Amounts & { stage: string; agent: string; model: string; place: AiPlace; source: string; lastAt: string }
export type Point = { at: string; calls: number; inputTokens: number; outputTokens: number; cost: number }
export type Sum = Omit<Amounts, 'ms'> & { stopped: number }
export type UsageData = {
  since: string | null; total: Sum; previous: Sum | null; groups: Group[]; work: { stage: string; runs: number; items: number }[]; series: Point[]
  medianMs: number | null; p95Ms: number | null; people: { person: PersonRef; calls: number; tokens: number; cost: number }[]; reasons: NameCount[]; insights: number
  before: { tokens: number; cost: number; jobs: number; answers: number; messages: number } | null
}
export type CountedCall = {
  id: string; at: string; stage: string; agent: string; model: string; place: AiPlace; source: string; person: PersonRef | null
  items: number; inputTokens: number; outputTokens: number; cost: number | null; ms: number; status: 'done' | 'failed' | 'stopped'; reason: string | null
}

export const RANGES = { DAY: '24 hours', WEEK: '7 days', MONTH: '30 days', ALL: 'All time' } as const
export type Range = keyof typeof RANGES
export const isRange = (range: string | null): range is Range => range !== null && Object.hasOwn(RANGES, range)
export const DURING: Record<Range, string> = { DAY: 'in the last 24 hours', WEEK: 'in the last 7 days', MONTH: 'in the last 30 days', ALL: 'since counting began' }

export const STAGES: Record<string, string> = { extract: 'Reading messages', embed: 'Making things easy to find', search: 'Searching by meaning', agents: 'Looking for opportunities', chat: 'Answering questions' }
const AGENTS: Record<string, [name: string, what: string]> = {
  'fact-extractor': ['Reader', 'Finds needs, offers and plans in your messages'], embedder: ['Indexer', 'Makes messages and notes easy to find'], search: ['Search', 'Turns what you look for into a meaning'],
  matchmaker: ['Matchmaker', 'Looks for people who should meet'], 'follow-up': ['Follow-up', 'Looks for promises and open questions'], 'second-look': ['Second look', 'Goes over old chats again'],
  critic: ['Critic', 'Checks every find before you see it'], chat: ['Ask', 'Answers your questions'],
}
export const agentName = (agent: string) => AGENTS[agent]?.[0] ?? agent
export const agentJob = (agent: string) => AGENTS[agent]?.[1]
export const stageName = (stage: string) => STAGES[stage] ?? stage
export const PLACES: Record<AiPlace, string> = { local: 'On this computer', openrouter: 'Internet (OpenRouter)', remote: 'Another service' }

/** Work that isn't about one app. The others are apps, shown with their logo. */
const NO_APP: Record<string, string> = { chat: 'Your questions', mcp: 'Your assistants', all: 'All apps together', none: 'Your own notes', world: 'My world', private: 'Kept private', unknown: 'Unknown' }
export const noApp = (source: string) => (Object.hasOwn(NO_APP, source) ? NO_APP[source] : undefined)

const REASONS: Record<string, [title: string, what: string]> = {
  key: ['The key was refused', 'Check it under Settings, Your AI.'], money: ['No credit left', 'Add some, or raise the limit of your key, at the service that runs your AI.'], model: ['The model wasn\'t found', 'Choose another under Settings, Your AI.'],
  refused: ['The service refused the request', 'Often one long or odd text. The rest went on.'], busy: ['The service was busy', 'Superbrain tries again by itself.'], slow: ['It took too long', 'Superbrain tries again by itself. A smaller model is quicker.'],
  service: ['The service had a problem', 'Superbrain tries again by itself.'], unreachable: ['It couldn\'t be reached', 'Is the AI on this computer running, or the internet off?'], unusable: ['The answer made no sense', 'Small models do this now and then. A bigger one does it less.'],
}
export const reasonOf = (reason: string | null) => REASONS[reason ?? ''] ?? REASONS.unusable

/** One search costs less than anybody can read. */
export const price = (n: number) => (n > 0 && n < 0.0001 ? 'under $0.0001' : dollars(n))

const NOTHING: Amounts = { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, cost: 0, unpriced: 0, ms: 0 }
const KEYS = Object.keys(NOTHING) as (keyof Amounts)[]
export const tokensOf = (a: Pick<Amounts, 'inputTokens' | 'outputTokens'>) => a.inputTokens + a.outputTokens

export const COLUMNS = ['stage', 'agent', 'model', 'place', 'source'] as const
export type Column = (typeof COLUMNS)[number]
export type Row = Amounts & { name: string; place: AiPlace | null; lastAt: string }

/** By any column. The same model in two places is two rows, because one is free. The most used comes first: by tokens, which every model has. */
export function groupBy(groups: Group[], key: Column): Row[] {
  const rows = new Map<string, Row>()
  for (const g of groups) {
    const id = key === 'model' ? `${g.place} ${g.model}` : g[key]
    const row = rows.get(id) ?? { ...NOTHING, name: g[key], place: key === 'model' ? g.place : null, lastAt: '' }
    for (const k of KEYS) row[k] += g[k]
    if (g.lastAt > row.lastAt) row.lastAt = g.lastAt
    rows.set(id, row)
  }
  return [...rows.values()].sort((a, b) => tokensOf(b) - tokensOf(a) || b.calls - a.calls || a.name.localeCompare(b.name))
}

/** The largest, or nothing if none has any. */
const top = (rows: Row[], size: (r: Row) => number) => rows.reduce<Row | null>((best, r) => (size(r) > (best ? size(best) : 0) ? r : best), null)
export type Fact = { title: string; name: string; text: string }
/** Who comes first, in a few words each. */
export function highlights(groups: Group[]): Fact[] {
  const [agents, models] = [groupBy(groups, 'agent'), groupBy(groups, 'model')]
  const facts: Fact[] = []
  const add = (title: string, row: Row | null, name: string | undefined, text: string) => void (row && facts.push({ title, name: name!, text }))
  const busy = top(agents, (r) => r.calls)
  add('Busiest helper', busy, busy ? agentName(busy.name) : '', busy ? plural(busy.calls, 'request') : '')
  const model = top(models, tokensOf)
  add('Most used model', model, model?.name, model ? `${short(tokensOf(model))} tokens` : '')
  const here = top(models.filter((m) => m.place === 'local'), (r) => r.calls)
  add('Most used on this computer', here, here?.name, here ? `${plural(here.calls, 'request')}, free` : '')
  const dear = top(models, (r) => r.cost)
  add('Cost the most', dear, dear?.name, dear ? price(dear.cost) : '')
  return facts
}

/** "Half as much as the 7 days before". Nothing to say where there is nothing to compare. */
export function compared(now: number, before: number, range: Range): string | null {
  if (range === 'ALL' || before <= 0) return null
  const than = `the ${RANGES[range]} before`
  const change = now / before - 1
  if (Math.abs(change) < 0.05) return `About the same as ${than}`
  if (change >= 1) return `${(change + 1).toFixed(change < 9 ? 1 : 0).replace(/\.0$/, '')} times as much as ${than}`
  return `${Math.round(Math.abs(change) * 100)}% ${change > 0 ? 'more' : 'less'} than ${than}`
}

export type Bucket = Omit<Point, 'at'> & { label: string }

/** Adds points up into columns. Hours become days in your own time zone; the days of "All time" are UTC. */
export function groupPoints(points: Point[], range: Range, most: number): { unit: string; buckets: Bucket[] } {
  const timeZone = range === 'ALL' ? 'UTC' : undefined
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone })
  const hour = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone })
  const month = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone })
  const [unit, format] = range === 'DAY' ? (['hour', hour] as const) : points.length > most && range === 'ALL' ? (['month', month] as const) : (['day', day] as const)
  const buckets: Bucket[] = []
  for (const { at, ...amounts } of points) {
    const label = format.format(new Date(at))
    const last = buckets.at(-1)
    if (last?.label === label) {
      last.calls += amounts.calls
      last.inputTokens += amounts.inputTokens
      last.outputTokens += amounts.outputTokens
      last.cost += amounts.cost
    } else buckets.push({ label, ...amounts })
  }
  return { unit, buckets }
}
