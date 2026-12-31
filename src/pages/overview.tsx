import { lazy, Suspense, useEffect, useMemo, type ReactNode } from 'react'
import { Boundary } from '@/components/boundary'
import { ActivityChart, KindBars } from '@/components/charts'
import { People, Score } from '@/components/insight'
import { KindIcon } from '@/components/kind-icon'
import { EVENT, EventList } from '@/components/events'
import { Answer, CARD, Command, Dot, LINK, Meter, Note, Panel, ROW } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { SourceLabel } from '@/components/source-icon'
import { When } from '@/components/when'
import { FACT, INSIGHT, type BrainEvent, type FactWithPerson, type NameCount, type PersonRef, type Insight, type Stats } from '@/lib/api'
import { plural, short } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo, useRoute } from '@/lib/router'
import { SIGNAL_KINDS, SIGNALS } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { useAppearance } from '@/lib/appearance'
import { useBrain } from '@/store'

const Galaxy = lazy(() => import('@/components/galaxy'))

/** Only what is shown, because there are hundreds of them. */
export type Lead = Pick<FactWithPerson, 'id' | 'kind' | 'value' | 'saidAt'> & { person: PersonRef }
type Data = { stats: Stats; insights: Insight[]; leads: Lead[]; matches: { people: { id: string }[] }[]; events: BrainEvent[]; importedNotes: { sources: NameCount[] } }
const QUERY = `query ($scope: String) {
  stats(scope: $scope) { people talkedTo messages facts insights activity { month sent received } factKinds { name count } }
  insights(scope: $scope, status: "open", limit: 5) { ${INSIGHT} }
  leads: facts(scope: $scope, kinds: ["need", "offer", "plan"], talkedTo: true, limit: 500) { id kind value saidAt person { id name: displayName } }
  matches: insights(scope: $scope, status: "open", limit: 500) { people { id } }
  importedNotes(limit: 0) { sources { name count } }
  events(scope: $scope, upcoming: true, limit: 5) { ${EVENT} }
}`

/** Instead of the 3D view if it can't start. The rest of the page stays usable. */
const NoScene = () => <p className="absolute right-5 bottom-5 text-sm text-muted-foreground">The 3D view needs WebGL, which this browser has turned off.</p>

const NO_NOTES: NameCount[] = []
const NO_LEADS: Lead[] = []

const More = ({ to, params, children }: { to: string; params?: Record<string, string>; children: string }) => (
  <a href={hrefTo(to, params)} className={cn(LINK, 'text-xs hover:text-foreground')}>
    {children}
  </a>
)

