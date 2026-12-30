import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { PropsEditor } from '@/components/props-editor'
import { ScopeSwitcher } from '@/components/scope-switcher'
import { ROW, SectionTitle } from '@/components/section'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { World } from '@/components/world'
import type { FactWithPerson, Message, Person } from '@/lib/api'
import { matchPeople, WORLD } from '@/lib/filter'
import { isSignal, SIGNAL_KINDS, SIGNALS } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { inScope, useBrain } from '@/store'

const NetworkGraph = lazy(() => import('@/components/network-graph'))

/** Keeps the rest of the app usable if the 3D view can't start (no WebGL). */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <p className="absolute right-6 bottom-6 text-sm text-muted-foreground">
        The 3D view needs WebGL, which this browser has turned off.
      </p>
    )
  }
}

const PANEL = 'rounded-2xl border border-white/10 bg-[#0a121b]/75 shadow-2xl shadow-black/50 backdrop-blur-xl'

export default function App() {
  const { people, loaded, error, load, search, setSearch, selectedId, scope } = useBrain()
  const shown = useBrain(inScope).people

  useEffect(() => void load(), [load])

  const empty = loaded && people.length === 0
  return (
    <div className="relative h-dvh overflow-hidden bg-[#05080d]">
      <SceneBoundary>
        <Suspense>
          <NetworkGraph />
        </Suspense>
      </SceneBoundary>

      <aside
        className={cn(
          PANEL,
          'absolute inset-x-3 bottom-3 flex h-[44dvh] flex-col gap-4 p-4 md:inset-x-auto md:top-5 md:bottom-5 md:left-5 md:h-auto md:w-[340px] md:p-5',
        )}
      >
        <header className="flex items-baseline justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight">Personal Brain</h1>
          {!empty && loaded && (
            <p className="text-sm text-muted-foreground tabular-nums">{shown.filter((p) => !p.isMe).length.toLocaleString()} people</p>
          )}
        </header>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {loaded && <ScopeSwitcher />}
        {empty && scope !== WORLD ? (
          <EmptyState />
        ) : (
          <>
            {/* Without people there is nothing to search. */}
            <div className="relative" hidden={empty}>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                aria-label="Search people and messages"
                placeholder="Search people and messages"
                className="h-10 rounded-xl pl-9"
                value={search}
                onChange={(e) => void setSearch(e.target.value)}
              />
            </div>
            <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 [scrollbar-width:thin]">
              {search.trim() ? <SearchResults /> : selectedId ? <PersonPanel /> : scope === WORLD ? <World /> : <Discoveries />}
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

function EmptyState() {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-base">Nothing in here yet.</p>
      <p className="text-muted-foreground">Import a LinkedIn or Telegram export and the people in it appear inside the brain.</p>
      <code className="rounded-lg bg-white/5 px-3 py-2 font-mono text-xs">pnpm ingest path/to/export</code>
      <p className="text-muted-foreground">Or look around a made-up network first.</p>
      <code className="rounded-lg bg-white/5 px-3 py-2 font-mono text-xs">pnpm demo</code>
    </div>
  )
}

function Dot({ kind }: { kind: string }) {
  const color = isSignal(kind) ? SIGNALS[kind].color : '#8fb8d8'
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ background: color, boxShadow: `0 0 10px 1px ${color}` }}
    />
  )
}

function Discoveries() {
  const { insights, leads } = useBrain(inScope)
  const { signal, setSignal, select } = useBrain()
  const shown = leads.filter((l) => !signal || l.kind === signal)
  return (
    <>
      <div className="mb-2 grid grid-cols-3 gap-2">
        {SIGNAL_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={signal === kind}
            onClick={() => setSignal(signal === kind ? null : kind)}
            className={cn(
              'flex flex-col gap-1 rounded-xl border border-white/10 p-3 text-left transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring',
              signal === kind && 'border-white/40 bg-white/10',
            )}
          >
            <span className="text-2xl leading-none font-semibold tabular-nums" style={{ color: SIGNALS[kind].color }}>
              {leads.filter((l) => l.kind === kind).length}
            </span>
            <span className="text-xs text-muted-foreground">{SIGNALS[kind].label}</span>
          </button>
        ))}
      </div>

      {!signal && insights.length > 0 && <SectionTitle>Insights</SectionTitle>}
      {!signal &&
        insights.slice(0, 50).map(({ id, title, body, people: [person, ...others] }) => (
          <button
            key={id}
            type="button"
            disabled={!person}
            className={cn(ROW, 'mb-1 bg-white/5 enabled:hover:bg-white/10')}
            onClick={() => person && void select(person.id, others.map((p) => p.id))}
          >
            <span className="block font-medium">{title}</span>
            <span className="text-muted-foreground">{body}</span>
            {person && <span className="mt-1 block text-xs text-muted-foreground">{[person, ...others].map((p) => p.name).join(' and ')}</span>}
          </button>
        ))}

      <SectionTitle>{signal ? SIGNALS[signal].label : 'Latest from your network'}</SectionTitle>
      {shown.length === 0 && <p className="px-3 text-sm text-muted-foreground">Nothing found yet.</p>}
      {shown.slice(0, 50).map((lead) => (
        <LeadRow key={lead.id} lead={lead} onClick={() => void select(lead.person.id)} />
      ))}
    </>
  )
}

