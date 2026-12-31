import { lazy, Suspense, useEffect, useMemo } from 'react'
import { Boundary } from '@/components/boundary'
import { ActivityChart, KindBars } from '@/components/charts'
import { Answer, Dot, LINK, Note, Panel } from '@/components/panel'
import { SourceLabel } from '@/components/source-icon'
import type { FactWithPerson, NameCount, PersonRef, Stats } from '@/lib/api'
import { short } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo, useRoute } from '@/lib/router'
import { SIGNAL_KINDS, SIGNALS } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { useAppearance } from '@/lib/appearance'
import { useBrain } from '@/store'

const Galaxy = lazy(() => import('@/components/galaxy'))

/** Only what is shown, because there are hundreds of them. */
export type Lead = Pick<FactWithPerson, 'id' | 'kind' | 'value' | 'saidAt'> & { person: PersonRef }
type Data = { stats: Stats; leads: Lead[]; matches: { people: { id: string }[] }[]; importedNotes: { sources: NameCount[] } }
const QUERY = `query ($scope: String) {
  stats(scope: $scope) { people talkedTo messages facts insights activity { month sent received } factKinds { name count } }
  leads: facts(scope: $scope, kinds: ["need", "offer", "plan"], talkedTo: true, limit: 500) { id kind value saidAt person { id name: displayName } }
  matches: insights(scope: $scope, status: "open", limit: 500) { people { id } }
  importedNotes(limit: 0) { sources { name count } }
}`

/** Instead of the 3D view if it can't start. The rest of the page stays usable. */
const NoScene = () => <p className="absolute right-5 bottom-5 text-sm text-muted-foreground">The 3D view needs WebGL, which this browser has turned off.</p>

const NO_NOTES: NameCount[] = []
const NO_LEADS: Lead[] = []

/** Everyone you know, by how long ago you talked. */
export function MapPage() {
  const scope = useBrain((s) => s.scope)
  const loadGraph = useBrain((s) => s.loadGraph)
  const graphLoaded = useBrain((s) => s.graphLoaded)
  // A scene is made moving or still, so changing that makes a new one.
  const motion = useAppearance((s) => s.motion)
  const query = useQuery<Data>(QUERY, { scope })
  const { data } = query
  // The camera flies up close to them, right behind the number.
  const selected = useRoute().params.has('person')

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
      <section className="relative flex shrink-0 flex-col overflow-hidden rounded-xl bg-sky">
        {/* Beside the galaxy where there is room, above it on a phone. */}
        <div className={cn('pointer-events-none z-10 px-5 pt-4 transition-opacity md:absolute md:p-5', selected && 'md:opacity-0')}>
          <h1 className="sr-only">Map</h1>
          {data && (
            <p className="flex items-baseline gap-2.5 text-sm text-muted-foreground">
              <span className="text-3xl font-medium tracking-tight text-foreground tabular-nums">{data.stats.people.toLocaleString('en')}</span>
              <span>people{scope ? <> from <SourceLabel source={scope} /></> : ' around you'}</span>
            </p>
          )}
        </div>
        <div className="relative min-h-[380px] flex-1 md:min-h-[max(540px,68dvh)]">
          {graphLoaded && (
            <Boundary fallback={NoScene}>
              <Suspense>
                <Galaxy key={motion} leads={data?.leads ?? NO_LEADS} intros={intros} notes={data?.importedNotes.sources ?? NO_NOTES} />
              </Suspense>
            </Boundary>
          )}
          <ul aria-label="What the map shows" className="pointer-events-none absolute bottom-4 left-5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {SIGNAL_KINDS.map((kind) => (
              <li key={kind} className="flex items-center gap-2"><Dot kind={kind} />{SIGNALS[kind].label}</li>
            ))}
            {intros.length > 0 && <li className="flex items-center gap-2"><span aria-hidden className="h-px w-4 bg-foreground" />Suggested introductions</li>}
          </ul>
        </div>
      </section>
      {data && (
        <dl className="grid grid-cols-2 gap-y-4 py-4 md:grid-cols-4">
          <Tile label="You've written to" value={data.stats.talkedTo} />
          <Tile label="Messages" value={data.stats.messages} />
          <Tile label="Facts learned" value={data.stats.facts} />
          <Tile label="Insights found" value={data.stats.insights} />
        </dl>
      )}
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Messages over time" className="xl:col-span-2">
          <Answer query={query}>
            {({ stats }) => (stats.activity.length ? <ActivityChart months={stats.activity} /> : <Note>No messages yet{scope ? ' from this source' : ''}.</Note>)}
          </Answer>
        </Panel>
        <Panel title="What the brain knows" action={<a href={hrefTo('signals')} className={cn(LINK, 'text-xs hover:text-foreground')}>All facts</a>}>
          <Answer query={query}>
            {({ stats }) => (stats.factKinds.length ? <KindBars kinds={stats.factKinds.slice(0, 8)} /> : <Note>Facts show up here once messages have been read.</Note>)}
          </Answer>
        </Panel>
      </div>
    </>
  )
}

const Tile = ({ label, value }: { label: string; value: number }) => (
  <div className="px-5">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="text-xl font-medium tabular-nums">{short(value)}</dd>
  </div>
)
