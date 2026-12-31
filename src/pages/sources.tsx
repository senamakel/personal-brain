import type { ReactNode } from 'react'
import { ChevronRight, CircleAlert } from 'lucide-react'
import { Accounts, type AddAccount } from '@/components/accounts'
import { SourceAccess, type AiSource } from '@/components/ai-access'
import { CopyCommand } from '@/components/copy-command'
import { Answer, CARD, LINK, Meter, Note, PageHeader, Scroll } from '@/components/panel'
import { SourceLabel } from '@/components/source-icon'
import { ACCOUNT, type Account } from '@/lib/api'
import type { Destination } from '@/lib/ai'
import { ago, plural, toDate } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Import = { id: string; accountId: string | null; source: string | null; file: string; startedAt: string; endedAt: string | null; people: number; messages: number; notes: number; events: number; error: string | null }
type Unrecorded = { people: number; firstAt: string; lastAt: string }
type Source = {
  source: string
  label: string
  status: 'active' | 'ready' | 'planned'
  command: string | null
  people: number
  received: number
  sent: number
  notes: number
  events: number
  firstEventAt: string | null
  lastEventAt: string | null
  facts: number
  signals: number
  insights: number
  openInsights: number
  firstMessageAt: string | null
  lastMessageAt: string | null
  read: number
  lastImportAt: string | null
  imports: Import[]
  accounts: Account[]
  addAccount: AddAccount | null
  unrecorded: Unrecorded | null
}
type Data = { sources: Source[]; strayImports: Import[]; scopes: { name: string; people: number; messages: number }[]; aiSources: AiSource[]; aiDestinations: Destination[] }

const IMPORT = 'id accountId source file startedAt endedAt people messages notes events error'
const QUERY = `{
  sources {
    source label status command people received sent notes events firstEventAt lastEventAt facts signals insights openInsights firstMessageAt lastMessageAt read lastImportAt
    accounts { ${ACCOUNT} } addAccount { command help }
    imports { ${IMPORT} } unrecorded { people firstAt lastAt }
  }
  strayImports { ${IMPORT} }
  scopes { name people messages }
  aiSources { source on people messages privatePeople privateMessages events notes privateNotes uncheckedNotes waiting }
  aiDestinations { use model host kind }
}`
const REFRESH_MS = 15_000

const full = (n: number) => n.toLocaleString('en')
const month = (at: string) => toDate(at).toLocaleDateString('en', { month: 'short', year: 'numeric' })
const day = (at: string) => toDate(at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })
/** "1 May 2026", or both ends when they differ. */
const span = (from: string, to: string, format: (at: string) => string) => (format(from) === format(to) ? format(from) : `${format(from)} to ${format(to)}`)

export function Sources() {
  const query = useQuery<Data>(QUERY, {}, REFRESH_MS)
  return (
    <>
      <PageHeader title="Sources">What is in your brain, where it came from, and how fresh it is.</PageHeader>
      <Scroll>
        <Answer query={query} className="flex flex-col gap-2">
          {(data) => <Lists {...data} />}
        </Answer>
      </Scroll>
    </>
  )
}

function Lists({ sources, strayImports, scopes, aiSources, aiDestinations }: Data) {
  const aiOf = (source: string) => aiSources.find((s) => s.source === source)
  const scope = useBrain((s) => s.scope)
  const active = sources.filter((s) => s.status === 'active')
  const others = sources.filter((s) => s.status !== 'active')
  const unnamedGoogle = active.filter((s) => (s.source === 'gmail' || s.source.startsWith('google-')) && s.accounts.some((a) => a.needsHandle)).map((s) => s.source)
  return (
    <>
      {active.length === 0 && (
        <div className={cn(CARD, 'flex flex-col gap-1 p-5')}>
          <h2 className="text-sm font-semibold">Nothing imported yet</h2>
          <Note>Get an export of your data from one of the services below, then run its command in a terminal. It shows up here once it is in.</Note>
        </div>
      )}
      {active.map((s) => (
        <SourceCard key={s.source} source={s} inScope={s.source === scope} ai={aiOf(s.source)} destinations={aiDestinations} unnamedGoogle={unnamedGoogle} />
      ))}
      <ByHand scope={scopes.find((s) => s.name === 'manual')} ai={aiOf('manual')} destinations={aiDestinations} />
      {strayImports.length > 0 && (
        <section className={cn(CARD, 'p-4')}>
          <h2 className="text-sm font-semibold">Imports that left nothing here</h2>
          <Note>They failed, had nothing in them, or their data has been deleted since.</Note>
          <History imports={strayImports} named />
        </section>
      )}
      {others.length > 0 && <Others sources={others} />}
    </>
  )
}

/** Opens a page with this source chosen, as if you had picked it in the scope switcher. */
function ScopeLink({ to, params, scope, label, children }: { to: string; params?: Record<string, string>; scope: string; label?: string; children: ReactNode }) {
  const setScope = useBrain((s) => s.setScope)
  return (
    <a href={hrefTo(to, params)} aria-label={label} onClick={() => setScope(scope)} className={cn(LINK, 'underline decoration-white/25 hover:decoration-current')}>
      {children}
    </a>
  )
}

