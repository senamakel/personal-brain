import { useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, Cloud, Laptop, X } from 'lucide-react'
import { ColumnChart, COST, RECEIVED, SENT, type Series } from '@/components/charts'
import { LangfuseStatus } from '@/components/langfuse-status'
import { More } from '@/components/more'
import { Answer, CARD, Chip, LINK, Note, PageHeader, Panel, Scroll, Total } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { SourceLabel } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { ago, dateOf, dollars, duration, isoOf, plural, short } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo, setParams, useRoute } from '@/lib/router'
import {
  agentJob, agentName, COLUMNS, compared, DURING, groupBy, groupPoints, highlights, isRange, noApp, PLACES, price, RANGES, reasonOf, stageName, tokensOf,
  type AiPlace, type Column, type CountedCall, type Point, type Range, type Row, type UsageData,
} from '@/lib/usage'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const SUM = 'calls failed stopped inputTokens outputTokens cost unpriced'
const USAGE = `query ($range: UsageRange, $filter: CallFilter) { modelUsage(range: $range, filter: $filter) {
  since total { ${SUM} } previous { ${SUM} }
  groups { stage agent model place source calls failed inputTokens outputTokens cost unpriced ms lastAt }
  work { stage runs items } series { at calls inputTokens outputTokens cost } medianMs p95Ms
  people { person { id name: displayName } calls tokens cost } reasons { name count } insights before { tokens cost jobs answers messages }
} }`
const CALLS = `query ($range: UsageRange, $filter: CallFilter, $sort: CallSort, $failed: Boolean, $limit: Int) { modelCalls(range: $range, filter: $filter, sort: $sort, failed: $failed, limit: $limit) {
  total calls { id at stage agent model place source person { id name: displayName } items inputTokens outputTokens cost ms status reason }
} }`
const REFRESH_MS = 15_000

type Filter = Partial<Record<Column, string>>
const COLUMN_NAMES: Record<Column, string> = { stage: 'Work', agent: 'Helper', model: 'Model', place: 'Where', source: 'App' }

const Where = ({ place }: { place: AiPlace }) => {
  const Icon = place === 'local' ? Laptop : Cloud
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className={cn('size-3.5', place === 'local' ? 'text-confirm' : 'text-edit')} />
      {PLACES[place] ?? place}
    </span>
  )
}
const Source = ({ source }: { source: string }) => noApp(source) ?? <SourceLabel source={source} />
const nameIn = (column: Column, value: string): ReactNode =>
  column === 'stage' ? stageName(value) : column === 'agent' ? agentName(value) : column === 'place' ? <Where place={value as AiPlace} /> : column === 'source' ? <Source source={value} /> : value

export function Usage() {
  const scope = useBrain((s) => s.scope)
  const { params } = useRoute()
  const wanted = params.get('range')
  const range = isRange(wanted) ? wanted : 'MONTH'
  const filter: Filter = Object.fromEntries(COLUMNS.flatMap((c) => (params.get(c) ? [[c, params.get(c)!]] : [])))
  // The app chosen for all pages wins.
  if (scope) filter.source = scope
  const query = useQuery<{ modelUsage: UsageData }>(USAGE, { range, filter }, REFRESH_MS, true)
  const chosen = COLUMNS.filter((c) => filter[c] && !(c === 'source' && scope))
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Usage">What your AI did{scope && <> with <SourceLabel source={scope} /></>}, which models it used, and what that cost.</PageHeader>
        <div role="group" aria-label="Time range" className="flex gap-1">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <Chip key={r} on={r === range} onClick={() => setParams({ range: r }, true)}>{RANGES[r]}</Chip>
          ))}
        </div>
      </div>
      {chosen.length > 0 && (
        <div role="group" aria-label="Only shown" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Only:</span>
          {chosen.map((c) => (
            <Button key={c} variant="outline" size="sm" onClick={() => setParams({ [c]: null })}>
              <span className="min-w-0 truncate">{nameIn(c, filter[c]!)}</span> <X /> <span className="sr-only">Remove</span>
            </Button>
          ))}
        </div>
      )}
      <Scroll about={`${range} ${JSON.stringify(filter)}`}>
        <Answer query={query} className="flex flex-col gap-3">
          {({ modelUsage }) => <Everything usage={modelUsage} range={range} filter={filter} />}
        </Answer>
      </Scroll>
    </>
  )
}

