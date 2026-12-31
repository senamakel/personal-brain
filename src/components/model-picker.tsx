import { useId, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Popover } from 'radix-ui'
import { Input } from '@/components/ui/input'
import { useQuery } from '@/lib/query'
import { matchModels, priceOf, type ModelChoice, type ModelUse } from '@/lib/settings'
import { cn } from '@/lib/utils'

const CHOICES = 'query ($use: ModelUse!) { modelChoices(use: $use) { id name input output context hosts { id name } tip } }'
export function useChoices(use: ModelUse, service: string) {
  const query = useQuery<{ modelChoices: ModelChoice[] }>(CHOICES + ` # ${service}`, { use }, undefined, true)
  // Until the new list is here, there is none: the models of another service can't be chosen.
  return query.stale ? { ...query, data: null, error: null } : query
}

type Option = { id: string | null; title: string; detail: string; tip?: string | null }

/** A list of models to search in. Any other name can be typed too, for a model the list doesn't know. */
export function ModelPicker({ label, value, shown, fallback, choices, problem, onPick }: {
  label: string
  /** The one chosen for this, or null if it takes the default */
  value: string | null
  shown: string
  fallback: string
  choices: ModelChoice[] | null
  problem: string | null
  onPick: (id: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const list = useId()
  const text = search.trim()
  const found = matchModels(choices ?? [], text)
  const options: Option[] = [
    ...(text ? [] : [{ id: null, title: 'Default', detail: fallback }]),
    ...found.map((c) => ({ id: c.id, title: c.name, detail: [c.name !== c.id && c.id, priceOf(c)].filter(Boolean).join(' · '), tip: c.tip })),
    ...(text && !/\s/.test(text) && !choices?.some((c) => c.id === text) ? [{ id: text, title: `Use "${text}"`, detail: 'Not in the list. Test it afterwards.' }] : []),
  ]
  const current = Math.min(active, options.length - 1)
  const pick = (id: string | null) => {
    setOpen(false)
    if (id !== value) onPick(id)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && options[current]) {
      e.preventDefault()
      pick(options[current].id)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % Math.max(options.length, 1))
    }
  }
  return (
    <Popover.Root open={open} onOpenChange={(o) => (setOpen(o), setSearch(''), setActive(0))}>
      <Popover.Trigger
        aria-label={`${label}: ${shown}`}
        className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-star/[0.04] px-3 text-left text-sm hover:bg-star/[0.08] focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="min-w-0 flex-1 truncate">{shown}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className="z-50 flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),min(28rem,calc(100vw-1.5rem)))] flex-col border border-border bg-popover text-sm shadow-2xl shadow-black/60">
          <div className="relative border-b border-border p-1.5">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              role="combobox" aria-label={`Search models: ${label}`} aria-expanded aria-controls={list} aria-activedescendant={options.length ? `${list}-${current}` : undefined}
              autoFocus autoComplete="off" spellCheck={false} placeholder="Search, or type a name" className="pl-9" value={search}
              onChange={(e) => (setSearch(e.target.value), setActive(0))} onKeyDown={onKeyDown}
            />
          </div>
          <div id={list} role="listbox" aria-label={label} className="min-h-0 overflow-y-auto p-1.5">
            {options.map((o, i) => (
              <div
                key={o.id ?? ''} id={`${list}-${i}`} role="option" aria-selected={o.id === value}
                ref={i === current ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                onClick={() => pick(o.id)} onMouseMove={() => i !== current && setActive(i)}
                className={cn('flex cursor-default items-center gap-2 px-2.5 py-1.5', i === current && 'bg-star/10')}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate font-medium">{o.title}</span>{o.tip && <span className="shrink-0 bg-star/10 px-1.5 text-xs text-muted-foreground">{o.tip}</span>}</span>
                  <span className="block truncate text-xs text-muted-foreground">{o.detail}</span>
                </span>
                {o.id === value && <Check aria-hidden className="size-4 shrink-0 text-confirm" />}
              </div>
            ))}
            {!choices && <p className="px-2.5 py-2 text-muted-foreground">{problem ?? 'Loading the list'}</p>}
            {choices && text && found.length === 0 && <p className="px-2.5 py-2 text-muted-foreground">No model in the list matches.</p>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
