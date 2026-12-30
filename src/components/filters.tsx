import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setParams, useRoute } from '@/lib/router'

export const SELECT =
  'h-8 max-w-44 rounded-lg border border-input bg-[#0f1a25] px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring'

/** Searches what is on the page, and keeps it in the address as `q`. */
export function FilterInput({ label }: { label: string }) {
  const q = useRoute().params.get('q') ?? ''
  const [text, setText] = useState(q)
  // Follow the back button and links, but not our own trimmed echo.
  useEffect(() => setText((now) => (now.trim() === q ? now : q)), [q])
  return (
    <div className="relative w-full sm:w-64">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        aria-label={label}
        placeholder={label}
        className="pl-8"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setParams({ q: e.target.value.trim(), page: null }, true)
        }}
      />
    </div>
  )
}

export const PAGE_SIZE = 50
export function usePage() {
  const page = Number(useRoute().params.get('page') ?? 1)
  return Number.isInteger(page) && page > 0 ? page : 1
}

export function Pager({ page, total }: { page: number; total: number }) {
  if (total <= PAGE_SIZE && page === 1) return null
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const go = (to: number) => {
    setParams({ page: to === 1 ? null : to })
    document.querySelector('main')?.scrollTo({ top: 0 })
  }
  return (
    <nav aria-label="Pages of results" className="flex items-center justify-between gap-3 border-t border-white/[0.07] px-4 py-3 text-sm text-muted-foreground md:px-5">
      <span className="tabular-nums">
        {page > last ? 'Past the last page' : `${((page - 1) * PAGE_SIZE + 1).toLocaleString('en')} to ${Math.min(page * PAGE_SIZE, total).toLocaleString('en')} of ${total.toLocaleString('en')}`}
      </span>
      <span className="flex gap-1">
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={page === 1} onClick={() => go(Math.min(page - 1, last))}>
          <ChevronLeft />
        </Button>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={page >= last} onClick={() => go(page + 1)}>
          <ChevronRight />
        </Button>
      </span>
    </nav>
  )
}
