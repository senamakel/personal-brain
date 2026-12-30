import type { ReactNode } from 'react'

export const ROW =
  'rounded-xl p-3 text-left text-sm transition-colors hover:bg-white/5 focus-visible:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring'

export const SectionTitle = ({ children }: { children: ReactNode }) => (
  <h2 className="mt-3 mb-1 text-sm font-medium text-muted-foreground first:mt-0">{children}</h2>
)
