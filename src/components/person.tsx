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
