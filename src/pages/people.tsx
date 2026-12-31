import { useEffect } from 'react'
import { ArrowDown, Lock } from 'lucide-react'
import { FilterInput, PAGE_SIZE, Pager, SELECT, usePage } from '@/components/filters'
import { Answer, CARD, Chip, FIT, HEAD, Note, PageHeader, Scroll } from '@/components/panel'
import { OpenInLink } from '@/components/open-in'
import { Orbit } from '@/components/orbit'
import { PersonLink } from '@/components/person'
import { moveTick, PrivacyResult, SelectionBar, useSelection } from '@/components/privacy-review'
import { SourceIcon, SourceLabel, sourceName } from '@/components/source-icon'
import type { Account, Contact, NameCount, OpenIn, Person } from '@/lib/api'
import { toFilter } from '@/lib/filter'
import { ago, isoOf, jobOf, plural, toDate } from '@/lib/format'
import { ringOf } from '@/lib/orbit'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Row = Person & Contact & { openIn: OpenIn | null; tags: string[]; aiPrivate: boolean; aiReads: boolean }
type Data = { peoplePage: { total: number; people: Row[] }; kept: { total: number }; tags: NameCount[]; accounts: Pick<Account, 'id' | 'label'>[] }
const QUERY = `query ($search: String, $tag: String, $scope: String, $account: ID, $talkedTo: Boolean, $aiPrivate: Boolean, $sort: PeopleSort, $offset: Int, $limit: Int) {
  peoplePage(search: $search, tag: $tag, scope: $scope, account: $account, talkedTo: $talkedTo, aiPrivate: $aiPrivate, sort: $sort, offset: $offset, limit: $limit) {
    total
    people { id name: displayName company role source openIn { app label url } isMe tags messageCount talkedTo meetingCount callCount lastContactAt aiPrivate aiReads }
  }
  kept: peoplePage(scope: $scope, aiPrivate: true, limit: 1) { total }
  tags(scope: $scope) { name count }
  accounts(source: $scope) { id label }
}`
const SORTS = ['RECENT', 'MESSAGES', 'NAME']

