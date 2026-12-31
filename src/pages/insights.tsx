import { useState } from 'react'
import { InsightRow } from '@/components/insight'
import { Answer, CARD, Chip, FIT, Note, PageHeader, Scroll } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { INSIGHT, type Insight } from '@/lib/api'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const STATUSES = { open: 'Open', done: 'Done', dismissed: 'Dismissed' }
/** The most the API returns at once */
const MOST = 500
const NONE: Record<string, string> = {
  open: 'Nothing open. The agents add insights as they work through your messages.',
  done: 'Nothing marked as done yet.',
  dismissed: 'Nothing dismissed yet.',
}

export function Insights() {
  const scope = useBrain((s) => s.scope)
  const editProps = useBrain((s) => s.editProps)
  const asked = useRoute().params.get('status') ?? 'open'
  const status = Object.hasOwn(STATUSES, asked) ? asked : 'open'
  const query = useQuery<{ insights: Insight[] }>(
    `query ($scope: String, $status: String) { insights(scope: $scope, status: $status, limit: ${MOST}) { ${INSIGHT} } }`,
    { scope, status },
  )
  /** The last change, so it can be undone after its row has left the list */
  const [moved, setMoved] = useState<{ insight: Insight; to: string | null } | null>(null)
  const undo = async () => {
    if (moved && (await editProps('INSIGHT', moved.insight.id, () => ({ status: moved.insight.props.status ?? null })))) setMoved(null)
  }

  return (
    <>
      <PageHeader title="Insights">Matches between people, and chats worth picking up again, with the best and most recent first.</PageHeader>
      <div role="group" aria-label="Status" className="flex gap-2">
        {Object.entries(STATUSES).map(([key, name]) => (
          <Chip key={key} on={status === key} onClick={() => setParams({ status: key === 'open' ? null : key })}>
            {name}
          </Chip>
        ))}
      </div>
      <div className={cn(CARD, FIT, 'fit:min-h-40')}>
        <Answer query={query} className={FIT}>
          {({ insights }) => (
            <Scroll about={JSON.stringify([scope, status])} className="min-h-24 px-4 md:px-6">
              {insights.length === 0 ? (
                <div className="py-8">
                  <Note>{NONE[status]}</Note>
                </div>
              ) : (
                <ul>
                  {insights.map((i) => (
                    <InsightRow key={i.id} insight={i} onMoved={(insight, to) => setMoved({ insight, to })} />
                  ))}
                  {insights.length === MOST && <li className="border-t border-white/[0.07] py-4"><Note>{`Only the first ${MOST} are shown here. Finish or dismiss some to see more.`}</Note></li>}
                </ul>
              )}
            </Scroll>
          )}
        </Answer>
      </div>
      {moved && (
        <div role="status" className="fixed inset-x-3 bottom-4 z-30 mx-auto flex max-w-md items-center gap-3 border border-white/10 bg-popover py-2 pr-2 pl-4 text-sm shadow-2xl shadow-black/60">
          <p className="min-w-0 flex-1 truncate">
            {moved.to === null ? 'Reopened' : moved.to === 'done' ? 'Done' : 'Dismissed'}: {moved.insight.title}
          </p>
          {/* Its row is gone, so this is where the keyboard goes next. */}
          <Button key={`${moved.insight.id}${moved.to}`} autoFocus variant="secondary" size="sm" onClick={() => void undo()}>
            Undo
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setMoved(null)}>
            Close
          </Button>
        </div>
      )}
    </>
  )
}
