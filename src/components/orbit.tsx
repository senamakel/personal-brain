import { chance } from '@/lib/galaxy'
import { OUTERMOST } from '@/lib/orbit'
import { kindColor } from '@/lib/signals'
import { cn } from '@/lib/utils'

const RADII = [5, 9, 13, 17]

/**
 * Where somebody is around you: the inner ring for the last month, the outermost for years ago or never. The dot has the colour of what they
 * need, offer or plan. Only ever next to words that say the same, so it is hidden from screen readers.
 */
export function Orbit({ id, ring, kind, className }: { id: string; /** From ringOf() */ ring: number; kind?: string | null; className?: string }) {
  const at = Math.min(Math.max(ring, 0), OUTERMOST)
  const angle = chance(id, 9) * Math.PI * 2
  return (
    <svg aria-hidden viewBox="0 0 40 40" data-ring={at} className={cn('size-9 shrink-0', className)}>
      {RADII.map((r, i) => (
        <circle key={r} cx="20" cy="20" r={r} fill="none" stroke="currentColor" strokeWidth={i === at ? 1.5 : 1} className={i === at ? 'text-star/70' : 'text-star/20'} />
      ))}
      <circle cx="20" cy="20" r="1.75" className="fill-star" />
      <circle cx={20 + Math.cos(angle) * RADII[at]} cy={20 + Math.sin(angle) * RADII[at]} r="3" fill={kind ? kindColor(kind) : 'var(--foreground)'} />
    </svg>
  )
}
