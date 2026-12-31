import { useState, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { Accounts, type AddAccount } from '@/components/accounts'
import { SourceAccess, type AiSource } from '@/components/ai-access'
import { AppKeys } from '@/components/app-keys'
import { HowTo } from '@/components/how-to'
import { More } from '@/components/more'
import { Answer, CARD, LINK, Meter, Note, PageHeader, Scroll } from '@/components/panel'
import { SourceLabel } from '@/components/source-icon'
import { ACCOUNT, type Account } from '@/lib/api'
import type { Destination } from '@/lib/ai'
import { NO_DATE, ago, dateOf, isoOf, monthOf, plural, toDate } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo } from '@/lib/router'
import type { Settings } from '@/lib/settings'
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
/** "1 May 2026", or both ends when they differ. */
const span = (from: string, to: string, format: (at: string) => string) => (format(from) === format(to) ? format(from) : `${format(from)} to ${format(to)}`)

export function Sources() {
  const query = useQuery<Data>(QUERY, {}, REFRESH_MS)
  return (
    <>
      <PageHeader title="Sources">The apps in your brain. For each one you decide whether your AI may read it.</PageHeader>
      <Scroll>
        <Answer query={query} className="flex max-w-4xl flex-col gap-3">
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
      {active.map((s) => (
        <SourceCard key={s.source} source={s} inScope={s.source === scope} ai={aiOf(s.source)} destinations={aiDestinations} unnamedGoogle={unnamedGoogle} />
      ))}
      <ByHand scope={scopes.find((s) => s.name === 'manual')} ai={aiOf('manual')} destinations={aiDestinations} />
      {strayImports.length > 0 && (
        <section className={cn(CARD, 'p-4')}>
          <h2 className="font-medium">Imports that left nothing here</h2>
          <Note>They failed, had nothing in them, or their data has been deleted since.</Note>
          <History imports={strayImports} named />
        </section>
      )}
      {others.length > 0 && <AddApp sources={others} />}
      <More title="Keys for Notion and Slack"><Keys /></More>
    </>
  )
}

/** Opens a page with this source chosen, as if you had picked it in the scope switcher. */
function ScopeLink({ to, params, scope, label, children }: { to: string; params?: Record<string, string>; scope: string; label?: string; children: ReactNode }) {
  const setScope = useBrain((s) => s.setScope)
  return (
    <a href={hrefTo(to, params)} aria-label={label} onClick={() => setScope(scope)} className={cn(LINK, 'underline decoration-star/25 hover:decoration-current')}>
      {children}
    </a>
  )
}

