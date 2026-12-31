import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export type StepItem = { name: string; done?: boolean; /** Shown while it is the next one, and always with `keep` */ children: ReactNode; keep?: boolean }

/** Things to do in this order. Only the next one is open, so there is never a question what to do first. */
export function Steps({ steps, level: Name = 'h3' }: { steps: StepItem[]; level?: 'h2' | 'h3' }) {
  const next = steps.findIndex((s) => !s.done)
  return (
    <ol className="flex flex-col gap-5">
      {steps.map((s, i) => (
        <li key={s.name} aria-current={i === next ? 'step' : undefined} className="flex gap-4">
          <span className={cn('grid size-7 shrink-0 place-items-center rounded-full border border-star/40 text-sm font-medium', s.done && 'border-transparent bg-star text-primary-foreground', !s.done && i !== next && 'text-muted-foreground')}>
            {s.done ? <><Check aria-hidden className="size-4" /><span className="sr-only">Done</span></> : i + 1}
          </span>
          <div className={cn('flex min-w-0 flex-1 flex-col items-start gap-2 pt-0.5', i !== next && !s.keep && 'text-muted-foreground')}>
            <Name className="font-medium">{s.name}</Name>
            {(i === next || s.keep) && s.children}
          </div>
        </li>
      ))}
    </ol>
  )
}
