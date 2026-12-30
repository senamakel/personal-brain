import type { Message } from '@/lib/api'
import { LinkedText } from '@/components/linked-text'
import { SourceLabel } from '@/components/source-icon'
import { toDate } from '@/lib/format'
import { cn } from '@/lib/utils'

export function Bubble({ message }: { message: Message }) {
  return (
    <div className={cn('mb-1.5 flex max-w-[88%] flex-col gap-1', message.fromMe ? 'items-end self-end' : 'items-start')}>
      <p
        className={cn(
          'max-w-full px-3 py-2 text-sm break-words whitespace-pre-wrap',
          message.fromMe ? ' bg-white/15' : ' bg-white/10',
        )}
      >
        <span className="sr-only">{message.fromMe ? 'Me: ' : 'Them: '}</span>
        <LinkedText>{message.body}</LinkedText>
      </p>
      <p className="px-1 text-xs text-muted-foreground">
        {toDate(message.sentAt).toLocaleDateString('en', { dateStyle: 'medium' })} on <SourceLabel source={message.channel} />
      </p>
    </div>
  )
}