function SourceCard({ source: s, inScope, ai, destinations, unnamedGoogle }: { unnamedGoogle: string[]; source: Source; inScope: boolean; ai?: AiSource; destinations: Destination[] }) {
  const messages = s.received + s.sent
  const link = { scope: s.source }
  const failed = Boolean(s.imports[0]?.error)
  return (
    <section aria-label={s.label} className={cn(CARD, 'min-w-0', inScope && 'border-foreground/50')}>
      <header className="flex items-baseline gap-4 px-4 pt-4 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="min-w-0 text-base font-semibold break-words text-foreground"><SourceLabel source={s.source} name={s.label} /></h2>
          <Freshness source={s} />
          {failed && (
            <span className="flex items-center gap-1 text-destructive">
              <CircleAlert aria-hidden className="size-3" /> The latest import failed
            </span>
          )}
          {inScope && <span className="text-foreground">Your current scope</span>}
        </div>
        {/* Notes don't go through it. */}
        {s.people + messages > 0 && (
          <a href={hrefTo('pipelines', { source: s.source })} className={cn(LINK, 'shrink-0 underline decoration-white/25 hover:text-foreground')}>
            Pipeline<span className="sr-only"> of {s.label}</span>
          </a>
        )}
      </header>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 p-4 sm:grid-cols-3 xl:grid-cols-6">
        <Figure name="People" value={s.people ? <ScopeLink {...link} to="people" label={`${plural(s.people, 'person', 'people')} from ${s.label}`}>{full(s.people)}</ScopeLink> : '0'} />
        <Figure name="Messages" value={messages ? <ScopeLink {...link} to="people" params={{ sort: 'MESSAGES' }} label={`${plural(messages, 'message')} from ${s.label}, by person`}>{full(messages)}</ScopeLink> : '0'}>
          {messages > 0 && `${full(s.received)} received, ${full(s.sent)} sent`}
        </Figure>
        {s.notes > 0 && (
          <Figure name={s.source === 'reminders' ? 'Reminders' : 'Notes'} value={<a href={hrefTo('notes', { source: s.source })} aria-label={`${plural(s.notes, 'note')} from ${s.label}`} className={cn(LINK, 'underline decoration-white/25 hover:decoration-current')}>{full(s.notes)}</a>}>
            {ai && ai.privateNotes > 0 && `${full(ai.privateNotes)} private`}
          </Figure>
        )}
        {s.events > 0 && <Figure name={s.source === 'calls' ? 'Calls' : 'Meetings'} value={full(s.events)}>{s.source === 'calls' ? 'With people you know' : 'A repeating one counts once'}</Figure>}
        {s.events > 0 && !messages && s.firstEventAt && s.lastEventAt && (
          <Figure name="Period" value={<span className="text-sm">{span(s.firstEventAt, s.lastEventAt, month)}</span>}>
            Latest {ago(s.lastEventAt)}
          </Figure>
        )}
        {s.firstMessageAt && s.lastMessageAt && (
          <Figure name="Period" value={<span className="text-sm">{span(s.firstMessageAt, s.lastMessageAt, month)}</span>}>
            Latest message {ago(s.lastMessageAt)}
          </Figure>
        )}
        {messages > 0 && (
          <Figure name="Read by a model" value={percent(s.read, messages)}>
            <Meter value={s.read / messages} label={`Share of ${s.label} messages read by a model`} className="my-1 max-w-32" />
            {!ai ? s.read < messages && `${full(messages - s.read)} to go` : !ai.on ? 'Switched off' : ai.waiting > 0 ? `${full(ai.waiting)} to go` : 'Up to date'}
          </Figure>
        )}
        {/* Those pages don't list everything, so each link says what it opens. */}
        <Figure name="Facts" value={full(s.facts)}>
          {s.signals > 0 && <ScopeLink {...link} to="signals" params={{ all: '1' }}>{plural(s.signals, 'need, offer or plan', 'needs, offers and plans')}</ScopeLink>}
        </Figure>
        <Figure name="Insights" value={full(s.insights)}>
          {s.insights > 0 && <ScopeLink {...link} to="insights">{full(s.openInsights)} open</ScopeLink>}
        </Figure>
      </dl>
      <Accounts source={s.source} name={s.label} accounts={s.accounts} unnamedGoogle={unnamedGoogle} add={s.addAccount} />
      {ai && <SourceAccess ai={ai} name={s.label} destinations={destinations} />}
      <details className="group border-t border-white/[0.07]">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="size-3 group-open:rotate-90" />
          Import history
          <span className="ml-auto">{s.imports.length ? plural(s.imports.length, 'import') : 'Not recorded'}</span>
        </summary>
        <div className="flex flex-col gap-2 px-4 pb-4">
          <History imports={s.imports} accounts={s.accounts} />
          {s.unrecorded && (
            <Note>
              {plural(s.unrecorded.people, 'person', 'people')} came in before imports were recorded, {s.unrecorded.firstAt.slice(0, 10) === s.unrecorded.lastAt.slice(0, 10) ? 'on' : 'from'}{' '}
              {span(s.unrecorded.firstAt, s.unrecorded.lastAt, day)}. Which files they came from, and when their messages were added, is unknown.
            </Note>
          )}
          {!s.unrecorded && s.imports.length === 0 && <Note>No import is on record. This may have been added through the API.</Note>}
        </div>
      </details>
    </section>
  )
}

