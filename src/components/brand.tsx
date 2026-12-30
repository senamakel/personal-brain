import { cn } from '@/lib/utils'

const ARMS = 2
const STARS_PER_ARM = 30
const COLORS = ['#ffd02e', '#ff8a3d', '#ff5c8a', '#a78bfa', '#3da5ff', '#22d3ee']

/** Two spiral arms around a bright core, warm inside and blue outside, like the galaxy on the overview. */
const STARS = Array.from({ length: ARMS * STARS_PER_ARM }, (_, i) => {
  const along = Math.floor(i / ARMS) / (STARS_PER_ARM - 1)
  const angle = ((i % ARMS) / ARMS) * 2 * Math.PI + along * 4.2
  const distance = 2.4 + along * 9
  return {
    x: Number((12 + Math.cos(angle) * distance).toFixed(2)),
    y: Number((12 + Math.sin(angle) * distance).toFixed(2)),
    r: Number((0.72 - along * 0.38).toFixed(2)),
    color: COLORS[Math.min(COLORS.length - 1, Math.floor(along * COLORS.length))],
    // Out of step, so they don't all twinkle at once.
    delay: `${-((i * 7) % 11) * 0.4}s`,
  }
})

/** Tilted and slowly turning. Stands still for people who asked for less motion. */
const MiniGalaxy = ({ className }: { className: string }) => (
  // Cropped to the tilted galaxy, which is wider than high.
  <svg aria-hidden viewBox="0 4 24 16" className={cn('shrink-0 overflow-visible', className)}>
    <g className="galaxy-tilt">
      <g className="galaxy-spin">
        {STARS.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.color} className="galaxy-star" style={{ animationDelay: s.delay }} />
        ))}
      </g>
      <circle cx="12" cy="12" r="3.4" fill="#ffd02e" opacity="0.16" />
      <circle cx="12" cy="12" r="1.5" fill="#fff" />
    </g>
  </svg>
)

/** The logo, with the name below it. In the collapsed sidebar only a small logo. */
export const Brand = ({ compact }: { compact?: boolean }) => (
  <span className={cn('flex flex-col items-center font-semibold whitespace-nowrap', compact ? 'py-2' : 'gap-2 pt-3 pb-1 text-base')}>
    <MiniGalaxy className={compact ? 'w-8' : 'w-36'} />
    <span className={compact ? 'sr-only' : 'brand-name'}>Personal Brain</span>
  </span>
)
