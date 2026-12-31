import { useMemo, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { ColumnChart, COST, RECEIVED, SENT, type Series } from '@/components/charts'
import { LangfuseStatus } from '@/components/langfuse-status'
import { CopyCommand } from '@/components/copy-command'
import { HowTo } from '@/components/how-to'
import { More } from '@/components/more'
import { Answer, CARD, Chip, LINK, Note, PageHeader, Scroll, Panel, Total } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { SourceLabel } from '@/components/source-icon'
import type { PersonRef } from '@/lib/api'
import { ago, dollars, duration, plural, short } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { groupBy, groupPoints, isRange, RANGES, tokensOf, totalOf, type Group, type Point, type Range } from '@/lib/usage'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Call = {
  id: string; url: string; agent: string; model: string; source: string; person: PersonRef | null
  at: string; latency: number; tokens: number; cost: number; error: string | null
}
type Traced = {
  url: string; since: string | null; medianLatency: number | null; p95Latency: number | null
  unpriced: number; insights: number; groups: Group[]; series: Point[]; costliest: Call[]; failed: Call[]
}
type Untraced = { jobs: number; tokens: number; cost: number; messages: number; answers: number; answersCost: number }
type UsageData = { status: 'ready' | 'off' | 'down' | 'refused'; problem: string | null; traced: Traced | null; untraced: Untraced }

const CALL = 'id url agent model source person { id name: displayName } at latency tokens cost error'
const USAGE = `query ($range: UsageRange, $scope: String) { usage(range: $range, scope: $scope) {
  status problem untraced { jobs tokens cost messages answers answersCost }
  traced {
    url since medianLatency p95Latency unpriced insights
    groups { stage agent model source calls errors inputTokens outputTokens cost }
    series { at inputTokens outputTokens cost }
    costliest { ${CALL} } failed { ${CALL} }
  }
} }`
const REFRESH_MS = 15_000

const NAMES: Record<string, string> = {
  extract: 'Reading messages', embed: 'Making searchable', search: 'Search by meaning', agents: 'Finding opportunities', chat: 'Answering questions',
  'fact-extractor': 'Reading messages', matchmaker: 'Matchmaker', 'follow-up': 'Follow-up', 'second-look': 'Second look', critic: 'Critic',
}
const nameOf = (key: string) => NAMES[key] ?? key

export function Usage() {
  const scope = useBrain((s) => s.scope)
  const { params } = useRoute()
  const wanted = params.get('range')
  const range = isRange(wanted) ? wanted : 'MONTH'
  const query = useQuery<{ usage: UsageData }>(USAGE, { range, scope }, REFRESH_MS, true)
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Cost">What your AI cost{scope && <> for <SourceLabel source={scope} /></>}.</PageHeader>
        <div role="group" aria-label="Time range" className="flex gap-1">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <Chip key={r} on={r === range} onClick={() => setParams({ range: r }, true)}>
              {RANGES[r]}
            </Chip>
          ))}
        </div>
      </div>
      <Scroll>
        <Answer query={query} className="flex flex-col gap-3">
          {({ usage }) => (
            <>
                            {usage.traced ? <Numbers traced={usage.traced} range={range} /> : <Missing status={usage.status} problem={usage.problem} />}
              <NotCounted untraced={usage.untraced} />
            </>
          )}
        </Answer>
      </Scroll>
    </>
  )
}

const MISSING = {
  off: ['Nobody is counting yet', 'A small extra program on this computer, called Langfuse, can write down what each use of your AI costs. Until then, your account at OpenRouter shows what you spent.'],
  down: ['The counter isn\'t running', 'It is called Langfuse. The numbers come back once it runs.'],
}
function Missing({ status, problem }: { status: UsageData['status']; problem: string | null }) {
  const [title, text] = status === 'off' || status === 'down' ? MISSING[status] : ['The counter (Langfuse) can\'t be used', problem ?? '']
  return (
    <Panel title={title}>
      <Note>{text}</Note>
      {status !== 'refused' && <HowTo say="Start the full Superbrain with Docker, so that it counts what the AI costs. Follow llms.txt in its folder." command="pnpm stack" hint="It needs a free program called Docker, about 4 GB of space and 3 GB of memory." />}
    </Panel>
  )
}