function Everything({ usage, range, filter }: { usage: UsageData; range: Range; filter: Filter }) {
  const { since, total, before } = usage
  if (total.calls === 0)
    return (
      <>
        <Panel title={since ? 'Your AI did nothing here' : 'Your AI hasn\'t done anything yet'}>
          <Note>{since ? `Nothing ${DURING[range]}${Object.keys(filter).length ? ' with this choice' : ''}.` : 'Ask a question, or let it read an app. Everything it does is counted here by itself, on this computer.'}</Note>
          <div className="flex flex-wrap gap-2">
            {since && range !== 'ALL' && <Button variant="outline" size="sm" onClick={() => setParams({ range: 'ALL' }, true)}>Show all time</Button>}
            {!since && <a href={hrefTo('chat')} className={cn(LINK, 'flex items-center gap-1.5 text-sm font-medium')}>Ask a question <ArrowRight aria-hidden className="size-4 text-edit" /></a>}
          </div>
        </Panel>
        {before && <Before before={before} since={since} />}
      </>
    )
  return <Numbers usage={usage} range={range} filter={filter} />
}

function Numbers({ usage, range, filter }: { usage: UsageData; range: Range; filter: Filter }) {
  const { since, total, previous, groups, series, medianMs, p95Ms, people, reasons, insights, work, before } = usage
  const facts = useMemo(() => highlights(groups), [groups])
  const local = groups.filter((g) => g.place === 'local').reduce((n, g) => n + g.calls, 0)
  const change = previous && (total.cost > 0 || previous.cost > 0 ? compared(total.cost, previous.cost, range) : compared(tokensOf(total), tokensOf(previous), range))
  return (
    <>
      <section className={cn(CARD, 'flex flex-col gap-4 p-5')}>
        <div className="flex flex-col gap-1">
          <p className="text-3xl font-medium tracking-tight tabular-nums">{total.cost > 0 ? price(total.cost) : local === total.calls ? 'Free' : '$0.00'}</p>
          <Note>
            {`${total.cost > 0 ? 'Spent' : 'Nothing spent'} ${DURING[range]}, for ${plural(total.calls, 'request')} to your AI.`}
            {local > 0 && local < total.calls && ` ${plural(local, 'request')} ran on this computer, for free.`}
            {change && ` ${change}.`}
          </Note>
          {total.unpriced > 0 && <Note>{`${plural(total.unpriced, 'request')} came back without a price, so the real cost is higher. Your account there shows it.`}</Note>}
        </div>
        <Work work={work} insights={insights} />
      </section>
      <section aria-label="Used the most" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {facts.map((f) => (
          <div key={f.title} className={cn(CARD, 'flex min-w-0 flex-col gap-0.5 p-4')}>
            <p className="text-xs text-muted-foreground">{f.title}</p>
            <p className="font-medium [overflow-wrap:anywhere]">{f.name}</p>
            <p className="text-sm text-muted-foreground tabular-nums">{f.text}</p>
          </div>
        ))}
      </section>
      <OverTime points={series} range={range} paid={total.cost > 0} />
      <Breakdown title="Models" column="model" usage={usage} filter={filter} />
      <Breakdown title="Helpers" column="agent" usage={usage} filter={filter} />
      <div className="grid gap-3 xl:grid-cols-2">
        <Breakdown title="Kind of work" column="stage" usage={usage} filter={filter} short />
        <Breakdown title="Where it ran" column="place" usage={usage} filter={filter} short />
        <Breakdown title="Apps" column="source" usage={usage} filter={filter} short />
        {people.length > 0 && (
          <Panel title="People it worked on most">
            <ul className="flex flex-col text-sm">
              {people.map(({ person, calls, tokens, cost }) => (
                <li key={person.id} className="flex items-baseline justify-between gap-3 border-t border-border py-2 first:border-t-0">
                  <PersonLink id={person.id} className="min-w-0 truncate hover:underline">{person.name}</PersonLink>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{`${plural(calls, 'request')}, ${cost > 0 ? price(cost) : `${short(tokens)} tokens`}`}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      {total.failed > 0 && (
        <Panel title={`${plural(total.failed, 'request')} went wrong`}>
          <Note>{`That is ${percent(total.failed, total.calls)} of all.`}</Note>
          <ul className="flex flex-col text-sm">
            {reasons.map(({ name, count }) => (
              <li key={name} className="flex items-baseline justify-between gap-3 border-t border-border py-2 first:border-t-0">
                <span className="min-w-0">{reasonOf(name)[0]} <span className="text-muted-foreground">{reasonOf(name)[1]}</span></span>
                <span className="shrink-0 tabular-nums">{plural(count, 'time')}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Calls range={range} filter={filter} failed={total.failed > 0} />
      <More title="For experts: tokens and speed">
        <dl className={cn(CARD, 'grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-3 xl:grid-cols-6 [&>div]:bg-card [&>div]:px-4 [&>div]:py-3')}>
          <Total name="Tokens read" value={short(total.inputTokens)} />
          <Total name="Tokens written" value={short(total.outputTokens)} />
          <Total name="Usual time" value={medianMs === null ? 'None' : duration(medianMs)} extra="half are quicker" />
          <Total name="Slow ones" value={p95Ms === null ? 'None' : duration(p95Ms)} extra="1 in 20 is slower" />
          <Total name="Per request" value={price(total.cost / total.calls)} />
          <Total name="Stopped by you" value={short(total.stopped)} />
        </dl>
        <Note>A token is a piece of a word, about four letters. Services charge for each token a model reads and writes.</Note>
        <LangfuseStatus />
      </More>
      {before && <Before before={before} since={since} />}
      {since && <Note>{`Counted on this computer since ${dateOf(since)}. Only numbers are kept, never what was asked or answered.`}</Note>}
    </>
  )
}

const percent = (part: number, all: number) => {
  const share = (part / all) * 100
  return share > 0 && share < 1 ? 'less than 1%' : `${Math.round(share)}%`
}

/** What came out of it, in things people know. */
function Work({ work, insights }: { work: UsageData['work']; insights: number }) {
  const of = (stage: string) => work.find((w) => w.stage === stage) ?? { runs: 0, items: 0 }
  const did: [number, string, string][] = [
    [of('extract').items, 'message read', 'messages read'], [of('embed').items, 'text made easy to find', 'texts made easy to find'], [of('agents').runs, 'chat checked', 'chats checked'],
    [insights, 'opportunity found', 'opportunities found'], [of('chat').runs, 'question answered', 'questions answered'], [of('search').runs, 'search by meaning', 'searches by meaning'],
  ]
  const shown = did.filter(([n]) => n > 0)
  if (shown.length === 0) return null
  return (
    <ul aria-label="What it did" className="flex flex-wrap gap-x-8 gap-y-3 border-t border-border pt-4">
      {shown.map(([n, one, many]) => (
        <li key={many} className="flex flex-col">
          <span className="text-xl font-medium tabular-nums">{short(n)}</span>
          <span className="text-xs text-muted-foreground">{n === 1 ? one : many}</span>
        </li>
      ))}
    </ul>
  )
}

const CHARTS = {
  cost: { name: 'Cost', series: [{ name: 'cost', color: COST }], values: (p: Omit<Point, 'at'>) => [p.cost] },
  calls: { name: 'Requests', series: [{ name: 'requests', color: SENT }], values: (p: Omit<Point, 'at'>) => [p.calls] },
  tokens: { name: 'Tokens', series: [{ name: 'read', legend: 'Read', color: RECEIVED }, { name: 'written', legend: 'Written', color: SENT }], values: (p: Omit<Point, 'at'>) => [p.inputTokens, p.outputTokens] },
} satisfies Record<string, { name: string; series: Series[]; values: (p: Omit<Point, 'at'>) => number[] }>
type Chart = keyof typeof CHARTS

function OverTime({ points, range, paid }: { points: Point[]; range: Range; paid: boolean }) {
  const [wanted, setWanted] = useState<Chart | null>(null)
  // With a free AI the chart of the cost would be empty.
  const shown = wanted ?? (paid ? 'cost' : 'calls')
  const { name, series, values } = CHARTS[shown]
  return (
    <Panel title="Over time" action={<div role="group" aria-label="Show in the chart" className="flex gap-1">{(Object.keys(CHARTS) as Chart[]).map((c) => <Chip key={c} on={c === shown} onClick={() => setWanted(c)}>{CHARTS[c].name}</Chip>)}</div>}>
      <ColumnChart key={shown} title={name} series={series} money={shown === 'cost'} group={(most) => {
        const { unit, buckets } = groupPoints(points, range, most)
        return { unit, columns: buckets.map((b) => ({ label: b.label, values: values(b) })) }
      }} />
    </Panel>
  )
}

const costOf = (r: Row) => (r.cost > 0 ? price(r.cost) : r.unpriced > 0 ? 'No price' : r.place === 'local' || r.name === 'local' ? 'Free' : '$0.00')

/** Each row can be chosen, and the whole page then shows only that. */
function Breakdown({ title, column, usage, filter, short: brief = false }: { title: string; column: Column; usage: UsageData; filter: Filter; short?: boolean }) {
  const rows = useMemo(() => groupBy(usage.groups, column), [usage.groups, column])
  const all = Math.max(tokensOf(usage.total), 1)
  const cell = 'py-2 pl-3 text-right tabular-nums whitespace-nowrap'
  const choose = (r: Row) => setParams({ [column]: r.name, ...(r.place && { place: r.place }) })
  return (
    <Panel title={title}>
      <div className="overflow-x-auto [scrollbar-width:thin]">
        <table className="w-full text-sm">
          <caption className="sr-only">{`${title}, the most used first`}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="pb-1 text-left font-normal">{COLUMN_NAMES[column]}</th>
              <th scope="col" className="pb-1 pl-3 text-right font-normal">Requests</th>
              <th scope="col" className={cn('pb-1 pl-3 text-right font-normal', brief && 'max-sm:hidden')}>Tokens</th>
              {!brief && <th scope="col" className="pb-1 pl-3 text-right font-normal max-sm:hidden">Share</th>}
              {!brief && <th scope="col" className="pb-1 pl-3 text-right font-normal max-lg:hidden">Time each</th>}
              {!brief && <th scope="col" className="pb-1 pl-3 text-right font-normal max-lg:hidden">Last used</th>}
              <th scope="col" className="pb-1 pl-3 text-right font-normal">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.place} ${r.name}`} className="border-t border-border align-top">
                <th scope="row" className="py-2 text-left font-normal">
                  {filter[column] ? <span className="break-words">{nameIn(column, r.name)}</span> : (
                    <button type="button" title="Show only this" onClick={() => choose(r)} className={cn(LINK, 'min-w-0 text-left [overflow-wrap:anywhere]')}>{nameIn(column, r.name)}</button>
                  )}
                  {column === 'agent' && agentJob(r.name) && <span className="block text-xs text-muted-foreground">{agentJob(r.name)}</span>}
                  {column === 'model' && r.place && <span className="block text-xs text-muted-foreground"><Where place={r.place} /></span>}
                  <span aria-hidden className="mt-1.5 block h-1" style={{ width: `${(tokensOf(r) / all) * 100}%`, minWidth: 2, background: r.place === 'local' || r.name === 'local' ? 'var(--color-confirm)' : SENT }} />
                </th>
                <td className={cell}>
                  {r.calls.toLocaleString('en')}
                  {r.failed > 0 && <span className="block text-xs text-destructive">{`${short(r.failed)} failed`}</span>}
                </td>
                <td className={cn(cell, brief && 'max-sm:hidden')}>{short(tokensOf(r))}</td>
                {!brief && <td className={cn(cell, 'max-sm:hidden')}>{percent(tokensOf(r), all)}</td>}
                {!brief && <td className={cn(cell, 'max-lg:hidden')}>{duration(r.ms / r.calls)}</td>}
                {!brief && <td className={cn(cell, 'max-lg:hidden')}><time dateTime={isoOf(r.lastAt)}>{ago(r.lastAt)}</time></td>}
                <td className={cell}>{costOf(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

const SORTS = { NEWEST: 'Latest', COST: 'Most expensive', TOKENS: 'Biggest', SLOWEST: 'Slowest' } as const
type Sort = keyof typeof SORTS
const PAGE = 15
const MOST = 100

/** Every single request, for who wants to know exactly. */
function Calls({ range, filter, failed: anyFailed }: { range: Range; filter: Filter; failed: boolean }) {
  const [sort, setSort] = useState<Sort>('NEWEST')
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const failed = onlyFailed && anyFailed
  const query = useQuery<{ modelCalls: { total: number; calls: CountedCall[] } }>(CALLS, { range, filter, sort, failed, limit }, REFRESH_MS, true)
  return (
    <Panel title="Every request">
      <div role="group" aria-label="Which requests" className="flex flex-wrap gap-1">
        {(Object.keys(SORTS) as Sort[]).map((s) => <Chip key={s} on={s === sort} onClick={() => setSort(s)}>{SORTS[s]}</Chip>)}
        {anyFailed && <Chip on={failed} onClick={() => setOnlyFailed(!onlyFailed)}>Only failed</Chip>}
      </div>
      <Answer query={query}>
        {({ modelCalls: { total, calls } }) => (
          <>
            <ul className="text-sm" aria-label="Requests">
              {calls.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 border-t border-border py-2 first:border-t-0">
                  <div className="min-w-0">
                    <p>
                      <span className="font-medium">{agentName(c.agent)}</span>
                      {c.person && <span className="text-muted-foreground"> on <PersonLink id={c.person.id} className="text-foreground hover:underline">{c.person.name}</PersonLink></span>}
                      {c.items > 0 && <span className="text-muted-foreground">{`, ${plural(c.items, c.stage === 'extract' ? 'message' : 'text')}`}</span>}
                    </p>
                    {c.status === 'failed' && <p className="text-xs text-destructive">{reasonOf(c.reason)[0]}</p>}
                    {c.status === 'stopped' && <p className="text-xs text-muted-foreground">Stopped before it was done</p>}
                    <p className="text-xs break-words text-muted-foreground">{c.model}, {c.place === 'local' && 'on this computer, '}<Source source={c.source} />, <time dateTime={isoOf(c.at)}>{ago(c.at)}</time></p>
                  </div>
                  <p className="flex shrink-0 flex-col text-right tabular-nums">
                    {c.cost !== null ? price(c.cost) : c.place === 'local' ? 'Free' : 'No price'}
                    <span className="text-xs text-muted-foreground">{`${short(tokensOf(c))} tokens, ${duration(c.ms)}`}</span>
                  </p>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {calls.length < Math.min(total, MOST) && <Button variant="outline" size="sm" onClick={() => setLimit(Math.min(limit + 25, MOST))}>Show more</Button>}
              <Note>{`${calls.length.toLocaleString('en')} of ${total.toLocaleString('en')}`}</Note>
            </div>
          </>
        )}
      </Answer>
    </Panel>
  )
}

/** Never mixed into the other numbers: nobody knows when this was, or with which model. */
function Before({ before: { tokens, cost, jobs, answers, messages }, since }: { before: NonNullable<UsageData['before']>; since: string | null }) {
  const parts = [jobs > 0 && plural(jobs, 'chat checked', 'chats checked'), answers > 0 && plural(answers, 'answer')].filter(Boolean)
  return (
    <Panel title={since ? `Before ${dateOf(since)}` : 'Before counting began'}>
      {parts.length > 0 && <Note>{`${dollars(cost)} and ${short(tokens)} tokens for ${parts.join(' and ')}. Only this total was kept then, so it isn't in the numbers above.`}</Note>}
      {messages > 0 && <Note>{`${plural(messages, 'message')} ${messages === 1 ? 'was' : 'were'} read, too. What that cost was never kept.`}</Note>}
    </Panel>
  )
}
