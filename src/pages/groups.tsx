import { FilterInput, PAGE_SIZE, Pager, usePage } from '@/components/filters'
import { Answer, CARD, FIT, HEAD, Note, PageHeader, Scroll } from '@/components/panel'
import { GroupLink } from '@/components/person'
import { SourceLabel } from '@/components/source-icon'
import type { Group } from '@/lib/api'
import { ago, plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Data = { groups: { total: number; groups: (Group & { tags: string[]; messageCount: number; lastMessageAt: string | null })[] } }
const QUERY = `query ($search: String, $scope: String, $offset: Int, $limit: Int) {
  groups(search: $search, scope: $scope, offset: $offset, limit: $limit) { total groups { id name source memberCount tags messageCount lastMessageAt } }
}`

export function Groups() {
  const scope = useBrain((s) => s.scope)
  const search = useRoute().params.get('q') ?? ''
  const page = usePage()
  const query = useQuery<Data>(QUERY, { search, scope, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE })
  return (
    <>
      <PageHeader title="Groups">Group chats with what you and people you know wrote there. None of it counts as contact with anybody.</PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <FilterInput label="Name of a group" />
        {query.data && <p role="status" className="ml-auto text-sm text-muted-foreground tabular-nums">{plural(query.data.groups.total, 'group')}</p>}
      </div>
      <div className={cn(CARD, FIT, 'overflow-hidden fit:min-h-40')}>
        <Answer query={query} className={FIT}>
          {({ groups: { total, groups } }) => (
            <>
              <Scroll about={JSON.stringify([search, scope, page])}>
                {total === 0 ? (
                  <div className="p-8"><Note>{search || scope ? 'No group matches.' : 'No groups yet. They come in with WhatsApp and Slack.'}</Note></div>
                ) : (
                  <table className="w-full table-fixed text-left text-sm">
                    <thead className={HEAD}>
                      <tr>
                        <th scope="col" className="py-2.5 pr-2 pl-4 font-medium md:pl-5">Name</th>
                        <th scope="col" className="w-24 px-2 py-2.5 text-right font-medium max-sm:hidden">Members</th>
                        <th scope="col" className="w-24 px-2 py-2.5 text-right font-medium">Messages</th>
                        <th scope="col" className="w-28 py-2.5 pr-4 pl-2 font-medium md:w-44 md:pl-6">Last message</th>
                        <th scope="col" className="hidden w-44 px-2 py-2.5 font-medium md:table-cell">Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map((g) => (
                        // The link covers its whole row.
                        <tr key={g.id} className="relative border-t border-white/[0.05] transition-colors first:border-t-0 focus-within:bg-white/[0.04] hover:bg-white/[0.04]">
                          <td className="py-2.5 pr-2 pl-4 md:pl-5">
                            <GroupLink id={g.id} className="block truncate font-medium after:absolute after:inset-0">
                              {g.name}
                              {g.tags.map((t) => <span key={t} className="ml-2 text-xs font-normal text-muted-foreground">#{t}</span>)}
                            </GroupLink>
                          </td>
                          <td className="px-2 text-right tabular-nums max-sm:hidden">{g.memberCount?.toLocaleString('en')}</td>
                          <td className="px-2 text-right tabular-nums">{g.messageCount.toLocaleString('en')}</td>
                          <td className="pr-4 pl-2 md:pl-6">{g.lastMessageAt && ago(g.lastMessageAt)}</td>
                          <td className="hidden truncate px-2 text-muted-foreground md:table-cell"><SourceLabel source={g.source} /></td>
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
