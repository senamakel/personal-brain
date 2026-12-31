import { useState, type FormEvent } from 'react'
import { Eye, Lock, Pencil } from 'lucide-react'
import { PersonAccess } from '@/components/ai-access'
import { When } from '@/components/when'
import { LinkedText } from '@/components/linked-text'
import { Bubble } from '@/components/bubble'
import { Drawer, DrawerHeader, Title } from '@/components/drawer'
import { Score } from '@/components/insight'
import { Orbit } from '@/components/orbit'
import { KindIcon } from '@/components/kind-icon'
import { EVENT, EventList } from '@/components/events'
import { Answer, LINK, Note } from '@/components/panel'
import { OpenInButton } from '@/components/open-in'
import { GroupLink } from '@/components/person'
import { PropsEditor } from '@/components/props-editor'
import { SourceIcon, SourceLabel } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Someone } from '@/lib/ai'
import { INSIGHT, type BrainEvent, type Contact, type Fact, type Group, type Insight, type Message, type OpenIn, type Person, type Props } from '@/lib/api'
import { jobOf, plural } from '@/lib/format'
import { distanceOf, OUTERMOST, ringOf } from '@/lib/orbit'
import { useQuery } from '@/lib/query'
import { hrefTo, openPerson } from '@/lib/router'
import { isSignal } from '@/lib/signals'
import { useBrain } from '@/store'

type Detail = Person & Contact & { email: string | null; notes: string | null; props: Props; facts: Fact[]; insights: Insight[]; messages: (Message & { openIn: OpenIn | null })[]; accounts: { id: string; label: string }[]; events: BrainEvent[]
  openIn: OpenIn | null; aiPrivate: boolean; aiReads: boolean; modelFacts: number; sameElsewhere: Someone[]
  nameSource: string | null; groups: Group[]; groupMessageCount: number; groupMessages: (Message & { group: Group })[]
  mentionedIn: { id: string; title: string; scope: string }[] }

const QUERY = `query ($id: ID!, $limit: Int) {
  person(id: $id) {
    id name: displayName nameSource company role email source openIn { app label url } isMe notes props messageCount lastMessageAt talkedTo meetingCount callCount lastContactAt
    aiPrivate aiReads modelFacts sameElsewhere { id name source }
    facts { id kind value saidAt stale }
    insights { ${INSIGHT} }
    events(limit: 30) { ${EVENT} }
    accounts { id label }
    messages(limit: $limit) { id channel fromMe body sentAt account { label } openIn { app label url } }
    mentionedIn { id title scope }
    groups { id name source memberCount }
    groupMessageCount
    groupMessages(limit: 20) { id channel fromMe body sentAt account { label } group { id name } }
  }
}`
/** Only where it says something about how sure the name is */
const NAME_FROM: Record<string, string> = {
  business: 'The name is what their business calls itself.',
  profile: 'The name is what they call themselves.',
  card: 'The name is from a contact card somebody sent.',
  none: 'Nothing on your Mac says who this is.',
}
/** The most messages the API returns at once */
const MOST = 500

export function PersonDrawer({ id }: { id: string | null }) {
  return <Drawer id={id} onClose={() => openPerson(null)}>{(id) => <Body key={id} id={id} />}</Drawer>
}

function Body({ id }: { id: string }) {
  const [limit, setLimit] = useState(50)
  const query = useQuery<{ person: Detail | null }>(QUERY, { id, limit })
  const person = query.data?.person
  return (
    <>
      <DrawerHeader
        icon={<Orbit id={id} ring={person ? ringOf(person) : OUTERMOST} kind={person?.facts.find((f) => isSignal(f.kind) && !f.stale)?.kind} className="size-13" />}
        title={person?.name ?? (query.data ? 'Nobody here' : 'Loading')}
        action={person && !person.isMe && <Rename id={id} name={person.nameSource === 'none' ? '' : person.name} />}
      >
        {person && (
          <>
            {jobOf(person)}
            {!person.isMe && (
              <span className="flex items-center gap-1.5 text-xs">
                {person.aiPrivate || !person.aiReads ? <Lock aria-hidden className="size-3" /> : <Eye aria-hidden className="size-3" />}
                {person.aiPrivate ? 'Kept away from AI' : person.aiReads ? 'AI may read this' : 'AI doesn’t read this app'}
              </span>
            )}
          </>
        )}
      </DrawerHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:thin] md:p-5">
        <Answer query={query}>
          {({ person }) => (person ? <PersonBody person={person} onMore={limit < MOST ? () => setLimit(MOST) : undefined} /> : <Note>This person isn't in your brain. The link may be old.</Note>)}
        </Answer>
      </div>
    </>
  )
}

/** A button that turns into a field. */
function Rename({ id, name }: { id: string; name: string }) {
  const [text, setText] = useState<string | null>(null)
  // The field is gone then, so the keyboard goes back to the button.
  const [wasOpen, setWasOpen] = useState(false)
  const renamePerson = useBrain((s) => s.renamePerson)
  if (text === null)
    return (
      <Button variant="ghost" size="icon" aria-label="Change the name" autoFocus={wasOpen} onClick={() => (setText(name), setWasOpen(true))}>
        <Pencil className="text-edit" />
      </Button>
    )
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim() || text.trim() === name || (await renamePerson(id, text))) setText(null)
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      <Input
        autoFocus
        aria-label="Name"
        placeholder="Name"
        enterKeyHint="done"
        className="w-40"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setText(null)}
      />
    </form>
  )
}

