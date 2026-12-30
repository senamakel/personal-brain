import { useState } from 'react'
import { Check, CircleAlert, Copy, Download, FileSearch, ScanText, Sparkles, WandSparkles, X, type LucideIcon } from 'lucide-react'
import { Answer, CARD, LINK, Note, PageHeader } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { Button } from '@/components/ui/button'
import type { PersonRef } from '@/lib/api'
import { ago, plural, short, sourceName } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type StageKey = 'import' | 'clean' | 'extract' | 'embed' | 'agents'
type Tool = { name: string; kind: string; description: string; done: number | null; pending: number | null; failed: number | null; output: number | null }
type Stage = { key: StageKey; label: string; done: number; pending: number; failed: number; tokens: number; cost: number; output: number; tools: Tool[] }
type Pipeline = {
  source: string
  label: string
  status: 'active' | 'ready' | 'planned'
  command: string | null
  people: number
  messages: number
  lastImportAt: string | null
  stages: Stage[]
}
type Job = { id: string; kind: string; person: PersonRef; status: string; attempts: number; error: string | null; tokens: number; cost: number; updatedAt: string }

const PIPELINES = `{ pipelines {
  source label status command people messages lastImportAt
  stages { key label done pending failed tokens cost output tools { name kind description done pending failed output } }
} }`
const JOBS = `query ($source: String) {
  recentJobs(source: $source, limit: 50) { id kind person { id name } status attempts error tokens cost updatedAt }
}`
const REFRESH_MS = 5000

const STAGES: Record<StageKey, { icon: LucideIcon; unit: string; output: string; about: string; command?: string }> = {
  import: { icon: Download, unit: 'item', output: '', about: 'Reads the export and stores its people and messages. Importing the same export twice adds nothing twice.' },
  clean: { icon: WandSparkles, unit: 'message', output: 'fact', about: 'Runs on this computer only. Tidies each message and picks out what simple rules can find.', command: 'pnpm ingest --no-llm' },
  extract: { icon: FileSearch, unit: 'message', output: 'fact', about: 'A model reads the cleaned messages and writes down what they say about people.', command: 'pnpm ingest' },
  embed: { icon: ScanText, unit: 'document', output: '', about: 'Chats, people and insights become short Markdown documents on this computer. An embedding model then makes them searchable by meaning, for you and the agents.', command: 'pnpm embed' },
  agents: { icon: Sparkles, unit: 'job', output: 'insight', about: 'Agents look at one person at a time for something worth your attention.', command: 'pnpm worker' },
}

const dollars = (n: number) => `$${n.toLocaleString('en', { minimumFractionDigits: n > 0 && n < 1 ? 4 : 2, maximumFractionDigits: n < 1 ? 4 : 2 })}`
const count = (n: number, unit: string) => `${short(n)} ${unit}${n === 1 ? '' : 's'}`
const total = (pipelines: Pipeline[], key: StageKey, field: 'pending' | 'failed' | 'tokens' | 'cost') =>
  pipelines.reduce((sum, p) => sum + (p.stages.find((s) => s.key === key)?.[field] ?? 0), 0)

export function Pipelines() {
  const query = useQuery<{ pipelines: Pipeline[] }>(PIPELINES, {}, REFRESH_MS)
  return (
    <>
      <PageHeader title="Pipelines">
        How each source gets into the brain, step by step. Everything runs from your terminal; this page only watches.
      </PageHeader>
      <Answer query={query} className="flex flex-col gap-4 md:gap-5">
        {({ pipelines }) => <Lanes pipelines={pipelines} />}
      </Answer>
    </>
  )
}

