import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useChatPanel } from '@/chat/state'
import { When } from '@/components/when'
import { LinkedText } from '@/components/linked-text'
import { Bubble } from '@/components/bubble'
import { Score } from '@/components/insight'
import { KindIcon } from '@/components/kind-icon'
import { EVENT, EventList } from '@/components/events'
import { Answer, LINK, Note } from '@/components/panel'
import { Initials } from '@/components/person'
import { PropsEditor } from '@/components/props-editor'
import { SourceLabel } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { INSIGHT, type BrainEvent, type Contact, type Fact, type Insight, type Message, type Person, type Props } from '@/lib/api'
import { ago, jobOf, plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { openPerson, useRoute } from '@/lib/router'
import { isSignal } from '@/lib/signals'
import { cn } from '@/lib/utils'

type Detail = Person & Contact & { email: string | null; notes: string | null; props: Props; facts: Fact[]; insights: Insight[]; messages: Message[]; events: BrainEvent[] }

const QUERY = `query ($id: ID!, $limit: Int) {
  person(id: $id) {
    id name company role email source isMe notes props messageCount lastMessageAt talkedTo meetingCount callCount lastContactAt
    facts { id kind value saidAt stale }
    insights { ${INSIGHT} }
    events(limit: 30) { ${EVENT} }
    messages(limit: $limit) { id channel fromMe body sentAt }
  }
}`
/** The most messages the API returns at once */
const MOST = 500

/** One person, over whatever page they were opened from. The page behind stays usable. */
export function PersonDrawer({ id }: { id: string | null }) {
  const opener = useRef<Element | null>(null)
  const { path } = useRoute()
  const beside = useChatPanel((s) => s.open) && path !== 'chat'
  return (
    <Dialog.Root modal={false} open={id !== null} onOpenChange={(open) => !open && openPerson(null)}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={() => void (opener.current = document.activeElement)}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true })
          }}
          // Clicking someone else on the page switches to them instead of closing.
          onInteractOutside={(e) => e.preventDefault()}
          className={cn(
            'fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-white/10 bg-popover shadow-2xl shadow-black/60 outline-none motion-safe:animate-in motion-safe:duration-200 motion-safe:slide-in-from-right-8 motion-safe:fade-in md:w-[460px]',
            // Next to the chat, so that you can go through the people of an answer.
            beside && 'lg:right-[400px]',
          )}
        >
          {id !== null && <Body key={id} id={id} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const Title = ({ children }: { children: string }) => <h3 className="mb-2 text-xs font-medium text-muted-foreground">{children}</h3>

function Body({ id }: { id: string }) {
  const [limit, setLimit] = useState(50)
  const query = useQuery<{ person: Detail | null }>(QUERY, { id, limit })
  const person = query.data?.person
  return (
    <>
      <header className="flex items-start gap-3 border-b border-white/[0.07] p-4 md:p-5">
        <Initials name={person?.name ?? ''} className="size-11 text-sm" />
        <div className="min-w-0 flex-1">
          <Dialog.Title className="text-xl leading-tight font-semibold tracking-tight break-words">
            {person?.name ?? (query.data ? 'Nobody here' : 'Loading')}
          </Dialog.Title>
          {person && <p className="mt-0.5 text-sm break-words text-muted-foreground">{jobOf(person)}</p>}
        </div>
        <Dialog.Close asChild>
          <Button variant="ghost" size="icon" aria-label="Close">
            <X />
          </Button>
        </Dialog.Close>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:thin] md:p-5">
        <Answer query={query}>
          {({ person }) => (person ? <PersonBody person={person} onMore={limit < MOST ? () => setLimit(MOST) : undefined} /> : <Note>This person isn't in your brain. The link may be old.</Note>)}
        </Answer>
      </div>
    </>
  )
}

function PersonBody({ person, onMore }: { person: Detail; onMore?: () => void }) {
  const signals = person.facts.filter((f) => isSignal(f.kind))
  const details = person.facts.filter((f) => !isSignal(f.kind))
  return (
    <div className="flex flex-col gap-6 text-sm">
      {!person.isMe && (
        <p className="text-muted-foreground">
          From <SourceLabel source={person.source} />.{' '}
          {[
            [person.messageCount && plural(person.messageCount, 'message'), person.meetingCount && plural(person.meetingCount, 'meeting'), person.callCount && plural(person.callCount, 'call')].filter(Boolean).join(', ') || 'No messages yet',
            person.lastContactAt && `Last contact ${ago(person.lastContactAt)}`,
            person.messageCount > 0 && !person.talkedTo && "You've never written back",
          ].filter(Boolean).join('. ')}.
        </p>
      )}
      <PropsEditor on="PERSON" id={person.id} props={person.props} name={person.name} />
      {person.notes && <p className="break-words whitespace-pre-line">{person.notes}</p>}

      {signals.length > 0 && (
        <section>
          <Title>Needs, offers and plans</Title>
          <ul className="flex flex-col gap-2">
            {signals.map((f) => (
              <li key={f.id} className="flex items-start gap-2.5">
                <KindIcon kind={f.kind} className="mt-[0.25em]" />
                <span className="min-w-0 break-words">
                  <span className="text-muted-foreground capitalize">{f.kind}: </span>
                  <LinkedText>{f.value}</LinkedText>
                  <span className="block text-xs text-muted-foreground"><When at={f.saidAt} stale={f.stale} /></span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {person.insights.length > 0 && (
        <section>
          <Title>Insights</Title>
          <ul className="flex flex-col gap-3">
            {person.insights.map((i) => (
              <li key={i.id} className="flex gap-3">
                <Score value={i.score} />
                <div className="min-w-0">
                  <p className="font-medium break-words">
                    {i.title}
                    {typeof i.props.status === 'string' && <span className="font-normal text-muted-foreground"> ({i.props.status})</span>}
                  </p>
                  <p className="break-words text-muted-foreground"><LinkedText>{i.body}</LinkedText></p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {person.events.length > 0 && <Meetings events={person.events} />}
      {(details.length > 0 || person.email) && (
        <section>
          <Title>Known facts</Title>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
            {[...(person.email ? [{ id: 'email', kind: 'email', value: person.email }] : []), ...details].map((f) => (
              <div key={f.id} className="contents">
                <dt className="flex items-start gap-2 text-muted-foreground capitalize"><KindIcon kind={f.kind} className="mt-[0.25em]" />{f.kind}</dt>
                <dd className="min-w-0 break-words"><LinkedText>{f.value}</LinkedText></dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {person.messages.length > 0 && (
        <section>
          <Title>Conversation, newest first</Title>
          <div className="flex flex-col">
            {person.messages.map((m) => (
              <Bubble key={m.id} message={m} />
            ))}
          </div>
          {person.messages.length < person.messageCount &&
            (onMore ? (
              <button type="button" onClick={onMore} className={`${LINK} mt-2 text-foreground`}>
                Show older messages
              </button>
            ) : (
              <Note>Only the latest {MOST} are shown here.</Note>
            ))}
        </section>
      )}
    </div>
  )
}

const FIRST_MEETINGS = 5
function Meetings({ events }: { events: BrainEvent[] }) {
  const [all, setAll] = useState(false)
  return (
    <section>
      <Title>{events.every((e) => e.kind === 'call') ? 'Calls' : events.every((e) => e.kind === 'meeting') ? 'Meetings' : 'Meetings and calls'}</Title>
      <EventList events={all ? events : events.slice(0, FIRST_MEETINGS)} />
      {!all && events.length > FIRST_MEETINGS && (
        <button type="button" onClick={() => setAll(true)} className={`${LINK} mt-2 text-foreground`}>
          Show more
        </button>
      )}
    </section>
  )
}