/** What fits on a screen. The rest is a click away, so that what comes after it can be reached. */
const FIRST_MESSAGES = 6

/** In the order of what you need when you are about to talk to them. What you set up for them comes last. */
function PersonBody({ person, onMore }: { person: Detail; onMore?: () => void }) {
  const [all, setAll] = useState(false)
  const signals = person.facts.filter((f) => isSignal(f.kind))
  const details = person.facts.filter((f) => !isSignal(f.kind))
  const counts = [person.messageCount && plural(person.messageCount, 'message'), person.meetingCount && plural(person.meetingCount, 'meeting'), person.callCount && plural(person.callCount, 'call')].filter(Boolean).join(', ')
  return (
    <div className="flex flex-col gap-7 text-sm">
      {!person.isMe && (
        <div className="flex flex-col items-start gap-3">
          <p>
            {distanceOf(person)}.{' '}
            <span className="text-muted-foreground">{counts || (person.groupMessageCount ? "You've only met in groups" : 'No messages yet')}.</span>
          </p>
          {person.openIn && <OpenInButton to={person.openIn} />}
        </div>
      )}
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
      {person.messages.length > 0 && (
        <section>
          <Title>Conversation, newest first</Title>
          <div className="flex flex-col">
            {person.messages.slice(0, all ? undefined : FIRST_MESSAGES).map((m) => (
              <Bubble key={m.id} message={m} open={m.openIn} />
            ))}
          </div>
          {!all && person.messages.length > FIRST_MESSAGES ? (
            <Button variant="outline" size="sm" className="mt-1" onClick={() => setAll(true)}>
              Show more of {plural(person.messageCount, 'message')}
            </Button>
          ) : person.messages.length < person.messageCount && (
            onMore ? (
              <button type="button" onClick={onMore} className={`${LINK} mt-2 text-foreground`}>
                Show older messages
              </button>
            ) : (
              <Note>Only the latest {MOST} are shown here.</Note>
            )
          )}
        </section>
      )}
      {person.notes && <p className="break-words whitespace-pre-line">{person.notes}</p>}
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
      {person.mentionedIn.length > 0 && (
        <section>
          <Title>Mentioned in your notes</Title>
          <ul className="flex flex-col gap-1.5">
            {person.mentionedIn.map((n) => (
              <li key={n.id} className="flex items-start gap-2.5">
                <SourceIcon source={n.scope} alone className="mt-[0.15em]" />
                <a href={hrefTo('notes', { note: n.id })} className={`${LINK} min-w-0 truncate hover:underline`}>{n.title}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {person.groups.length > 0 && (
        <section>
          <Title>Groups you share</Title>
          <ul className="flex flex-col gap-1.5">
            {person.groups.map((g) => (
              <li key={g.id} className="flex gap-3">
                <GroupLink id={g.id} className="min-w-0 truncate hover:underline">{g.name}</GroupLink>
                {g.memberCount !== null && <span className="ml-auto shrink-0 text-muted-foreground">{plural(g.memberCount, 'member')}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {person.groupMessages.length > 0 && (
        <section>
          <Title>Written in groups, not to you</Title>
          <div className="flex flex-col">
            {person.groupMessages.map((m) => (
              <Bubble key={m.id} message={m} from={<GroupLink id={m.group.id} className="hover:underline">{m.group.name}</GroupLink>} />
            ))}
          </div>
          {person.groupMessages.length < person.groupMessageCount && <Note>{`The latest ${person.groupMessages.length} of ${person.groupMessageCount.toLocaleString('en')}. The others are in the groups.`}</Note>}
        </section>
      )}
      <section className="flex flex-col gap-3">
        <Title>{person.isMe ? 'Tags' : 'Tags and AI'}</Title>
        <PropsEditor on="PERSON" id={person.id} props={person.props} name={person.name} />
        {!person.isMe && (
          <>
            <PersonAccess person={person} />
            <p className="text-muted-foreground">
              From <SourceLabel source={person.source} />
              {person.accounts.length > 0 && <span className="break-words"> through {person.accounts.map((a) => a.label).join(' and ')}</span>}. {NAME_FROM[person.nameSource ?? '']}
            </p>
          </>
        )}
      </section>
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