function Numbers({ traced, range }: { traced: Traced; range: Range }) {
  const { url, since, groups, series, medianLatency, p95Latency, unpriced, insights, costliest, failed } = traced
  const total = useMemo(() => totalOf(groups), [groups])
  if (total.calls === 0) {
    return (
      <Panel title={since ? 'No model calls in this time' : 'Nothing yet'}>
        <Note>{since ? 'Choose a longer time range to see earlier ones.' : 'Langfuse is running. Model calls show up here after the next run, which costs money:'}</Note>
        {!since && <CopyCommand command="docker compose run --rm worker --once --limit 10" />}
      </Panel>
    )
  }
  return (
    <>
      <section className={cn(CARD, 'flex flex-col gap-1 p-5')}>
        <p className="text-3xl font-medium tracking-tight tabular-nums">{total.cost === 0 ? 'Nothing' : dollars(total.cost)}</p>
        <Note>{`${SPENT[range]}${insights > 0 && total.cost > 0 ? `, for ${plural(insights, 'opportunity', 'opportunities')}` : ''}.${total.errors > 0 ? ` ${plural(total.errors, 'time')} something went wrong, see below.` : ''}`}</Note>
      </section>
      <Panel title="Cost over time">
          <OverTime title="Cost" points={series} range={range} series={COSTS} />
        </Panel>
      <More title="For experts: tokens, models and errors" open={total.errors > 0}>
      <LangfuseStatus />
      <dl className={cn(CARD, 'grid grid-cols-2 gap-px bg-border sm:grid-cols-3 xl:grid-cols-5 [&>div]:bg-card [&>div]:px-4 [&>div]:py-3')}>
        <Total name="Tokens" value={short(tokensOf(total))} extra={`${short(total.inputTokens)} in, ${short(total.outputTokens)} out`} />
        <Total name="Model calls" value={short(total.calls)} />
        <Total name="Errors" value={short(total.errors)} alert={total.errors > 0} extra={total.errors > 0 ? `${((total.errors / total.calls) * 100).toFixed(1)}%` : undefined} />
        <Total name="Median latency" value={duration(medianLatency ?? 0)} extra={`p95 ${duration(p95Latency ?? 0)}`} />
        <Total name="Cost per insight" value={insights > 0 ? dollars(total.cost / insights) : 'None yet'} extra={insights > 0 ? plural(insights, 'insight') : undefined} />
      </dl>
      {unpriced > 0 && <Note>{plural(unpriced, 'call')} came back without a price, as local models do. They count as $0.</Note>}
      <div className="grid gap-3">
        <Panel title="Tokens over time">
          <OverTime title="Tokens" points={series} range={range} series={TOKENS} />
        </Panel>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Breakdown title="By stage" rows={groupBy(groups, 'stage')} label={nameOf} />
        <Breakdown title="By agent" rows={groupBy(groups, 'agent')} label={nameOf} />
        <Breakdown title="By model" rows={groupBy(groups, 'model')} label={(name) => name} />
        <Breakdown title="By source" rows={groupBy(groups, 'source')} label={(source) => <SourceLabel source={source} />} />
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Calls title="Most expensive calls" calls={costliest} empty="No call had a price." langfuse={url} />
        <Calls title="Failed calls" calls={failed} empty="None failed in this time." langfuse={url} />
      </div>
      </More>
    </>
  )
}

const SPENT: Record<Range, string> = { DAY: 'in the last 24 hours', WEEK: 'in the last 7 days', MONTH: 'in the last 30 days', ALL: 'since you began' }
const COSTS: Series[] = [{ name: 'cost', color: COST }]
const TOKENS: Series[] = [
  { name: 'in', legend: 'In', color: RECEIVED },
  { name: 'out', legend: 'Out', color: SENT },
]

const OverTime = ({ title, points, range, series }: { title: string; points: Point[]; range: Range; series: Series[] }) => (
  <ColumnChart
    title={title}
    series={series}
    money={series === COSTS}
    group={(most) => {
      const { unit, buckets } = groupPoints(points, range, most)
      return { unit, columns: buckets.map((b) => ({ label: b.label, values: series === COSTS ? [b.cost] : [b.inputTokens, b.outputTokens] })) }
    }}
  />
)

