import { LinkedText } from '@/components/linked-text'
import { FilterInput, PAGE_SIZE, Pager, SELECT, usePage } from '@/components/filters'
import { Score } from '@/components/insight'
import { More } from '@/components/more'
import { KindIcon } from '@/components/kind-icon'
import { Answer, CARD, Chip, FIT, HEAD, Note, PageHeader, Scroll } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { OpenInLink } from '@/components/open-in'
import { SourceIcon, SourceLabel } from '@/components/source-icon'
import { When } from '@/components/when'
import { FACT, type FactWithPerson } from '@/lib/api'
import { jobOf, plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { kindName, OTHER_KINDS, SIGNAL_KINDS } from '@/lib/signals'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Data = { facts: FactWithPerson[]; total: number } & Record<string, number>
const FILTER = 'search: $search, scope: $scope, talkedTo: $talkedTo, fresh: $fresh, days: $days'
const QUERY = `query ($kinds: [String!], $search: String, $scope: String, $talkedTo: Boolean, $fresh: Boolean, $days: Int, $newest: Boolean, $offset: Int, $limit: Int) {
  facts(kinds: $kinds, ${FILTER}, newestFirst: $newest, offset: $offset, limit: $limit) { ${FACT} }
  total: factCount(kinds: $kinds, ${FILTER})
  ${SIGNAL_KINDS.map((k) => `${k}: factCount(kinds: ["${k}"], ${FILTER})`).join('\n')}
}`
const AGES: Record<string, string> = { '': 'Any age', current: 'Probably still true', 30: 'Last 30 days', 90: 'Last 90 days', 365: 'Last year' }
const KINDS = [...SIGNAL_KINDS, ...OTHER_KINDS]

export function Signals() {
  const scope = useBrain((s) => s.scope)
  const { params } = useRoute()
  const page = usePage()
  const asked = params.get('kind') ?? ''
  const kind = KINDS.includes(asked) ? asked : null
  const everyone = params.has('all')
  const askedAge = params.get('age') ?? ''
  const age = Object.hasOwn(AGES, askedAge) ? askedAge : ''
  const newest = params.get('sort') === 'newest'
  // A filter that is on is never hidden.
  const filtered = Boolean(age || newest || everyone || OTHER_KINDS.includes(kind ?? ''))
  const query = useQuery<Data>(QUERY, {
    kinds: kind ? [kind] : SIGNAL_KINDS,
    search: params.get('q'),
    scope,
    talkedTo: everyone ? null : true,
    fresh: age === 'current' ? true : null,
    days: Number(age) || null,
    newest,
    offset: (page - 1) * PAGE_SIZE,
    limit: PAGE_SIZE,
  })
  const show = (kind: string | null) => setParams({ kind, page: null })

  return (
    <>
      <PageHeader title="Needs and offers">What people said they need, can offer or are planning. Click one to see who said it.</PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Kind" className="flex flex-wrap gap-2">
          <Chip on={!kind} onClick={() => show(null)}>
            All three
          </Chip>
          {SIGNAL_KINDS.map((k) => (
            <Chip key={k} on={kind === k} onClick={() => show(k)}>
              <KindIcon kind={k} />
              {kindName(k)}
              {query.data && <span className="font-normal tabular-nums">{query.data[k].toLocaleString('en')}</span>}
            </Chip>
          ))}
        </div>
        <FilterInput label="Search facts" />
      </div>
      <More title="More filters" open={filtered}>
        <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Other kinds" className={cn(SELECT, OTHER_KINDS.includes(kind ?? '') && 'border-foreground/60')} value={OTHER_KINDS.includes(kind ?? '') ? kind! : ''} onChange={(e) => show(e.target.value || null)}>
          <option value="">Something else they said</option>
          {OTHER_KINDS.map((k) => (
            <option key={k} value={k}>
              {kindName(k)}
            </option>
          ))}
        </select>
        <select aria-label="Age" className={cn(SELECT, age && 'border-foreground/60')} value={age} onChange={(e) => setParams({ age: e.target.value || null, page: null })}>
          {Object.entries(AGES).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Order" className={cn(SELECT, newest && 'border-foreground/60')} value={newest ? 'newest' : ''} onChange={(e) => setParams({ sort: e.target.value || null, page: null })}>
          <option value="">Most promising first</option>
          <option value="newest">Newest first</option>
        </select>
        <label className="flex h-8 items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={everyone} onChange={() => setParams({ all: everyone ? null : 1, page: null })} className="size-4 accent-foreground" />
          Include people I never wrote to
        </label>
        </div>
      </More>
      <div className={cn(CARD, FIT, 'overflow-hidden fit:min-h-40')}>
        <Answer query={query} className={FIT}>
          {({ facts, total }) => (
            <>
              <Scroll about={JSON.stringify([kind, params.get('q'), scope, everyone, age, newest, page])}>
                {total === 0 ? (
                  <div className="flex flex-col items-start gap-1 p-8">
                    <Note>Nothing found{everyone ? '' : ' from people you have written to'}.</Note>
                    {!everyone && <Note>Tick "Include people I never wrote to" to see the rest. It is mostly sales pitches.</Note>}
                  </div>
                ) : (
                  <table className="w-full table-fixed text-left text-sm">
                    <caption className="px-4 pt-3 text-left text-xs text-muted-foreground md:px-5">
                      {plural(total, 'result')}, {newest ? 'newest first' : 'most promising first: what was said lately, by people you write with a lot'}.
                    </caption>
                    <thead className={HEAD}>
                      <tr>
                        <th scope="col" className="w-16 py-2.5 pr-2 pl-4 font-medium md:w-20 md:pl-5"><span className="sr-only">How promising</span></th>
                        <th scope="col" className="w-[4.5rem] px-2 py-2.5 font-medium md:w-32">Kind</th>
                        <th scope="col" className="px-2 py-2.5 font-medium">What</th>
                        <th scope="col" className="w-28 px-2 py-2.5 font-medium max-md:pr-4 md:w-60">Who</th>
                        <th scope="col" className="hidden w-44 px-2 py-2.5 font-medium md:table-cell">When</th>
                        <th scope="col" className="hidden w-44 px-2 py-2.5 font-medium lg:table-cell">Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {facts.map((f) => (
                        <tr key={f.id} className="relative border-t border-border align-top transition-colors first:border-t-0 focus-within:bg-star/[0.04] hover:bg-star/[0.04]">
                          <td className="py-2.5 pr-2 pl-4 md:pl-5"><Score value={f.weight} label="How promising" /></td>
                          <td className="px-2 py-2.5">
                            <span className="flex items-center gap-2 text-muted-foreground capitalize">
                              <KindIcon kind={f.kind} />
                              <span className="truncate">{f.kind}</span>
                            </span>
                          </td>
                          <td className="px-2 py-2.5 break-words">
                            <span className={cn(f.stale && 'text-muted-foreground')}><LinkedText>{f.value}</LinkedText></span>
                            <span className="block text-xs text-muted-foreground md:hidden"><When at={f.saidAt} stale={f.stale} /></span>
                          </td>
                          <td className="px-2 py-2.5 max-md:pr-4">
                            <PersonLink id={f.person.id} className="after:absolute after:inset-0">
                              <span className="block truncate font-medium">{f.person.name}</span>
                            </PersonLink>
                            <span className="block truncate text-xs text-muted-foreground"><SourceIcon source={f.person.source} alone className="mr-1.5 lg:hidden" />{jobOf(f.person)}</span>
                          </td>
                          <td className="hidden px-2 py-2.5 text-xs text-muted-foreground md:table-cell"><When at={f.saidAt} stale={f.stale} stacked /></td>
                          <td className="hidden truncate px-2 py-2.5 text-muted-foreground lg:table-cell"><OpenInLink to={f.person.openIn} name={f.person.name}><SourceLabel source={f.person.source} /></OpenInLink></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Scroll>
              <Pager page={page} total={total} />
            </>
          )}
        </Answer>
      </div>
    </>
  )
}
