import { useEffect, useRef } from 'react'
import { WORLD } from '@/lib/filter'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const NAMES: Record<string, string> = { linkedin: 'LinkedIn', whatsapp: 'WhatsApp', manual: 'Added by hand' }
const nameOf = (scope: string) => NAMES[scope] ?? scope.charAt(0).toUpperCase() + scope.slice(1)

export function ScopeSwitcher() {
  const scopes = useBrain((s) => s.scopes)
  const scope = useBrain((s) => s.scope)
  const setScope = useBrain((s) => s.setScope)
  const active = useRef<HTMLButtonElement>(null)

  // On a phone the row scrolls, and the remembered choice may start out of sight.
  useEffect(() => active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [scope, scopes])

  const options = [
    { id: null, name: 'All' },
    { id: WORLD, name: 'My world' },
    ...scopes.map((s) => ({ id: s.name, name: nameOf(s.name), people: s.people })),
  ]
  return (
    <div
      role="group"
      aria-label="Scope"
      className="-mx-4 flex shrink-0 gap-1.5 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
    >
      {options.map(({ id, name, ...rest }) => (
        <button
          key={id ?? ''}
          ref={scope === id ? active : undefined}
          type="button"
          aria-pressed={scope === id}
          onClick={() => setScope(id)}
          className={cn(
            'max-w-full shrink-0 truncate rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring',
            scope === id && 'border-white/40 bg-white/10 text-foreground',
          )}
        >
          {name}
          {'people' in rest && (
            <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
              {rest.people.toLocaleString()}
              <span className="sr-only"> people</span>
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