export function People() {
  const scope = useBrain((s) => s.scope)
  const scopes = useBrain((s) => s.scopes)
  const setScope = useBrain((s) => s.setScope)
  const selection = useSelection()
  const { params } = useRoute()
  const page = usePage()
  const tag = params.get('tag') ?? ''
  const talkedTo = params.has('talked')
  const onlyPrivate = params.get('ai') === 'private'
  // An account is one of a source, so without a source there is none.
  const account = scope ? params.get('account') : null
  const asked = params.get('sort') ?? ''
  const sort = SORTS.includes(asked) ? asked : 'RECENT'
  const query = useQuery<Data>(QUERY, {
    ...(tag && { tag }),
    ...toFilter(params.get('q') ?? ''),
    scope,
    account,
    talkedTo: talkedTo || null,
    aiPrivate: onlyPrivate || null,
    sort,
    offset: (page - 1) * PAGE_SIZE,
    limit: PAGE_SIZE,
  })
  const tags = query.data?.tags ?? []
  const kept = query.data?.kept.total ?? 0
  // What is ticked should be something you can find again.
  const filters = JSON.stringify([scope, account, tag, params.get('q'), talkedTo, onlyPrivate])
  const { clear, forgetLast } = selection
  useEffect(clear, [filters])
  useEffect(forgetLast, [filters, page, sort])

  const heading = (key: string, name: string, className?: string) => (
    <th scope="col" aria-sort={sort === key ? (key === 'NAME' ? 'ascending' : 'descending') : undefined} className={cn('px-2 py-2.5 font-medium', className)}>
      <button
        type="button"
        onClick={() => setParams({ sort: key === 'RECENT' ? null : key, page: null })}
        className={cn('inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring', sort === key && 'text-foreground')}
      >
        {name}
        {sort === key && <ArrowDown className={cn('size-3', key === 'NAME' && 'rotate-180')} />}
      </button>
    </th>
  )

  return (
    <>
      <PageHeader title="Everyone">Everyone your sources know about. Open someone to see what the brain knows and to add tags, or tick people to keep them away from AI.</PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <FilterInput label="Name, company, role or #tag" />
        <select aria-label="Source" className={SELECT} value={scope ?? ''} onChange={(e) => setScope(e.target.value || null)}>
          <option value="">Any source</option>
          {scopes.map((s) => (
            <option key={s.name} value={s.name}>{sourceName(s.name)}</option>
          ))}
        </select>
        {scope && ((query.data?.accounts.length ?? 0) > 1 || account) && (
          <select aria-label="Account" className={SELECT} value={account ?? ''} onChange={(e) => setParams({ account: e.target.value, page: null })}>
            <option value="">Any account</option>
            {query.data?.accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        )}
        <select aria-label="Tag" className={SELECT} value={tag} onChange={(e) => setParams({ tag: e.target.value, page: null })}>
          <option value="">Any tag</option>
          {tag && !tags.some((t) => t.name === tag) && <option value={tag}>#{tag}</option>}
          {tags.map((t) => (
            <option key={t.name} value={t.name}>
              #{t.name} ({t.count})
            </option>
          ))}
        </select>
        <Chip on={talkedTo} onClick={() => setParams({ talked: talkedTo ? null : 1, page: null })}>
          People I've written to
        </Chip>
        {(kept > 0 || onlyPrivate) && (
          <Chip on={onlyPrivate} onClick={() => setParams({ ai: onlyPrivate ? null : 'private', page: null })}>
            <Lock aria-hidden className="size-3" /> Kept away from AI ({kept.toLocaleString('en')})
          </Chip>
        )}
        {query.data && (
          <p role="status" className="ml-auto text-sm text-muted-foreground tabular-nums">
            {plural(query.data.peoplePage.total, 'person', 'people')}
          </p>
        )}
      </div>
      <PrivacyResult selection={selection} />
      {/* Not overflow-hidden, or the bar at the bottom could not stick. */}
      <div className={cn(CARD, FIT, 'fit:min-h-40')}>
        <Answer query={query} className={FIT}>
          {({ peoplePage: { total, people } }) => (
            <>
              <Scroll about={JSON.stringify([filters, page, sort])}>
                {total === 0 ? (
                  <div className="p-8">
                    <Note>{params.get('q') || tag || talkedTo || scope || onlyPrivate ? 'Nobody matches these filters.' : 'Nobody here yet. Import a source and its people are listed here.'}</Note>
                  </div>
                ) : (
                  <table className="w-full table-fixed text-left text-sm">
                    <thead className={HEAD}>
                      <tr>
                        <th scope="col" className="w-9 pl-4 md:w-10 md:pl-5">
                          <input
                            type="checkbox"
                            aria-label="Select everyone on this page"
                            className="block size-4 accent-foreground"
                            checked={people.filter((p) => !p.isMe).every((p) => selection.picked.has(p.id))}
                            onChange={(e) => selection.set(people.filter((p) => !p.isMe), e.target.checked)}
                          />
                        </th>
                        {heading('NAME', 'Name', 'md:w-[34%]')}
                        <th scope="col" className="hidden px-2 py-2.5 font-medium lg:table-cell">Tags</th>
                        {heading('MESSAGES', 'Messages', 'w-24 text-right max-sm:hidden')}
                        {heading('RECENT', 'Last contact', 'w-28 pr-4 md:w-44 md:pl-6')}
                        <th scope="col" className="hidden w-44 px-2 py-2.5 font-medium md:table-cell">Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {people.map((p, index) => (
                        // The link covers its whole row.
                        <tr key={p.id} className="relative border-t border-border transition-colors first:border-t-0 focus-within:bg-star/[0.04] hover:bg-star/[0.04]">
                          <td className="relative z-10 pl-4 md:pl-5">
                            {!p.isMe && (
                              // The label makes the whole cell a target.
                              <label className="-my-1 -ml-4 flex h-11 items-center pl-4 md:-ml-5 md:pl-5">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${p.name}`}
                                  className="size-4 accent-foreground"
                                  checked={selection.picked.has(p.id)}
                                  onChange={(e) => selection.toggle(people, index, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)}
                                  onKeyDown={(e) => moveTick(e, (to) => selection.set(people.slice(Math.min(index, to), Math.max(index, to) + 1), true))}
                                />
                              </label>
                            )}
                          </td>
                          <td className="p-2">
                            <PersonLink id={p.id} className="flex items-center gap-3 after:absolute after:inset-0">
                              <Orbit id={p.id} ring={ringOf(p)} className="max-sm:size-8" />
                              <span className="min-w-0">
                                <span className="flex items-center gap-1.5 font-medium">
                                  <span className="truncate">{p.name}</span>
                                  {p.aiPrivate && <Lock role="img" aria-label="Kept away from AI" className="size-3 shrink-0 text-muted-foreground" />}
                                </span>
                                <span className="block h-4 truncate text-xs text-muted-foreground"><SourceIcon source={p.source} alone className="mr-1.5 md:hidden" />{jobOf(p)}</span>
                              </span>
                            </PersonLink>
                          </td>
                          <td className="hidden px-2 lg:table-cell">
                            <span className="flex max-h-6 flex-wrap gap-1.5 overflow-hidden">
                              {p.tags.map((t) => (
                                <span key={t} className="max-w-32 truncate rounded-sm bg-star/10 px-2 py-0.5 text-xs">
                                  #{t}
                                </span>
                              ))}
                            </span>
                          </td>
                          <td className={cn('px-2 text-right tabular-nums max-sm:hidden', !p.messageCount && 'text-muted-foreground')}>{p.messageCount.toLocaleString('en')}</td>
                          <td className="pr-4 pl-2 md:pl-6">
                            {p.lastContactAt && (
                              <time dateTime={isoOf(p.lastContactAt)} title={isoOf(p.lastContactAt) && toDate(p.lastContactAt).toLocaleString('en')} className="block">
                                {ago(p.lastContactAt)}
                              </time>
                            )}
                            {!p.talkedTo && <span className="block text-xs text-muted-foreground">{p.meetingCount ? plural(p.meetingCount, 'meeting') : p.callCount ? plural(p.callCount, 'call') : p.messageCount ? 'You never replied' : 'No messages'}</span>}
                          </td>
                          <td className="hidden truncate px-2 text-muted-foreground md:table-cell"><OpenInLink to={p.openIn} name={p.name}><SourceLabel source={p.source} /></OpenInLink></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Scroll>
              <Pager page={page} total={total} />
              <SelectionBar selection={selection} />
            </>
          )}
        </Answer>
      </div>
    </>
  )
}