function SourceCard({ source: s, inScope, ai, destinations, unnamedGoogle }: { unnamedGoogle: string[]; source: Source; inScope: boolean; ai?: AiSource; destinations: Destination[] }) {
  const messages = s.received + s.sent
  const link = { scope: s.source }
  // Asked once, so it must not hide behind a click.
  const asks = s.accounts.some((a) => a.needsHandle)
  const accounts = <Accounts source={s.source} name={s.label} accounts={s.accounts} unnamedGoogle={unnamedGoogle} add={s.addAccount} />
  const failed = Boolean(s.imports[0]?.error)
  return (
    <section aria-label={s.label} className={cn(CARD, 'min-w-0', inScope && 'ring-1 ring-star/50')}>
      <header className="flex items-baseline gap-4 px-4 pt-4 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="min-w-0 text-lg font-medium break-words text-foreground"><SourceLabel source={s.source} name={s.label} /></h2>
          <Freshness source={s} />
          {failed && (
            <span className="flex items-center gap-1 text-destructive">
              <CircleAlert aria-hidden className="size-3" /> The latest import failed
            </span>
          )}
          {inScope && <span className="text-foreground">You are looking at this one only</span>}
        </div>
      </header>
      <p className="px-4 pt-1 pb-4 text-pretty">{contentsOf(s)}</p>
      {ai && <SourceAccess ai={ai} name={s.label} destinations={destinations} />}
      {asks && accounts}
      <More title="Details" className="border-t border-border px-4 py-1.5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
        <Figure name="People" value={s.people ? <ScopeLink {...link} to="people" label={`${plural(s.people, 'person', 'people')} from ${s.label}`}>{full(s.people)}</ScopeLink> : '0'} />
        <Figure name="Messages" value={messages ? <ScopeLink {...link} to="people" params={{ sort: 'MESSAGES' }} label={`${plural(messages, 'message')} from ${s.label}, by person`}>{full(messages)}</ScopeLink> : '0'}>
          {messages > 0 && `${full(s.received)} received, ${full(s.sent)} sent`}
        </Figure>
        {s.notes > 0 && (
          <Figure name={s.source === 'reminders' ? 'Reminders' : 'Notes'} value={<a href={hrefTo('notes', { source: s.source })} aria-label={`${plural(s.notes, 'note')} from ${s.label}`} className={cn(LINK, 'underline decoration-star/25 hover:decoration-current')}>{full(s.notes)}</a>}>
            {ai && ai.privateNotes > 0 && `${full(ai.privateNotes)} private`}
          </Figure>
        )}
        {s.events > 0 && <Figure name={s.source === 'calls' ? 'Calls' : 'Meetings'} value={full(s.events)}>{s.source === 'calls' ? 'With people you know' : 'A repeating one counts once'}</Figure>}
        {s.events > 0 && !messages && s.firstEventAt && s.lastEventAt && (
          <Figure name="Period" value={<span className="text-sm">{span(s.firstEventAt, s.lastEventAt, monthOf)}</span>}>
            Latest {ago(s.lastEventAt)}
          </Figure>
        )}
        {s.firstMessageAt && s.lastMessageAt && (
          <Figure name="Period" value={<span className="text-sm">{span(s.firstMessageAt, s.lastMessageAt, monthOf)}</span>}>
            Latest message {ago(s.lastMessageAt)}
          </Figure>
        )}
        {messages > 0 && (
          <Figure name="Read by AI" value={percent(s.read, messages)}>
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
                {s.people + messages > 0 && (
          <a href={hrefTo('pipelines', { source: s.source })} className={cn(LINK, 'w-fit text-sm text-muted-foreground underline decoration-star/25 hover:text-foreground')}>
            See how far it is<span className="sr-only"> of {s.label}</span>
          </a>
        )}
        {!asks && accounts}
        <h3 className="text-sm font-medium">Every import so far</h3>
          <History imports={s.imports} accounts={s.accounts} />
          {s.unrecorded && (
            <Note>
              {plural(s.unrecorded.people, 'person', 'people')} came in before imports were recorded, {s.unrecorded.firstAt.slice(0, 10) === s.unrecorded.lastAt.slice(0, 10) ? 'on' : 'from'}{' '}
              {span(s.unrecorded.firstAt, s.unrecorded.lastAt, dateOf)}. Which files they came from, and when their messages were added, is unknown.
            </Note>
          )}
          {!s.unrecorded && s.imports.length === 0 && <Note>No import is on record. This may have been added through the API.</Note>}
      </More>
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
  <time dateTime={isoOf(at)} title={isoOf(at) && toDate(at).toLocaleString('en')}>
    {children}
  </time>
)

function History({ imports, named, accounts = [] }: { imports: Import[]; named?: boolean; accounts?: Account[] }) {
  if (imports.length === 0) return null
  return (
    <ul className="max-h-72 overflow-y-auto text-sm [scrollbar-width:thin]">
      {imports.map((i) => (
        <li key={i.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t border-border py-2 first:border-t-0">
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
        <a href={hrefTo('world')} className={cn(LINK, 'underline decoration-star/25 hover:decoration-current')}>
          {plural(notes, 'note')} in My world
        </a>
      )}
    </p>
    {ai && <SourceAccess ai={ai} name="people you added by hand" destinations={destinations} />}
    </section>
  )
}

/** "456 people and 1,199 messages, from Aug 2021 to Dec 2026" */
function contentsOf(s: Source) {
  const messages = s.received + s.sent
  const parts = [
    s.people && plural(s.people, 'person', 'people'),
    messages && plural(messages, 'message'),
    s.notes && plural(s.notes, s.source.includes('reminders') ? 'reminder' : 'note'),
    s.events && plural(s.events, s.source === 'calls' ? 'call' : 'meeting'),
  ].filter(Boolean)
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  const [from, to] = messages ? [s.firstMessageAt, s.lastMessageAt] : [s.firstEventAt, s.lastEventAt]
  return `${list}${from && to ? `, ${monthOf(from) === monthOf(to) ? `in ${monthOf(from)}` : `from ${monthOf(from)} to ${monthOf(to)}`}` : ''}.`
}

function Keys() {
  const query = useQuery<{ settings: Pick<Settings, 'keys'> }>('{ settings { keys { name from ending } } }')
  return <Answer query={query}>{({ settings }) => <AppKeys keys={settings.keys.filter((k) => /_TOKEN/.test(k.name))} />}</Answer>
}

/** One at a time, so that a list of twenty apps stays a list. */
function AddApp({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const ready = sources.filter((s) => s.command)
  const planned = sources.filter((s) => !s.command)
  const chosen = ready.find((s) => s.source === open)
  return (
    <section className="mt-5 flex flex-col gap-3">
      <div>
        <h2 className="text-xl font-medium tracking-tight">Add an app</h2>
        <Note>Click one to see how. Everything is copied to this computer, and your AI reads none of it until you allow it.</Note>
      </div>
      <div className="flex flex-wrap gap-2">
        {ready.map((s) => (
          <button
            key={s.source} type="button" aria-expanded={s.source === open} onClick={() => setOpen(s.source === open ? null : s.source)}
            className={cn('flex h-11 items-center gap-2 rounded-md border border-border px-3.5 text-sm font-medium hover:bg-star/5 focus-visible:outline-2 focus-visible:outline-ring', s.source === open && 'border-star bg-star/10')}
          >
            <SourceLabel source={s.source} name={s.label} />
          </button>
        ))}
      </div>
      {chosen && (
        <div role="region" aria-label={`Add ${chosen.label}`} className={cn(CARD, 'flex flex-col gap-3 p-4')}>
          <h3 className="font-medium">Add {chosen.label}</h3>
          <HowTo key={chosen.source} say={`Import my ${chosen.label} into Superbrain. Follow llms.txt in its folder, and tell me each thing I have to do myself.`} command={chosen.command} />
        </div>
      )}
      {planned.length > 0 && <Note>Coming later: {planned.map((s) => s.label).join(', ')}.</Note>}
    </section>
  )
}
