import { ArrowDown } from 'lucide-react'
import { FilterInput, PAGE_SIZE, Pager, SELECT, usePage } from '@/components/filters'
import { Answer, CARD, Chip, Note, PageHeader } from '@/components/panel'
import { Initials, PersonLink } from '@/components/person'
import { SourceIcon, SourceLabel } from '@/components/source-icon'
import type { Contact, NameCount, Person } from '@/lib/api'
import { toFilter } from '@/lib/filter'
import { ago, jobOf, plural, toDate } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Row = Person & Contact & { tags: string[] }
type Data = { peoplePage: { total: number; people: Row[] }; tags: NameCount[] }
const QUERY = `query ($search: String, $tag: String, $scope: String, $talkedTo: Boolean, $sort: PeopleSort, $offset: Int, $limit: Int) {
  peoplePage(search: $search, tag: $tag, scope: $scope, talkedTo: $talkedTo, sort: $sort, offset: $offset, limit: $limit) {
    total
    people { id name: displayName company role source tags messageCount talkedTo meetingCount callCount lastContactAt }
  }
  tags(scope: $scope) { name count }
}`
const SORTS = ['RECENT', 'MESSAGES', 'NAME']

export function People() {
  const scope = useBrain((s) => s.scope)
  const { params } = useRoute()
  const page = usePage()
  const tag = params.get('tag') ?? ''
  const talkedTo = params.has('talked')
  const asked = params.get('sort') ?? ''
  const sort = SORTS.includes(asked) ? asked : 'RECENT'
  const query = useQuery<Data>(QUERY, {
    ...(tag && { tag }),
    ...toFilter(params.get('q') ?? ''),
    scope,
    talkedTo: talkedTo || null,
    sort,
    offset: (page - 1) * PAGE_SIZE,
    limit: PAGE_SIZE,
  })
  const tags = query.data?.tags ?? []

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
      <PageHeader title="People">Everyone your sources know about. Open someone to see what the brain knows and to add tags.</PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <FilterInput label="Name, company, role or #tag" />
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
        {query.data && (
          <p role="status" className="ml-auto text-sm text-muted-foreground tabular-nums">
            {plural(query.data.peoplePage.total, 'person', 'people')}
          </p>
        )}
      </div>
      <div className={cn(CARD, 'overflow-hidden')}>
        <Answer query={query}>
          {({ peoplePage: { total, people } }) => (
            <>
              {total === 0 ? (
                <div className="p-8">
                  <Note>{params.get('q') || tag || talkedTo || scope ? 'Nobody matches these filters.' : 'Nobody here yet. Import a source and its people are listed here.'}</Note>
                </div>
              ) : (
                <table className="w-full table-fixed text-left text-sm">
                  <thead className="border-b border-white/[0.07] text-xs text-muted-foreground">
                    <tr>
                      {heading('NAME', 'Name', 'pl-4 md:w-[34%] md:pl-5')}
                      <th scope="col" className="hidden px-2 py-2.5 font-medium lg:table-cell">Tags</th>
                      {heading('MESSAGES', 'Messages', 'w-24 text-right')}
                      {heading('RECENT', 'Last contact', 'w-28 pr-4 md:w-44 md:pl-6')}
                      <th scope="col" className="hidden w-44 px-2 py-2.5 font-medium md:table-cell">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((p) => (
                      // The link covers its whole row.
                      <tr key={p.id} className="relative border-t border-white/[0.05] transition-colors first:border-t-0 focus-within:bg-white/[0.04] hover:bg-white/[0.04]">
                        <td className="py-2 pr-2 pl-4 md:pl-5">
                          <PersonLink id={p.id} className="flex items-center gap-3 after:absolute after:inset-0">
                            <Initials name={p.name} className="max-sm:hidden" />
                            <span className="min-w-0">
                              <span className="block truncate font-medium">{p.name}</span>
                              <span className="block h-4 truncate text-xs text-muted-foreground"><SourceIcon source={p.source} alone className="mr-1.5 md:hidden" />{jobOf(p)}</span>
                            </span>
                          </PersonLink>
                        </td>
                        <td className="hidden px-2 lg:table-cell">
                          <span className="flex max-h-6 flex-wrap gap-1.5 overflow-hidden">
                            {p.tags.map((t) => (
                              <span key={t} className="max-w-32 truncate bg-white/10 px-2 py-0.5 text-xs">
                                #{t}
                              </span>
                            ))}
                          </span>
                        </td>
                        <td className={cn('px-2 text-right tabular-nums', !p.messageCount && 'text-muted-foreground')}>{p.messageCount.toLocaleString('en')}</td>
                        <td className="pr-4 pl-2 md:pl-6">
                          {p.lastContactAt && (
                            <time dateTime={p.lastContactAt} title={toDate(p.lastContactAt).toLocaleString('en')} className="block">
                              {ago(p.lastContactAt)}
                            </time>
                          )}
                          {!p.talkedTo && <span className="block text-xs text-muted-foreground">{p.meetingCount ? plural(p.meetingCount, 'meeting') : p.callCount ? plural(p.callCount, 'call') : p.messageCount ? 'You never replied' : 'No messages'}</span>}
                        </td>
                        <td className="hidden truncate px-2 text-muted-foreground md:table-cell"><SourceLabel source={p.source} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <Pager page={page} total={total} />
            </>
          )}
        </Answer>
      </div>
    </>
  )
}