function Lanes({ pipelines }: { pipelines: Pipeline[] }) {
  const scope = useBrain((s) => s.scope)
  const { params } = useRoute()
  const live = pipelines.filter((p) => p.status !== 'planned')
  const planned = pipelines.filter((p) => p.status === 'planned')
  // Opens on something useful: the chosen source, or the busiest one.
  const source = params.get('source') ?? scope ?? live.find((p) => p.status === 'active')?.source
  const stage = params.get('stage') ?? 'agents'
  const failed = total(pipelines, 'agents', 'failed')
  return (
    <>
      <dl className={cn(CARD, 'grid grid-cols-2 lg:grid-cols-4 [&>div]:border-white/[0.07] [&>div]:px-5 [&>div]:py-3.5')}>
        <Total name="Messages to read" value={short(total(pipelines, 'extract', 'pending'))} />
        <Total name="Agent jobs waiting" value={short(total(pipelines, 'agents', 'pending'))} className="border-l" />
        <Total name="Agent jobs failed" value={short(failed)} alert={failed > 0} className="max-lg:border-t lg:border-l" />
        <Total
          name="Spent on agents"
          value={dollars(total(pipelines, 'agents', 'cost'))}
          extra={`${short(total(pipelines, 'agents', 'tokens'))} tokens`}
          className="border-l max-lg:border-t"
        />
      </dl>
      {live.map((p) => (
        <Lane key={p.source} pipeline={p} inScope={p.source === scope} open={p.source === source ? stage : null} />
      ))}
      {planned.length > 0 && (
        <section className="mt-2 flex flex-col gap-3">
          <div>
            <h2 className="text-sm font-semibold">Not built yet</h2>
            <Note>There is no reader for these, so there is nothing to connect.</Note>
          </div>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {planned.map((p) => (
              <li key={p.source} className="flex flex-col gap-2 border border-dashed border-white/10 px-5 py-4 text-muted-foreground">
                <p className="flex items-baseline justify-between text-sm">
                  {p.label} <span className="text-xs">Planned</span>
                </p>
                <p className="flex flex-wrap items-center gap-2 text-xs opacity-70">
                  {p.stages.map((s, i) => (
                    <span key={s.key} className="flex items-center gap-2">
                      {i > 0 && <span aria-hidden className="w-3 border-t border-dashed border-white/25" />}
                      {s.label}
                    </span>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

const Total = ({ name, value, extra, alert, className }: { name: string; value: string; extra?: string; alert?: boolean; className?: string }) => (
  <div className={className}>
    <dt className="text-xs text-muted-foreground">{name}</dt>
    <dd className="mt-0.5 flex items-center gap-2 text-xl font-semibold">
      {alert && <CircleAlert aria-hidden className="size-4 text-destructive" />}
      {value}
      {extra && <span className="text-xs font-normal text-muted-foreground">{extra}</span>}
    </dd>
  </div>
)

function Lane({ pipeline, inScope, open }: { pipeline: Pipeline; inScope: boolean; open: string | null }) {
  const { source, label, status, command, people, messages, lastImportAt, stages } = pipeline
  const selected = stages.find((s) => s.key === open)
  const active = status === 'active'
  return (
    <section aria-label={label} className={cn(CARD, 'overflow-hidden', inScope && 'border-foreground/50')}>
      <div className="flex flex-col gap-4 p-4 md:p-5 xl:flex-row xl:items-center xl:gap-6">
        <header className="xl:w-52 xl:shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight">{label}</h2>
            <span className={cn(' px-2 py-0.5 text-xs', active ? 'bg-foreground/15 text-foreground' : 'bg-white/[0.07] text-muted-foreground')}>
              {active ? 'Active' : 'Ready'}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {active ? `${plural(people, 'person', 'people')}, ${plural(messages, 'message')}` : 'Can be imported. No data yet.'}
          </p>
          {lastImportAt && <p className="text-xs text-muted-foreground">New people {ago(lastImportAt)}</p>}
          {!active && command && (
            <div className="mt-2">
              <CopyCommand command={command} />
            </div>
          )}
          {inScope && <p className="mt-1 text-xs text-foreground">Your current scope</p>}
        </header>
        <ol className="flex min-w-0 flex-1 flex-col md:flex-row">
          {stages.map((s, i) => (
            <li key={s.key} className="flex min-w-0 flex-1 flex-col md:flex-row md:first:flex-[0.88]">
              {i > 0 && <Pipe flowing={s.pending > 0} />}
              <StageButton stage={s} pipeline={pipeline} open={s === selected} />
            </li>
          ))}
        </ol>
      </div>
      {selected && <StageDetail key={selected.key} stage={selected} source={source} command={STAGES[selected.key].command ?? command} />}
    </section>
  )
}

/** The link into a stage. Sparks run along it while that stage has work waiting. */
const Pipe = ({ flowing }: { flowing: boolean }) => (
  <span
    aria-hidden
    className={cn(
      'relative ml-7 h-5 w-0.5 shrink-0 self-start bg-white/10 md:ml-0 md:h-0.5 md:w-6 md:self-center lg:w-9',
      flowing && 'bg-foreground/35',
    )}
  >
    {flowing &&
      [0, 0.8].map((delay) => (
        <span
          key={delay}
          style={{ animationDelay: `${delay}s` }}
          className="absolute -top-0.5 -left-0.5 size-1.5 bg-foreground opacity-0 [--from:0_0] [--to:0_16px] motion-safe:animate-[flow_1.6s_linear_infinite] md:[--to:20px_0] lg:[--to:32px_0]"
        />
      ))}
  </span>
)

function StageButton({ stage, pipeline, open }: { stage: Stage; pipeline: Pipeline; open: boolean }) {
  const { icon: Icon, unit, output } = STAGES[stage.key]
  const all = stage.done + stage.pending + stage.failed
  const finished = all > 0 && stage.done === all
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setParams({ source: pipeline.source, stage: open ? 'none' : stage.key }, true)}
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-2 border border-white/10 bg-white/[0.03] p-3 text-left transition-colors hover:border-white/20 hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-ring',
        open && 'border-foreground/60 bg-foreground/10 hover:border-foreground/60 hover:bg-foreground/15',
      )}
    >
      <span className="flex w-full items-center gap-2 text-sm font-medium">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{stage.label}</span>
        {finished && <Check aria-label="Up to date" className="ml-auto size-3.5 shrink-0 text-foreground" />}
      </span>
      <span aria-hidden className="flex h-1.5 w-full gap-0.5 overflow-hidden">
        {stage.done > 0 && <span className="bg-foreground" style={{ flexGrow: stage.done }} />}
        {stage.failed > 0 && <span className="min-w-1.5 bg-destructive" style={{ flexGrow: stage.failed }} />}
        {(stage.pending > 0 || all === 0) && <span className="min-w-1.5 bg-foreground/20" style={{ flexGrow: stage.pending || 1 }} />}
      </span>
      <span className="flex flex-wrap gap-x-4 text-xs text-muted-foreground md:flex-col">
        {all === 0 ? (
          <span>{stage.key === 'import' ? 'Waiting for an export' : 'Nothing to do yet'}</span>
        ) : stage.key === 'import' ? (
          <>
            <span>{count(pipeline.messages, 'message')}</span>
            <span>{pipeline.people === 1 ? '1 person' : `${short(pipeline.people)} people`}</span>
          </>
        ) : (
          <>
            <span>
              {stage.pending > 0 ? <strong className="font-medium text-foreground">{count(stage.pending, unit)} to go</strong> : `${count(stage.done, unit)} done`}
            </span>
            {stage.failed > 0 ? (
              <span className="flex items-center gap-1 text-destructive">
                <CircleAlert aria-hidden className="size-3" /> {short(stage.failed)} failed
              </span>
            ) : (
              output && <span>{count(stage.output, output)}</span>
            )}
          </>
        )}
      </span>
    </button>
  )
}

function StageDetail({ stage, source, command }: { stage: Stage; source: string; command: string | null }) {
  const { about, unit, output } = STAGES[stage.key]
  return (
    <div className="flex flex-col gap-5 border-t border-white/[0.07] bg-white/[0.02] p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="text-sm font-semibold">{stage.label}</h3>
          <Note>{about}</Note>
          {stage.key !== 'import' && (
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Counts done={stage.done} pending={stage.pending} failed={stage.key === 'agents' ? stage.failed : null} output={stage.output} unit={unit} outputUnit={output} />
              {stage.key === 'agents' && (
                <span className="text-muted-foreground">
                  {short(stage.tokens)} tokens, {dollars(stage.cost)}
                </span>
              )}
            </p>
          )}
        </div>
        {command && (
          <div className="flex min-w-0 flex-col gap-1">
            <CopyCommand command={command} />
            {stage.key !== 'import' && <p className="text-xs text-muted-foreground">Works through every source.</p>}
          </div>
        )}
      </div>
      <ul aria-label={`Tools in ${stage.label}`} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {stage.tools.map((t) => (
          <li key={t.name} className="flex min-w-0 flex-col gap-1.5 border border-white/[0.07] bg-card p-3.5 text-sm">
            <p className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-medium break-words">{t.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground capitalize">{t.kind}</span>
            </p>
            <p className="text-pretty text-muted-foreground">{t.description}</p>
            <p className="mt-auto flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs empty:hidden">
              <Counts {...t} unit={unit} outputUnit={output} />
            </p>
          </li>
        ))}
      </ul>
      {stage.key === 'agents' && <Jobs source={source} />}
    </div>
  )
}

type CountProps = Pick<Tool, 'done' | 'pending' | 'failed' | 'output'> & { unit: string; outputUnit: string }

/** Null means nobody keeps count, which is not the same as zero. */
const Counts = ({ done, pending, failed, output, unit, outputUnit }: CountProps) => (
  <>
    {done !== null && <span>{count(done, unit)} done</span>}
    {Boolean(pending) && <span>{short(pending!)} to go</span>}
    {Boolean(failed) && <span className="text-destructive">{short(failed!)} failed</span>}
    {output !== null && outputUnit && <span className="text-muted-foreground">{count(output, outputUnit)} found</span>}
  </>
)

const JOB_STATUS: Record<string, { name: string; icon?: LucideIcon; className: string }> = {
  queued: { name: 'Waiting', className: 'text-muted-foreground' },
  running: { name: 'Running', className: 'text-foreground' },
  done: { name: 'Done', icon: Check, className: 'text-muted-foreground' },
  failed: { name: 'Failed', icon: X, className: 'text-destructive' },
}

function Jobs({ source }: { source: string }) {
  const [onlyFailed, setOnlyFailed] = useState(false)
  const query = useQuery<{ recentJobs: Job[] }>(JOBS, { source }, REFRESH_MS)
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 className="text-xs font-medium text-muted-foreground">Latest jobs for {sourceName(source)}</h4>
        <button type="button" aria-pressed={onlyFailed} onClick={() => setOnlyFailed(!onlyFailed)} className={cn(LINK, 'text-xs text-muted-foreground')}>
          {onlyFailed ? 'Show all' : 'Only failed'}
        </button>
      </div>
      <Answer query={query}>
        {({ recentJobs }) => {
          const jobs = recentJobs.filter((j) => !onlyFailed || j.status === 'failed')
          if (jobs.length === 0) return <Note>{onlyFailed ? 'None of the latest jobs failed.' : 'No jobs yet. They are queued as messages are read.'}</Note>
          return (
            <div className="max-h-96 overflow-y-auto border border-white/[0.07] bg-card [scrollbar-width:thin]" tabIndex={0} role="region" aria-label="Latest jobs">
              <table className="w-full table-fixed text-left text-sm">
                <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-24 py-2.5 pr-2 pl-4 font-medium">Status</th>
                    <th scope="col" className="px-2 font-medium">Who and what</th>
                    <th scope="col" className="hidden w-20 px-2 text-right font-medium md:table-cell">Tries</th>
                    <th scope="col" className="hidden w-24 px-2 text-right font-medium md:table-cell">Tokens</th>
                    <th scope="col" className="hidden w-24 px-2 text-right font-medium md:table-cell">Cost</th>
                    <th scope="col" className="w-28 py-2.5 pr-4 pl-2 text-right font-medium">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => {
                    const { name, icon: Icon, className } = JOB_STATUS[j.status] ?? { name: j.status, className: '' }
                    return (
                      <tr key={j.id} className="border-t border-white/5 align-top">
                        <td className="py-2 pr-2 pl-4">
                          <span className={cn('flex items-center gap-1.5', className)}>
                            {Icon ? <Icon aria-hidden className="size-3.5" /> : <span aria-hidden className={cn('mx-1 size-1.5 bg-current', j.status === 'running' && 'motion-safe:animate-pulse')} />}
                            {name}
                          </span>
                        </td>
                        <td className="px-2 py-2">
                          <PersonLink id={j.person.id} className="hover:underline">
                            {j.person.name}
                          </PersonLink>
                          <span className="text-muted-foreground"> {j.kind}</span>
                          {j.error && <span className="block text-xs break-words text-destructive">{j.error}</span>}
                        </td>
                        <td className="hidden px-2 py-2 text-right tabular-nums md:table-cell">{j.attempts}</td>
                        <td className="hidden px-2 py-2 text-right tabular-nums md:table-cell">{j.tokens.toLocaleString('en')}</td>
                        <td className="hidden px-2 py-2 text-right tabular-nums md:table-cell">{dollars(j.cost)}</td>
                        <td className="py-2 pr-4 pl-2 text-right text-muted-foreground whitespace-nowrap">{ago(j.updatedAt)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        }}
      </Answer>
    </section>
  )
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      useBrain.setState({ error: "Couldn't copy. Select the command and copy it by hand." })
    }
  }
  return (
    <span className="flex w-fit max-w-full items-center gap-1 bg-white/5 py-1 pr-1 pl-3">
      <code className="min-w-0 font-mono text-xs break-words">{command}</code>
      <Button variant="ghost" size="icon-xs" aria-label={copied ? 'Copied' : `Copy ${command}`} onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </span>
  )
}
