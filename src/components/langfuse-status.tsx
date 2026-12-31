import { describe, type LangfuseDay } from '@/lib/langfuse-status'
import { LINK } from '@/components/panel'
import { useQuery } from '@/lib/query'
import { cn } from '@/lib/utils'

const STATUS = '{ usage(range: DAY) { status problem traced { url last { at } groups { calls errors cost } } } }'
const REFRESH_MS = 30_000
const COLORS = { good: 'bg-confirm', warn: 'bg-again', bad: 'bg-remove', off: 'bg-muted-foreground' }

/** Whether Langfuse keeps the texts of the calls too, and a way there. */
export function LangfuseStatus() {
  const { data } = useQuery<{ usage: LangfuseDay }>(STATUS, {}, REFRESH_MS, true)
  if (!data) return null
  const { level, title, lines } = describe(data.usage)
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-2 font-medium text-foreground"><span aria-hidden className={cn('size-2', COLORS[level])} />{title}</span>
      {lines.map((line) => <span key={line}>{line}</span>)}
      {data.usage.traced?.url && <a href={data.usage.traced.url} target="_blank" rel="noreferrer" className={LINK}>Open Langfuse</a>}
    </p>
  )
}