function LeadRow({ lead, onClick }: { lead: FactWithPerson; onClick: () => void }) {
  return (
    <button type="button" className={ROW} onClick={onClick}>
      <span className="flex items-center gap-2 font-medium">
        <Dot kind={lead.kind} />
        {lead.person.name}
        <span className="sr-only">{lead.kind}</span>
      </span>
      <span className="mt-0.5 block pl-4 text-muted-foreground">{lead.value}</span>
    </button>
  )
}

const jobOf = (p: Pick<Person, 'role' | 'company'>) => [p.role, p.company].filter(Boolean).join(', ')

function SearchResults() {
  const { people } = useBrain(inScope)
  const { hits, search, tags, select, setSearch } = useBrain()
  const matches = matchPeople(people, search, tags)
  const byTag = search.trim().startsWith('#')
  const open = (id: string) => {
    void setSearch('')
    void select(id)
  }
  return (
    <>
      <SectionTitle>People</SectionTitle>
      {matches.length === 0 && <p className="px-3 text-sm text-muted-foreground">{byTag ? 'Nobody has this tag.' : 'No matching people.'}</p>}
      {matches.slice(0, 20).map((p) => (
        <button key={p.id} type="button" className={ROW} onClick={() => open(p.id)}>
          <span className="block font-medium">{p.name}</span>
          <span className="text-muted-foreground">{jobOf(p)}</span>
        </button>
      ))}
      {!byTag && <SectionTitle>Messages</SectionTitle>}
      {!byTag && hits.length === 0 && <p className="px-3 text-sm text-muted-foreground">No matching messages.</p>}
      {hits.map((m) => (
        <button key={m.id} type="button" className={ROW} onClick={() => open(m.person.id)}>
          <span className="block font-medium">{m.person.name}</span>
          <span className="line-clamp-3 text-muted-foreground">{m.body}</span>
        </button>
      ))}
    </>
  )
}

function PersonPanel() {
  const person = useBrain((s) => s.selected)
  const select = useBrain((s) => s.select)
  const signals = person?.facts.filter((f) => isSignal(f.kind)) ?? []
  const details = person?.facts.filter((f) => !isSignal(f.kind)) ?? []
  return (
    <>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-2xl leading-tight font-semibold tracking-tight">{person?.name ?? 'Loading'}</h2>
          {person && <p className="text-sm text-muted-foreground">{jobOf(person)}</p>}
        </div>
        <Button variant="ghost" size="icon" aria-label="Back to the whole network" onClick={() => void select(null)}>
          <X />
        </Button>
      </div>
      {person?.email && <p className="text-sm">{person.email}</p>}
      {person?.notes && <p className="text-sm">{person.notes}</p>}
      {person && (
        <div className="mt-1 mb-3">
          <PropsEditor key={person.id} on="PERSON" id={person.id} props={person.props} name={person.name} />
        </div>
      )}

      {signals.map((f) => (
        <p key={f.id} className="flex items-baseline gap-2 rounded-xl bg-white/5 p-3 text-sm">
          <Dot kind={f.kind} />
          <span className="min-w-0 break-words">
            <span className="sr-only">{f.kind}: </span>
            {f.value}
          </span>
        </p>
      ))}
      {details.length > 0 && (
        <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {details.map((f) => (
            <div key={f.id} className="contents">
              <dt className="text-muted-foreground capitalize">{f.kind}</dt>
              <dd className="min-w-0 break-words">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {person && !person.isMe && <SectionTitle>Messages</SectionTitle>}
      {person && !person.isMe && person.messages.length === 0 && (
        <p className="text-sm text-muted-foreground">No messages.</p>
      )}
      {person?.messages.map((m) => <Bubble key={m.id} message={m} />)}
    </>
  )
}

function Bubble({ message }: { message: Message }) {
  return (
    <div className={cn('mb-1 flex max-w-[88%] flex-col gap-1', message.fromMe && 'items-end self-end')}>
      <p
        className={cn(
          'rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap',
          message.fromMe ? 'rounded-br-sm bg-[#1d4a73]' : 'rounded-bl-sm bg-white/10',
        )}
      >
        <span className="sr-only">{message.fromMe ? 'Me: ' : 'Them: '}</span>
        {message.body}
      </p>
      <p className="px-1 text-xs text-muted-foreground">
        {new Date(message.sentAt).toLocaleDateString()} on {message.channel}
      </p>
    </div>
  )
}
