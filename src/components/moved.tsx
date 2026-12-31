import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Insight } from '@/lib/api'
import { useBrain } from '@/store'

type Moved = { insight: Insight; to: string | null }

/** Changes an insight's status, and remembers the last change so that it can be undone after its row has left the list. */
export function useMoved() {
  const editProps = useBrain((s) => s.editProps)
  const [moved, setMoved] = useState<Moved | null>(null)
  const move = async (insight: Insight, to: string | null) => {
    if (await editProps('INSIGHT', insight.id, () => ({ status: to }))) setMoved({ insight, to })
  }
  const undo = async () => {
    if (moved && (await editProps('INSIGHT', moved.insight.id, () => ({ status: moved.insight.props.status ?? null })))) setMoved(null)
  }
  return { moved, move, undo, close: () => setMoved(null) }
}

export function MovedNotice({ moved, undo, close }: Pick<ReturnType<typeof useMoved>, 'moved' | 'undo' | 'close'>) {
  if (!moved) return null
  return (
    <div role="status" className="fixed inset-x-3 bottom-4 z-30 mx-auto flex max-w-md items-center gap-3 rounded-lg border border-border bg-popover py-2 pr-2 pl-4 text-sm shadow-2xl shadow-black/60 max-md:bottom-18">
      <p className="min-w-0 flex-1 truncate">
        {moved.to === null ? 'Reopened' : moved.to === 'done' ? 'Done' : 'Not useful'}: {moved.insight.title}
      </p>
      {/* Its row is gone, so this is where the keyboard goes next. */}
      <Button key={`${moved.insight.id}${moved.to}`} autoFocus variant="secondary" size="sm" onClick={() => void undo()}>Undo</Button>
      <Button variant="ghost" size="sm" onClick={close}>Close</Button>
    </div>
  )
}
