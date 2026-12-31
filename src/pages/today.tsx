import { useEffect, useMemo } from 'react'
import { EVENT, EventList } from '@/components/events'
import { InsightCard } from '@/components/insight-card'
import { KindIcon } from '@/components/kind-icon'
import { MovedNotice, useMoved } from '@/components/moved'
import { Orbit } from '@/components/orbit'
import { Answer, LINK, Note, Panel, ROW } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { Setup, type SetupState } from '@/components/setup'
import { When } from '@/components/when'
import { INSIGHT, type BrainEvent, type FactWithPerson, type Insight, type PersonRef } from '@/lib/api'
import { monthOf, plural } from '@/lib/format'
import { drifting, ringOf } from '@/lib/orbit'
import { useQuery } from '@/lib/query'
import { hrefTo } from '@/lib/router'
import { SIGNAL_KINDS, SIGNALS, type SignalKind } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Lead = Pick<FactWithPerson, 'id' | 'kind' | 'value' | 'saidAt'> & { person: PersonRef }
type Data = { stats: { people: number }; insights: Insight[]; insightTotals: { id: string }[]; needs: Lead[]; offers: Lead[]; plans: Lead[]; events: BrainEvent[] }
const FIRST = 5
const LEAD = 'id kind value saidAt person { id name: displayName }'
const QUERY = `query ($scope: String) {
  stats(scope: $scope) { people }
  insights(scope: $scope, status: "open", limit: ${FIRST}) { ${INSIGHT} }
  insightTotals: insights(scope: $scope, status: "open", limit: 100) { id }
  needs: facts(scope: $scope, kinds: ["need"], talkedTo: true, limit: 4) { ${LEAD} }
  offers: facts(scope: $scope, kinds: ["offer"], talkedTo: true, limit: 4) { ${LEAD} }
  plans: facts(scope: $scope, kinds: ["plan"], talkedTo: true, limit: 4) { ${LEAD} }
  events(scope: $scope, upcoming: true, limit: 5) { ${EVENT} }
}`
const SETUP = '{ settings { ready } aiSources { source on people notes messages } }'

const More = ({ to, params, children }: { to: string; params?: Record<string, string>; children: string }) => (
  <a href={hrefTo(to, params)} className={cn(LINK, 'text-sm text-muted-foreground hover:text-foreground')}>{children}</a>
)

/** What to do now. The reasons for what is here, and what isn't, are in docs/design.md. */
export function Today() {
  const scope = useBrain((s) => s.scope)
  const loadGraph = useBrain((s) => s.loadGraph)
  const query = useQuery<Data>(QUERY, { scope })
  const setup = useQuery<SetupState>(SETUP, {})
  const moves = useMoved()
  const { data } = query
  useEffect(() => void loadGraph(), [loadGraph])

  // Until there is somebody here, the next step is all there is to do.
  if (data && !scope && data.stats.people === 0)
    return (
      <div className="mx-auto w-full max-w-3xl">
        <Setup state={setup.data} empty />
      </div>
    )
  const waiting = data?.insightTotals.length ?? 0
  return (
    <div className="grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-10">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-3xl font-medium tracking-tight text-balance">
            {!data ? 'Today' : waiting === 0 ? 'Nothing is waiting for you' : `${waiting >= 100 ? 'More than 100 things' : plural(waiting, 'thing')} worth your time`}
          </h1>
          {waiting > FIRST && <More to="insights">See all</More>}
        </header>
        {setup.data && <Setup state={setup.data} />}
        <Answer query={query}>
          {({ insights }) =>
            insights.length === 0 ? (
              <Note>Introductions, promises and messages you left open show up here once your AI has read your conversations. Progress, under Your data, shows how far it is.</Note>
            ) : (
              <ul aria-label="Worth your time" className="flex flex-col">
                {insights.map((i) => <InsightCard key={i.id} insight={i} onMove={(insight, to) => void moves.move(insight, to)} />)}
              </ul>
            )
          }
        </Answer>
        <section>
          <header className="mb-4 flex items-baseline justify-between gap-3">
            <h2 className="text-xl font-medium tracking-tight">What people told you</h2>
            <More to="signals">See all</More>
          </header>
          <Answer query={query}>
            {(data) => (
              <div className="grid gap-6 md:grid-cols-3">
                {SIGNAL_KINDS.map((kind) => <Leads key={kind} kind={kind} leads={data[`${kind}s`]} />)}
              </div>
            )}
          </Answer>
        </section>
      </div>
      <aside aria-label="Your day" className="flex min-w-0 flex-col gap-4">
        {data && data.events.length > 0 && <Panel title="Coming up"><EventList events={data.events} people /></Panel>}
        <Drifting />
        <Goals />
      </aside>
      <MovedNotice {...moves} />
    </div>
  )
}

function Leads({ kind, leads }: { kind: SignalKind; leads: Lead[] }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-medium">
        <KindIcon kind={kind} /> {SIGNALS[kind].label}
      </h3>
      {leads.length === 0 && <p className="py-2 text-sm text-muted-foreground">None yet.</p>}
      <ul className="-mx-2">
        {leads.map((l) => (
          <li key={l.id}>
            <PersonLink id={l.person.id} className={cn(ROW, 'block rounded-md px-2 py-2 text-sm')}>
              <span className="line-clamp-2 break-words">{l.value}</span>
              <span className="block text-xs text-muted-foreground">{l.person.name}, <When at={l.saidAt} /></span>
            </PersonLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Drifting() {
  const people = useBrain((s) => s.people)
  const scope = useBrain((s) => s.scope)
  const quiet = useMemo(() => drifting(scope ? people.filter((p) => p.source === scope) : people), [people, scope])
  if (quiet.length === 0) return null
  return (
    <Panel title="Drifting away">
      <Note>You used to write a lot, and then it went quiet.</Note>
      <ul className="-mx-2">
        {quiet.map((p) => (
          <li key={p.id}>
            <PersonLink id={p.id} className={cn(ROW, 'flex items-center gap-3 rounded-md px-2 py-1.5')}>
              <Orbit id={p.id} ring={ringOf(p)} />
              <span className="min-w-0 text-sm">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="block text-xs text-muted-foreground">Quiet since {monthOf(p.lastContactAt!)}, after {plural(p.messageCount, 'message')}</span>
              </span>
            </PersonLink>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

const SHOWN = 6
function Goals() {
  const notes = useBrain((s) => s.notes)
  const updateNote = useBrain((s) => s.updateNote)
  const open = notes.filter((n) => !n.done && (n.kind === 'goal' || n.kind === 'task')).sort((a, b) => a.kind.localeCompare(b.kind))
  return (
    <Panel title="Your goals and tasks" action={<More to="world">{open.length ? 'Edit' : 'Write one down'}</More>}>
      {open.length === 0 && <Note>What are you working on? With a goal such as “Raise a seed round”, Superbrain knows which introductions matter.</Note>}
      <ul>
        {open.slice(0, SHOWN).map((n) => (
          <li key={n.id}>
            <label className="flex items-start gap-3 py-1.5 text-sm">
              <input type="checkbox" checked={false} onChange={() => void updateNote(n.id, { done: true })} className="mt-0.5 size-4 shrink-0 accent-star" />
              <span className="min-w-0 break-words">{n.title}{n.kind === 'goal' && <span className="text-muted-foreground"> (goal)</span>}</span>
            </label>
          </li>
        ))}
      </ul>
      {open.length > SHOWN && <Note>{`And ${open.length - SHOWN} more.`}</Note>}
    </Panel>
  )
}