/** Never says 100% or 0% unless it is true. */
function percent(part: number, whole: number) {
  const value = Math.round((part / whole) * 100)
  if (value === 100 && part < whole) return '99%'
  return value === 0 && part > 0 ? '1%' : `${value}%`
}

const Figure = ({ name, value, children }: { name: string; value: ReactNode; children?: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{name}</dt>
    <dd className="mt-0.5">
      <span className="flex min-h-7 items-center text-lg font-semibold tabular-nums">{value}</span>
      <div className="text-xs text-pretty text-muted-foreground tabular-nums">{children}</div>
    </dd>
  </div>
)

function Freshness({ source: { lastImportAt, unrecorded } }: { source: Source }) {
  if (lastImportAt) return <When at={lastImportAt}>Imported {ago(lastImportAt)}</When>
  if (unrecorded) return <When at={unrecorded.lastAt}>Last import not recorded, newest people added {ago(unrecorded.lastAt)}</When>
  return <span>No import on record</span>
}

const When = ({ at, children }: { at: string; children: ReactNode }) => (
  <time dateTime={toDate(at).toISOString()} title={toDate(at).toLocaleString('en')}>
    {children}
  </time>
)

function History({ imports, named, accounts = [] }: { imports: Import[]; named?: boolean; accounts?: Account[] }) {
  if (imports.length === 0) return null
  return (
    <ul className="max-h-72 overflow-y-auto text-sm [scrollbar-width:thin]">
      {imports.map((i) => (
        <li key={i.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t border-white/5 py-2 first:border-t-0">
          <span className="w-28 shrink-0 text-xs text-muted-foreground">
            <When at={i.startedAt}>{ago(i.startedAt)}</When>
          </span>
          <span className="min-w-0 flex-1 basis-40 break-words">
            {i.file}
            {named && <span className="text-muted-foreground"> {i.source ? <SourceLabel source={i.source} /> : 'unknown source'}</span>}
            {accounts.length > 1 && i.accountId && <span className="text-muted-foreground"> {accounts.find((a) => a.id === i.accountId)?.label}</span>}
          </span>
          <span className={cn('min-w-0 text-xs break-words text-muted-foreground tabular-nums', i.error && 'basis-full text-destructive')}>
            {i.error
              ? `Failed, nothing was added. ${i.error}`
              : !i.endedAt
                ? 'Still running, or stopped before it finished'
                : [
                    i.people && plural(i.people, 'new person', 'new people'),
                    i.messages && plural(i.messages, 'new message'),
                    i.notes && plural(i.notes, 'new note'),
                    i.events && plural(i.events, 'new meeting or call', 'new meetings and calls'),
                  ].filter(Boolean).join(', ') || 'Nothing new'}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Your own entries are no import, but leaving them out would make the numbers look wrong. */
function ByHand({ scope, ai, destinations }: { scope?: Data['scopes'][number]; ai?: AiSource; destinations: Destination[] }) {
  const notes = useBrain((s) => s.notes.length)
  if (!scope?.people && !scope?.messages && !notes) return null
  return (
    <section aria-label="Not from an import" className={cn(CARD, 'min-w-0')}>
    <p className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-sm text-muted-foreground">
      Not from an import:
      {scope && scope.people + scope.messages > 0 && (
        <ScopeLink scope="manual" to="people">
          {plural(scope.people, 'person', 'people')} added by hand{scope.messages > 0 && `, with ${plural(scope.messages, 'message')}`}
        </ScopeLink>
      )}
      {notes > 0 && (
        <a href={hrefTo('world')} className={cn(LINK, 'underline decoration-white/25 hover:decoration-current')}>
          {plural(notes, 'note')} in My world
        </a>
      )}
    </p>
    {ai && <SourceAccess ai={ai} name="people you added by hand" destinations={destinations} />}
    </section>
  )
}

const Others = ({ sources }: { sources: Source[] }) => (
  <section className="mt-3 px-1">
    <h2 className="text-xs font-medium text-muted-foreground">Not imported yet</h2>
    <ul className="mt-1 text-sm text-muted-foreground">
      {sources.map((s) => (
        <li key={s.source} className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/5 py-1.5 first:border-t-0">
          <span><SourceLabel source={s.source} name={s.label} /></span>
          {s.command ? <CopyCommand command={s.command} /> : <span className="text-xs">Planned</span>}
        </li>
      ))}
    </ul>
  </section>
)
