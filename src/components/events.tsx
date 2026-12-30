import { CalendarDays, PhoneIncoming, PhoneMissed, PhoneOutgoing } from 'lucide-react'
import { PersonLink } from '@/components/person'
import type { BrainEvent } from '@/lib/api'
import { dayName, plural, timeOf } from '@/lib/format'

export const EVENT = 'id kind title at startsAt endsAt allDay repeats upcoming invited fromMe missed people { id name: displayName }'

export const eventIcon = (e: BrainEvent) => (e.kind === 'meeting' ? CalendarDays : e.missed ? PhoneMissed : e.fromMe ? PhoneOutgoing : PhoneIncoming)

const minutes = (e: BrainEvent) => (e.endsAt ? Math.round((Date.parse(e.endsAt) - Date.parse(e.startsAt)) / 60_000) : 0)
export const eventName = (e: BrainEvent) => {
  if (e.kind === 'meeting') return e.title ?? 'Meeting without a title'
  if (e.missed) return e.fromMe ? 'You called, no answer' : 'You missed a call'
  const length = minutes(e)
  return `${e.fromMe ? 'You called' : 'They called'}, ${length < 1 ? 'under a minute' : plural(length, 'minute')}`
}
export const when = (e: BrainEvent) => [`${dayName(e.at)}${e.allDay ? '' : `, ${timeOf(e.at)}`}`, e.repeats].filter(Boolean).join(', ')

/** Meetings and calls, one line each. With `people` it also says who. */
export const EventList = ({ events, people }: { events: BrainEvent[]; people?: boolean }) => (
  <ul className="flex flex-col gap-2">
    {events.map((e) => {
      const Icon = eventIcon(e)
      // The same person can be there from two sources.
      const who = [...new Map(e.people.map((p) => [p.name, p])).values()]
      return (
        <li key={e.id} className="flex items-start gap-2.5 text-sm">
          <Icon aria-hidden className="mt-[0.2em] size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <span className="line-clamp-2 break-words">{eventName(e)}</span>
            <span className="block text-xs text-muted-foreground">
              {!people && e.upcoming && <span className="text-foreground">Coming up: </span>}
              <time dateTime={e.at}>{when(e)}</time>
              {!people && e.kind === 'meeting' && e.invited > 1 && `, with ${plural(e.invited - 1, 'other', 'others')}`}
            </span>
            {people && who.length > 0 && (
              <span className="block truncate text-xs text-muted-foreground">
                {who.slice(0, 3).map((p, i) => (
                  <span key={p.id}>{i > 0 && ', '}<PersonLink id={p.id} className="underline-offset-4 hover:text-foreground hover:underline">{p.name}</PersonLink></span>
                ))}
                {e.invited > Math.min(who.length, 3) && ` and ${e.invited - Math.min(who.length, 3)} more`}
              </span>
            )}
          </span>
        </li>
      )
    })}
  </ul>
)
