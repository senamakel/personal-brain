import { describe, type LangfuseDay } from '@/lib/langfuse-status'
import { useQuery } from '@/lib/query'
import { hrefTo } from '@/lib/router'
import { cn } from '@/lib/utils'

const STATUS = '{ usage(range: DAY) { status problem traced { last { at } groups { calls errors cost } } } }'
const REFRESH_MS = 30_000
const COLORS = { good: 'bg-[#00dc82]', warn: 'bg-[#ffa800]', bad: 'bg-[#ff2e63]', off: 'bg-muted-foreground' }

/** Whether model calls are being recorded, and how the last day went. Opens the Usage page. */
export function LangfuseStatus({ compact }: { compact?: boolean }) {
  const { data, error } = useQuery<{ usage: LangfuseDay }>(STATUS, {}, REFRESH_MS)
  if (!data && !error) return null
  const { level, title, lines } = data ? describe(data.usage) : { level: 'off' as const, title: 'Langfuse status unknown', lines: ['The API doesn\'t answer'] }
  return (
    <a
      href={hrefTo('usage')}
      title={compact ? [title, ...lines].join('\n') : undefined}
      className="flex gap-3 px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span aria-hidden className={cn('mt-1 size-2 shrink-0', compact && 'mx-[5px]', COLORS[level])} />
      <span className={cn('flex min-w-0 flex-col gap-0.5', compact && 'sr-only')}>
        <span className="font-medium text-foreground">{title}</span>
        {lines.map((line) => (
          <span key={line} className="break-words">{line}</span>
        ))}
      </span>
    </a>
  )
}