export function Overview() {
  const scope = useBrain((s) => s.scope)
  const loadGraph = useBrain((s) => s.loadGraph)
  const graphLoaded = useBrain((s) => s.graphLoaded)
  // A scene is made moving or still, so changing that makes a new one.
  const motion = useAppearance((s) => s.motion)
  const query = useQuery<Data>(QUERY, { scope })
  const { data } = query
  // The camera flies up close to them, right behind the number.
  const selected = useRoute().params.has('person')
  const empty = data?.stats.people === 0 && !scope

  const intros = useMemo(() => (data?.matches ?? []).flatMap(({ people: [a, b, ...more] }) => (b && !more.length ? [{ a: a.id, b: b.id }] : [])), [data])

  useEffect(() => void loadGraph(), [loadGraph])
  // Something was imported since. Once per answer, so that it can't go on asking.
  useEffect(() => {
    if (!data || !graphLoaded) return
    const people = useBrain.getState().people.filter((p) => !p.isMe && (!scope || p.source === scope))
    if (people.length !== data.stats.people) void loadGraph(true)
  }, [data])

  return (
    <>
      <div className="grid gap-2 xl:grid-cols-3">
        <section className={cn(CARD, 'relative flex flex-col overflow-hidden bg-background xl:col-span-2')}>
          {/* Beside the galaxy where there is room, above it on a phone. */}
          <div className={cn('pointer-events-none z-10 px-5 pt-4 transition-opacity md:absolute md:p-5', selected && 'md:opacity-0')}>
            <h1 className="sr-only">Overview</h1>
            {data && !empty && (
              <p className="flex items-baseline gap-2.5 text-sm text-muted-foreground">
                <span className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">{data.stats.people.toLocaleString('en')}</span>
                <span>people{scope ? <> from <SourceLabel source={scope} /></> : ' in your network'}</span>
              </p>
            )}
          </div>
          <div className={cn('relative flex-1 md:min-h-[540px]', empty ? 'min-h-[480px]' : 'min-h-[380px]')}>
            {graphLoaded && (
              <Boundary fallback={NoScene}>
                <Suspense>
                  <Galaxy key={motion} leads={data?.leads ?? NO_LEADS} intros={intros} notes={data?.importedNotes.sources ?? NO_NOTES} />
                </Suspense>
              </Boundary>
            )}
            {empty && <Welcome />}
            {!empty && (
              <ul aria-label="What the galaxy shows" className="pointer-events-none absolute bottom-4 left-5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground md:left-5">
                {SIGNAL_KINDS.map((kind) => (
                  <li key={kind} className="flex items-center gap-2">
                    <Dot kind={kind} />
                    {SIGNALS[kind].label}
                  </li>
                ))}
                {intros.length > 0 && (
                  <li className="flex items-center gap-2">
                    <span aria-hidden className="h-px w-4 bg-foreground" />
                    Suggested introductions
                  </li>
                )}
              </ul>
            )}
          </div>
          {data && !empty && (
            <dl className="grid grid-cols-2 border-t border-white/[0.07] md:grid-cols-4">
              <Tile label="You've written to" value={data.stats.talkedTo}>
                <Meter value={data.stats.talkedTo / Math.max(data.stats.people, 1)} label="Share of people you have written to" className="mt-2 max-w-28" />
              </Tile>
              <Tile label="Messages" value={data.stats.messages} />
              <Tile label="Facts learned" value={data.stats.facts} />
              <Tile label="Insights found" value={data.stats.insights} />
            </dl>
          )}
        </section>

        <Panel title="Worth your time" action={<More to="insights">All insights</More>}>
          <Answer query={query}>
            {({ insights }) =>
              insights.length === 0 ? (
                <Note>No open insights. The agents add them as they read your messages.</Note>
              ) : (
                <ul className="flex flex-col">
                  {insights.map((i) => (
                    <li key={i.id} className="flex gap-3 border-t border-white/[0.07] py-3 text-sm first:border-t-0 first:pt-0">
                      <Score value={i.score} />
                      <div className="min-w-0">
                        <p className="font-medium text-pretty break-words">{i.title}</p>
                        <p className="mt-0.5 line-clamp-2 text-pretty break-words text-muted-foreground">{i.body}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          <People people={i.people} />
                          {i.evidenceAt && <span className="block"><When at={i.evidenceAt} /></span>}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          </Answer>
        </Panel>
      </div>

      <div className="grid gap-2 xl:grid-cols-3">
        <Panel title="Messages over time" className="xl:col-span-2">
          <Answer query={query}>
            {({ stats }) => (stats.activity.length ? <ActivityChart months={stats.activity} /> : <Note>No messages yet{scope ? ' from this source' : ''}.</Note>)}
          </Answer>
        </Panel>
        <Panel title="What the brain knows" action={<More to="signals">All facts</More>}>
          <Answer query={query}>
            {({ stats }) => (stats.factKinds.length ? <KindBars kinds={stats.factKinds.slice(0, 8)} /> : <Note>Facts show up here once messages have been read.</Note>)}
          </Answer>
        </Panel>
      </div>

      <div className="grid gap-2 xl:grid-cols-3">
        <Panel title="Top signals from people you talk to" className="xl:col-span-2">
          <Answer query={query}>
            {({ leads }) => (
              <div className="grid gap-5 md:grid-cols-3 md:gap-4">
                {SIGNAL_KINDS.map((kind) => (
                  <Leads key={kind} kind={kind} leads={leads.filter((l) => l.kind === kind).slice(0, 5)} />
                ))}
              </div>
            )}
          </Answer>
        </Panel>
        {data?.events.length ? (
          <div className="flex flex-col gap-2">
            <Panel title="Coming up"><EventList events={data.events} people /></Panel>
            <WorldPanel />
          </div>
        ) : (
          <WorldPanel />
        )}
      </div>
    </>
  )
}

const Tile = ({ label, value, children }: { label: string; value: number; children?: ReactNode }) => (
  <div className="border-white/[0.07] px-5 py-3.5 odd:border-r md:border-r md:px-5 md:last:border-r-0 max-md:nth-[n+3]:border-t">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-0.5 text-lg font-semibold tabular-nums">
      {short(value)}
      {children}
    </dd>
  </div>
)

function Leads({ kind, leads }: { kind: (typeof SIGNAL_KINDS)[number]; leads: Lead[] }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <KindIcon kind={kind} />
        {SIGNALS[kind].label}
        <a href={hrefTo('signals', { kind })} className={cn(LINK, 'ml-auto font-normal hover:text-foreground')}>
          All<span className="sr-only"> {SIGNALS[kind].label.toLowerCase()}</span>
        </a>
      </h3>
      {leads.length === 0 && <p className="py-2 text-sm text-muted-foreground">None yet.</p>}
      <ul className="-mx-2">
        {leads.map((l) => (
          <li key={l.id}>
            <PersonLink id={l.person.id} className={cn(ROW, 'block px-2 py-2 text-sm')}>
              <span className="line-clamp-2 break-words">{l.value}</span>
              <span className="block text-xs text-muted-foreground">{l.person.name}, <When at={l.saidAt} /></span>
            </PersonLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

function WorldPanel() {
  const notes = useBrain((s) => s.notes)
  const updateNote = useBrain((s) => s.updateNote)
  const open = notes.filter((n) => !n.done && (n.kind === 'task' || n.kind === 'goal'))
  const groups = [
    { name: 'Goals', notes: open.filter((n) => n.kind === 'goal') },
    { name: 'Tasks', notes: open.filter((n) => n.kind === 'task') },
  ].filter((g) => g.notes.length)
  return (
    <Panel title="My world" action={<More to="world">Edit</More>}>
      {groups.length === 0 && <Note>Write down your goals and tasks in My world. The agents use them to judge what matters.</Note>}
      {groups.map((g) => (
        <section key={g.name}>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">{g.name}</h3>
          <ul>
            {g.notes.slice(0, 5).map((n) => (
              <li key={n.id}>
                <label className="flex items-start gap-3 py-1.5 text-sm">
                  <input type="checkbox" checked={false} onChange={() => void updateNote(n.id, { done: true })} className="mt-0.5 size-4 shrink-0 accent-white" />
                  <span className="min-w-0 break-words">{n.title}</span>
                </label>
              </li>
            ))}
          </ul>
          {g.notes.length > 5 && <p className="text-xs text-muted-foreground">and {plural(g.notes.length - 5, 'more', 'more')}</p>}
        </section>
      ))}
    </Panel>
  )
}

const Welcome = () => (
  <div className="absolute inset-x-4 bottom-4 flex max-w-sm flex-col gap-2 border border-white/10 bg-popover/80 p-5 backdrop-blur-xl md:bottom-7 md:left-5">
    <p className="text-lg font-semibold">Nothing in here yet</p>
    <Note>Import a LinkedIn or Telegram export and the people in it appear here as stars, closer to you the sooner you talked.</Note>
    <Command>pnpm ingest path/to/export</Command>
    <Note>Or look around a made-up network first.</Note>
    <Command>pnpm demo</Command>
  </div>
)
