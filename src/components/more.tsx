import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/** What most people never need, closed until somebody asks for it. Its title says who that is. */
export const More = ({ title, open, className, children }: { title: string; open?: boolean; className?: string; children: ReactNode }) => (
  <details open={open} className={cn('group/more min-w-0', className)}>
    <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-md py-1.5 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
      <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-open/more:rotate-90" />
      {title}
    </summary>
    <div className="flex flex-col gap-3 pt-3">{children}</div>
  </details>
)