function Breakdown({ title, rows, label }: { title: string; rows: ReturnType<typeof groupBy>; label: (name: string) => ReactNode }) {
  // Local models are free, and then tokens are the only way to compare.
  const paid = rows.some((r) => r.cost > 0)
  const size = (r: (typeof rows)[number]) => (paid ? r.cost : tokensOf(r))
  const most = Math.max(...rows.map(size), Number.MIN_VALUE)
  return (
    <Panel title={title}>
      <ul className="flex flex-col gap-2.5 text-sm">
        {rows.map((r) => (
          <li key={r.name} className="flex flex-col gap-1">
            <p className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">{label(r.name)}</span>
              <span className="shrink-0 tabular-nums">{paid ? dollars(r.cost) : `${short(tokensOf(r))} tokens`}</span>
            </p>
            <span aria-hidden className="h-1" style={{ width: `${(size(r) / most) * 100}%`, minWidth: 2, background: paid ? COST : RECEIVED }} />
            <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              <span>{plural(r.calls, 'call')}</span>
              {paid && <span>{short(tokensOf(r))} tokens</span>}
              {r.errors > 0 && <span className="text-destructive">{short(r.errors)} failed</span>}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

const Calls = ({ title, calls, empty, langfuse }: { title: string; calls: Call[]; empty: string; langfuse: string }) => (
  <Panel
    title={title}
    action={
      <a href={langfuse} target="_blank" rel="noreferrer" className={cn(LINK, 'flex items-center gap-1 text-xs')}>
        Langfuse <ExternalLink aria-hidden className="size-3 text-edit" />
      </a>
    }
  >
    {calls.length === 0 ? (
      <Note>{empty}</Note>
    ) : (
      <ul className="max-h-96 overflow-y-auto text-sm [scrollbar-width:thin]" tabIndex={0} aria-label={title}>
        {calls.map((c) => (
          <li key={c.id} className="flex items-start justify-between gap-3 border-t border-border py-2 pr-1 first:border-t-0">
            <div className="min-w-0">
              <p>
                <a href={c.url} target="_blank" rel="noreferrer" className={cn(LINK, 'font-medium')}>
                  {nameOf(c.agent)}
                </a>
                {c.person && (
                  <span className="text-muted-foreground">
                    {' on '}
                    <PersonLink id={c.person.id} className="text-foreground hover:underline">
                      {c.person.name}
                    </PersonLink>
                  </span>
                )}
              </p>
              {c.error && <p className="text-xs break-words text-destructive">{c.error}</p>}
              <p className="text-xs break-words text-muted-foreground">
                {c.model}, <SourceLabel source={c.source} />, {ago(c.at)}
              </p>
            </div>
            <p className="flex shrink-0 flex-col text-right tabular-nums">
              {dollars(c.cost)}
              <span className="text-xs text-muted-foreground">
                {short(c.tokens)} tokens, {duration(c.latency)}
              </span>
            </p>
          </li>
        ))}
      </ul>
    )}
  </Panel>
)

/** Never mixed into the other numbers: nobody knows when this was, or what the reading cost. */
function NotCounted({ untraced: { jobs, tokens, cost, messages, answers, answersCost } }: { untraced: Untraced }) {
  if (jobs === 0 && messages === 0 && answers === 0) return null
  return (
    <Panel title="Not counted above">
      {jobs > 0 && (
        <Note>
          Agent jobs that ran without Langfuse: <strong className="font-medium text-foreground">{dollars(cost)}</strong> and {short(tokens)} tokens over{' '}
          {plural(jobs, 'job')}, all time. Only the total per job was stored, so there is no date, model or trace, and it is not counted anywhere else here.
        </Note>
      )}
      {answers > 0 && (
        <Note>
          Chat answers without Langfuse: <strong className="font-medium text-foreground">{dollars(answersCost)}</strong> for {plural(answers, 'answer')}, all time.
        </Note>
      )}
      {messages > 0 && (
        <Note>
          {plural(messages, 'message')} {messages === 1 ? 'was' : 'were'} read for facts before tracing started. What that cost was only printed in the terminal, so it is unknown.
        </Note>
      )}
    </Panel>
  )
}
