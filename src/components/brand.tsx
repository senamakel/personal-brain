const ARMS = 2
const STARS_PER_ARM = 13
const COLORS = ['#ffd02e', '#ff8a3d', '#ff5c8a', '#a78bfa', '#3da5ff', '#22d3ee']

/** Two spiral arms around a bright core, warm inside and blue outside, like the galaxy on the overview. */
const STARS = Array.from({ length: ARMS * STARS_PER_ARM }, (_, i) => {
  const along = Math.floor(i / ARMS) / (STARS_PER_ARM - 1)
  const angle = ((i % ARMS) / ARMS) * 2 * Math.PI + along * 4.2
  const distance = 2.6 + along * 8.6
  return {
    x: Number((12 + Math.cos(angle) * distance).toFixed(2)),
    y: Number((12 + Math.sin(angle) * distance).toFixed(2)),
    r: Number((1.25 - along * 0.6).toFixed(2)),
    color: COLORS[Math.min(COLORS.length - 1, Math.floor(along * COLORS.length))],
    // Out of step, so they don't all twinkle at once.
    delay: `${-((i * 7) % 11) * 0.4}s`,
  }
})

/** Tilted and slowly turning. Stands still for people who asked for less motion. */
const MiniGalaxy = () => (
  <svg aria-hidden viewBox="0 0 24 24" className="size-7 shrink-0 overflow-visible">
    <g className="galaxy-tilt">
      <g className="galaxy-spin">
        {STARS.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.color} className="galaxy-star" style={{ animationDelay: s.delay }} />
        ))}
      </g>
      <circle cx="12" cy="12" r="4" fill="#ffd02e" opacity="0.18" />
      <circle cx="12" cy="12" r="1.9" fill="#fff" />
    </g>
  </svg>
)

export const Brand = ({ compact }: { compact?: boolean }) => (
  <span className="brand flex items-center gap-2.5 text-sm font-semibold whitespace-nowrap">
    <MiniGalaxy />
    <span className={compact ? 'sr-only' : 'brand-name'}>Personal Brain</span>
  </span>
)
