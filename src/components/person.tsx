import type { ReactNode } from 'react'
import { hrefWith, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'

/** Opens someone in the drawer. A real link, so it can be copied or opened in a new tab. */
export function PersonLink({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  useRoute() // the link keeps the rest of the address, so it changes with it
  return (
    <a href={hrefWith({ person: id, group: null })} className={cn(' focus-visible:outline-2 focus-visible:outline-ring', className)}>
      {children}
    </a>
  )
}

export function GroupLink({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  useRoute()
  return (
    <a href={hrefWith({ group: id, person: null })} className={cn('focus-visible:outline-2 focus-visible:outline-ring', className)}>
      {children}
    </a>
  )
}

export function Initials({ name, className }: { name: string; className?: string }) {
  // A phone number stands in for a name nobody knows.
  const letters = /^\+\d/.test(name) ? ['?'] : name.trim().split(/\s+/).filter((_, i, words) => i === 0 || i === words.length - 1).map((w) => [...w][0] ?? '')
  return (
    <span aria-hidden className={cn('grid size-8 shrink-0 place-items-center bg-muted text-[11px] font-medium text-foreground uppercase', className)}>
      {letters.join('')}
    </span>
  )
}
