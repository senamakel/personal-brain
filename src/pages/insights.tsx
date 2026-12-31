import { useState } from 'react'
import { InsightRow } from '@/components/insight'
import { MovedNotice, useMoved } from '@/components/moved'
import { Answer, Chip, FIT, Note, PageHeader, Scroll } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { INSIGHT, type Insight } from '@/lib/api'
import { useQuery } from '@/lib/query'
import { setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const STATUSES = { open: 'Open', done: 'Done', dismissed: 'Not useful' }
/** The most the API returns at once */
const MOST = 500
const NONE: Record<string, string> = {
  open: 'Nothing open. New ones come when your AI looks for opportunities. Progress, under Your data, says when that is.',
  done: 'Nothing marked as done yet.',
  dismissed: 'Nothing dismissed yet.',
}

export function Insights() {
  const scope = useBrain((s) => s.scope)
  const asked = useRoute().params.get('status') ?? 'open'
  const status = Object.hasOwn(STATUSES, asked) ? asked : 'open'
  const query = useQuery<{ insights: Insight[] }>(
    `query ($scope: String, $status: String) { insights(scope: $scope, status: $status, limit: ${MOST}) { ${INSIGHT} } }`,
    { scope, status },
  )
  const moves = useMoved()

  return (
    <>
      <PageHeader title="For you">People who should meet, promises you forgot, and chats worth picking up again. The number says how much it is worth your time, up to 100.</PageHeader>
      <div role="group" aria-label="Status" className="flex gap-2">
        {Object.entries(STATUSES).map(([key, name]) => (
          <Chip key={key} on={status === key} onClick={() => setParams({ status: key === 'open' ? null : key })}>
            {name}
          </Chip>
        ))}
      </div>
      <div className={cn(FIT, 'fit:min-h-40')}>
        <Answer query={query} className={FIT}>
          {({ insights }) => (
            <Scroll about={JSON.stringify([scope, status])} className="min-h-24">
              {insights.length === 0 ? (
                <div className="py-8">
                  <Note>{NONE[status]}</Note>
                </div>
              ) : (
                <ul>
                  {insights.map((i) => (
                    <InsightRow key={i.id} insight={i} onMove={(insight, to) => void moves.move(insight, to)} />
                  ))}
                  {insights.length === MOST && <li className="border-t border-border py-4"><Note>{`Only the first ${MOST} are shown here. Finish some to see more.`}</Note></li>}
                </ul>
              )}
            </Scroll>
          )}
        </Answer>
      </div>
      <MovedNotice {...moves} />
    </>
  )
}
