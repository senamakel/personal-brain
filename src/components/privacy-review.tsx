import { useCallback, useRef, useState } from 'react'
import { Lock, LockOpen, X } from 'lucide-react'
import { AlsoElsewhere, CANT_CALL_BACK } from '@/components/ai-access'
import { Button } from '@/components/ui/button'
import { setAiPrivate, type Someone } from '@/lib/ai'
import { plural } from '@/lib/format'

type Pick = { id: string; messageCount: number }
type Done = { ids: string[]; on: boolean; changed: number; also: Someone[] }

/** Which rows are ticked. Survives turning the page, so the biggest chats can be gone through in one go. */
export function useSelection() {
  const [picked, setPicked] = useState(new Map<string, number>())
  const [done, setDone] = useState<Done | null>(null)
  const [busy, setBusy] = useState(false)
  const last = useRef<number | null>(null)

  const set = useCallback((rows: Pick[], on: boolean) => {
    setPicked((old) => {
      const next = new Map(old)
      for (const { id, messageCount } of rows) on ? next.set(id, messageCount) : next.delete(id)
      return next
    })
  }, [])
  /** Ticks one row, or with shift everything since the last one. */
  const toggle = (rows: Pick[], index: number, on: boolean, range: boolean) => {
    const from = range && last.current !== null && last.current < rows.length ? last.current : index
    set(rows.slice(Math.min(from, index), Math.max(from, index) + 1), on)
    last.current = index
  }
  const mark = async (ids: string[], on: boolean) => {
    setBusy(true)
    const result = await setAiPrivate(ids, on)
    setBusy(false)
    if (!result) return
    setDone({ ids, on, changed: result.changed, also: result.sameElsewhere })
    setPicked(new Map())
    last.current = null
  }
  return { picked, set, toggle, mark, busy, done, setDone, clear: () => setPicked(new Map()), forgetLast: () => void (last.current = null) }
}
export type Selection = ReturnType<typeof useSelection>

/** Arrow keys move between the ticks of a table, and with shift they tick on the way. */
export function moveTick(e: React.KeyboardEvent<HTMLInputElement>, tick: (index: number) => void) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
  if (!step) return
  e.preventDefault()
  const ticks = [...e.currentTarget.closest('tbody')!.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
  const index = ticks.indexOf(e.currentTarget) + step
  if (!ticks[index]) return
  if (e.shiftKey) tick(index)
  ticks[index].focus()
}

/** What just happened, with a way back. */
export function PrivacyResult({ selection: { done, setDone, mark, busy } }: { selection: Selection }) {
  if (!done) return null
  const who = plural(done.changed, 'person', 'people')
  return (
    <div role="status" className="flex flex-col gap-2 border border-white/15 bg-white/[0.04] p-3 text-sm">
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-pretty">
          {done.on ? `${who} kept away from AI.` : `AI may read ${who} again, if their source is switched on.`}{' '}
          <span className="text-muted-foreground">
            {done.on ? `What a model wrote about them is deleted. ${CANT_CALL_BACK}` : 'Facts that were deleted come back only if a model reads the messages again.'}
          </span>
        </p>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void mark(done.ids, !done.on)}>Undo</Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close this message" onClick={() => setDone(null)}><X /></Button>
      </div>
      {done.on && <AlsoElsewhere people={done.also} onDone={(ids) => setDone({ ids: [...done.ids, ...ids], on: true, changed: done.changed + ids.length, also: [] })} />}
    </div>
  )
}

/** Stays at the bottom of the screen while something is ticked. */
export function SelectionBar({ selection: { picked, mark, busy, clear } }: { selection: Selection }) {
  if (picked.size === 0) return null
  const ids = [...picked.keys()]
  const messages = [...picked.values()].reduce((a, b) => a + b, 0)
  return (
    <div role="region" aria-label="Selected people" className="sticky bottom-0 z-20 flex flex-wrap items-center gap-2 border-t border-white/20 bg-popover px-4 py-2.5 text-sm md:px-5">
      <span role="status" className="mr-auto tabular-nums">
        {picked.size.toLocaleString('en')} selected<span className="text-muted-foreground">, {plural(messages, 'message')}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={clear}>Clear</Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void mark(ids, false)}><LockOpen /> Let AI read</Button>
      <Button size="sm" disabled={busy} onClick={() => void mark(ids, true)}><Lock /> Keep away from AI</Button>
    </div>
  )
}
