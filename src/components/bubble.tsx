import type { ReactNode } from 'react'
import type { Message, OpenIn } from '@/lib/api'
import { LinkedText } from '@/components/linked-text'
import { OpenInLink } from '@/components/open-in'
import { SourceLabel } from '@/components/source-icon'
import { toDate } from '@/lib/format'
import { cn } from '@/lib/utils'

/** `from` says who wrote it, or in which group. A chat with one person needs neither. `open` goes to that chat in its own app. */
export function Bubble({ message, from, open }: { message: Message; from?: ReactNode; open?: OpenIn | null }) {
  return (
    <div className={cn('mb-1.5 flex max-w-[88%] flex-col gap-1', message.fromMe ? 'items-end self-end' : 'items-start')}>
      {from && <div className="px-1 text-xs text-muted-foreground">{from}</div>}
      <p
        className={cn(
          'max-w-full px-3 py-2 text-sm break-words whitespace-pre-wrap',
          message.fromMe ? 'bg-bubble text-white' : 'bg-white/10',
        )}
      >
        <span className="sr-only">{message.fromMe ? 'Me: ' : 'Them: '}</span>
        <LinkedText>{message.body}</LinkedText>
      </p>
      <p className="px-1 text-xs text-muted-foreground">
        {toDate(message.sentAt).toLocaleDateString('en', { dateStyle: 'medium' })} on{' '}
        <OpenInLink to={open} className="align-bottom"><SourceLabel source={message.channel} /></OpenInLink>
        {message.account && <span className="break-words">, {message.account.label}</span>}
      </p>
    </div>
  )
}
