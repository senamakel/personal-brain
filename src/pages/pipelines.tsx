import { Bot, Check, CircleAlert, Clock, Download, FileSearch, Minus, ScanText, Sparkles, WandSparkles, type LucideIcon } from 'lucide-react'
import { AccountProgress } from '@/components/accounts'
import { CopyCommand } from '@/components/copy-command'
import { HowTo } from '@/components/how-to'
import { More } from '@/components/more'
import { Button } from '@/components/ui/button'
import { Answer, CARD, LINK, Note, PageHeader, Scroll } from '@/components/panel'
import { SourceLabel } from '@/components/source-icon'
import { ACCOUNT, type Account } from '@/lib/api'
import { ago, plural, short } from '@/lib/format'
import { progressOf, type StageKey } from '@/lib/progress'
import { useQuery } from '@/lib/query'
import { hrefTo, setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Tool = { name: string; kind: string; description: string; done: number | null; pending: number | null; failed: number | null; output: number | null }
type Stage = { key: StageKey; label: string; done: number; pending: number; failed: number; skipped: number; output: number; tools: Tool[] }
type Pipeline = {
  source: string
  label: string
  status: 'active' | 'ready' | 'planned'
  command: string | null
  people: number
  messages: number
  lastImportAt: string | null
  accounts: Account[]
  stages: Stage[]
}

const PIPELINES = `{ pipelines {
  source label status command people messages lastImportAt accounts { ${ACCOUNT} }
  stages { key label done pending failed skipped output tools { name kind description done pending failed output } }
} }`
const REFRESH_MS = 5000

const STAGES: Record<StageKey, { name: string; icon: LucideIcon; color: string; unit: string; output: string; about: string; command?: string }> = {
  import: { name: 'Bring in', icon: Download, color: '#3da5ff', unit: 'item', output: '', about: 'Reads the export and stores its people and messages. Importing the same export twice adds nothing twice.' },
  clean: { name: 'Tidy up', icon: WandSparkles, color: '#22d3ee', unit: 'message', output: 'fact', about: 'Runs on this computer only. Tidies each message and picks out what simple rules can find.', command: 'pnpm ingest --no-llm' },
  extract: { name: 'Find facts', icon: FileSearch, color: '#ffa800', unit: 'message', output: 'fact', about: 'A model reads the cleaned messages and writes down what they say about people.', command: 'pnpm ingest' },
  embed: { name: 'Make searchable', icon: ScanText, color: '#00dc82', unit: 'document', output: '', about: 'Chats, people and insights become short Markdown documents on this computer. An embedding model then makes them searchable by meaning, for you and the agents.', command: 'pnpm embed' },
  agents: { name: 'Find opportunities', icon: Sparkles, color: '#a78bfa', unit: 'job', output: 'insight', about: 'Agents look at one person at a time for something worth your attention.', command: 'pnpm worker' },
}

const count = (n: number, unit: string) => `${short(n)} ${unit}${n === 1 ? '' : 's'}`
export function Pipelines() {
  const query = useQuery<{ pipelines: Pipeline[] }>(PIPELINES, {}, REFRESH_MS)
  // Another page can link to one step of one app.
  const linked = useRoute().params.has('source')
  return (
    <>
      <PageHeader title="Progress">What Superbrain has done with your messages, and what comes next.</PageHeader>
      <Scroll>
        <Answer query={query} className="flex flex-col gap-5">
          {({ pipelines }) => (
            <>
              <Summary pipelines={pipelines} />
              <More title="See it for each app" open={linked}>
                <Lanes pipelines={pipelines} />
              </More>
            </>
          )}
        </Answer>
      </Scroll>
    </>
  )
}

function Summary({ pipelines }: { pipelines: Pipeline[] }) {
  const { steps, next, empty } = progressOf(pipelines)
  if (empty)
    return (
      <section className={cn(CARD, 'flex max-w-3xl flex-col items-start gap-3 p-5')}>
        <h2 className="text-lg font-medium">Nothing to work on yet</h2>
        <Note>Bring in an app first. Then this page shows how far it is.</Note>
        <Button asChild size="sm"><a href={hrefTo('sources')}>Choose an app</a></Button>
      </section>
    )
  return (
    <section className={cn(CARD, 'flex max-w-3xl flex-col gap-5 p-5')}>
      <h2 className="text-lg font-medium">{next ? `Next: ${next.name.toLowerCase()}` : 'Everything is up to date'}</h2>
      {next && <div className="flex flex-col gap-3"><p className="text-pretty">{next.what(next.pending)}</p><HowTo key={next.key} say={next.say} command={next.command} /></div>}
      <ul className="flex flex-col divide-y divide-border border-t border-border">
        {steps.map((s) => (
          <li key={s.key} className="flex items-center gap-3 py-2.5 text-sm">
            {s.state === 'done' ? <Check aria-hidden className="size-4 shrink-0 text-confirm" /> : s.state === 'waiting' ? <Clock aria-hidden className="size-4 shrink-0 text-again" /> : <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1">{s.name}</span>
            <span className="text-right text-muted-foreground tabular-nums">
              {s.state === 'done' ? 'Done' : s.state === 'waiting' ? `${s.pending.toLocaleString('en')} to go` : 'Nothing to do yet'}
              {s.failed > 0 && <span className="text-destructive">, {s.failed.toLocaleString('en')} failed</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Lanes({ pipelines }: { pipelines: Pipeline[] }) {
  const scope = useBrain((s) => s.scope)
  const { params } = useRoute()
  const live = pipelines.filter((p) => p.status !== 'planned')
  const planned = pipelines.filter((p) => p.status === 'planned')
  // Closed until you ask for one, here or through a link from another page.
  const source = params.get('source')
  const stage = params.get('stage') ?? 'agents'
  return (
    <>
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
              <li key={p.source} className="flex flex-col gap-2 rounded-xl border border-dashed border-border px-5 py-4 text-muted-foreground">
                <p className="flex items-baseline justify-between text-sm">
                  <span><SourceLabel source={p.source} name={p.label} /></span> <span className="text-xs">Planned</span>
                </p>
                <p className="flex flex-wrap items-center gap-2 text-xs opacity-70">
                  {p.stages.map((s, i) => (
                    <span key={s.key} className="flex items-center gap-2">
                      {i > 0 && <span aria-hidden className="w-3 border-t border-dashed border-star/25" />}
                      {STAGES[s.key].name}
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

function Lane({ pipeline, inScope, open }: { pipeline: Pipeline; inScope: boolean; open: string | null }) {
  const { source, label, status, command, people, messages, lastImportAt, accounts, stages } = pipeline
  const selected = stages.find((s) => s.key === open)
  const active = status === 'active'
  return (
    <section aria-label={label} className={cn(CARD, 'overflow-hidden', inScope && 'border-foreground/50')}>
      <div className="flex flex-col gap-4 p-4 md:p-5 xl:flex-row xl:items-center xl:gap-6">
        <header className="xl:w-52 xl:shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight"><SourceLabel source={source} name={label} /></h2>
            <span className={cn('rounded-sm px-2 py-0.5 text-xs', active ? 'bg-foreground/15 text-foreground' : 'bg-star/[0.07] text-muted-foreground')}>
              {active ? 'Active' : 'Ready'}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {active ? `${plural(people, 'person', 'people')}, ${plural(messages, 'message')}` : 'Can be imported. No data yet.'}
          </p>
          {accounts.length === 1 && (accounts[0].handle || accounts[0].name) && <p className="truncate text-xs text-muted-foreground" title={accounts[0].label}>{accounts[0].label}</p>}
          {lastImportAt && <p className="text-xs text-muted-foreground">New people {ago(lastImportAt)}</p>}
          {!active && command && (
            <div className="mt-2">
              <CopyCommand command={command} />
            </div>
          )}
          {inScope && <p className="mt-1 text-xs text-foreground">You are looking at this one only</p>}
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
      {accounts.length > 1 && <AccountProgress accounts={accounts} />}
      {selected && <StageDetail key={selected.key} stage={selected} command={STAGES[selected.key].command ?? command} />}
    </section>
  )
}

/** The link into a stage. Sparks run along it while that stage has work waiting. */
const Pipe = ({ flowing }: { flowing: boolean }) => (
  <span
    aria-hidden
    className={cn(
      'relative ml-7 h-5 w-0.5 shrink-0 self-start bg-star/10 md:ml-0 md:h-0.5 md:w-6 md:self-center lg:w-9',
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
  const { name, icon: Icon, color, unit, output } = STAGES[stage.key]
  const all = stage.done + stage.pending + stage.failed
  const finished = all > 0 && stage.done === all
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setParams({ source: pipeline.source, stage: open ? 'none' : stage.key }, true)}
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-2 rounded-lg border border-border bg-star/[0.03] p-3 text-left transition-colors hover:border-star/20 hover:bg-star/[0.06] focus-visible:outline-2 focus-visible:outline-ring',
        open && 'border-foreground/60 bg-foreground/10 hover:border-foreground/60 hover:bg-foreground/15',
      )}
    >
      <span className="flex w-full items-center gap-2 text-sm font-medium">
        <Icon aria-hidden color={color} className="size-4 shrink-0" />
        <span className="truncate">{name}</span>
        {finished && <Check aria-label="Up to date" className="ml-auto size-3.5 shrink-0 text-confirm" />}
      </span>
      <span aria-hidden className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
        {stage.done > 0 && <span className="bg-foreground" style={{ flexGrow: stage.done }} />}
        {stage.failed > 0 && <span className="min-w-1.5 bg-destructive" style={{ flexGrow: stage.failed }} />}
        {(stage.pending > 0 || all === 0) && <span className="min-w-1.5 bg-foreground/20" style={{ flexGrow: stage.pending || 1 }} />}
      </span>
      <span className="flex flex-wrap gap-x-4 text-xs text-muted-foreground md:flex-col">
        {all === 0 ? (
          <span>{stage.key === 'import' ? 'Waiting for an export' : stage.skipped > 0 ? `${count(stage.skipped, 'message')} kept from AI` : 'Nothing to do yet'}</span>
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
            {stage.skipped > 0 && <span>{count(stage.skipped, 'message')} kept from AI</span>}
          </>
        )}
      </span>
    </button>
  )
}

function StageDetail({ stage, command }: { stage: Stage; command: string | null }) {
  const { name, about, unit, output } = STAGES[stage.key]
  return (
    <div className="flex flex-col gap-5 border-t border-border bg-star/[0.02] p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="text-sm font-semibold">{name}</h3>
          <Note>{about}</Note>
          {stage.key !== 'import' && (
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Counts done={stage.done} pending={stage.pending} failed={stage.key === 'agents' ? stage.failed : null} output={stage.output} unit={unit} outputUnit={output} />
              {stage.skipped > 0 && (
                <span>
                  {count(stage.skipped, 'message')} skipped: kept private, or the source is <a href={hrefTo('sources')} className={cn(LINK, 'underline decoration-star/25')}>switched off</a>
                </span>
              )}
            </p>
          )}
        </div>
        {command && (
          <div className="flex min-w-0 flex-col gap-1">
            <CopyCommand command={command} />
            {stage.key !== 'import' && <p className="text-xs text-muted-foreground">{stage.key === 'clean' ? 'Works through every source.' : 'Works through every source AI may read. Add --source and its name for only one.'}</p>}
          </div>
        )}
      </div>
      <ul aria-label={`Tools for “${name}”`} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {stage.tools.map((t) => (
          <li key={t.name} className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-star/[0.06] p-3.5 text-sm">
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
