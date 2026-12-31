import { useState, type FormEvent } from 'react'
import { Pencil } from 'lucide-react'
import { PersonAccess } from '@/components/ai-access'
import { When } from '@/components/when'
import { LinkedText } from '@/components/linked-text'
import { Bubble } from '@/components/bubble'
import { Drawer, DrawerHeader, Title } from '@/components/drawer'
import { Score } from '@/components/insight'
import { KindIcon } from '@/components/kind-icon'
import { EVENT, EventList } from '@/components/events'
import { Answer, LINK, Note } from '@/components/panel'
import { OpenInButton } from '@/components/open-in'
import { GroupLink, Initials } from '@/components/person'
import { PropsEditor } from '@/components/props-editor'
import { SourceIcon, SourceLabel } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Someone } from '@/lib/ai'
import { INSIGHT, type BrainEvent, type Contact, type Fact, type Group, type Insight, type Message, type OpenIn, type Person, type Props } from '@/lib/api'
import { ago, jobOf, plural } from '@/lib/format'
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
        icon={<Initials name={person?.name ?? ''} className="size-11 text-sm" />}
        title={person?.name ?? (query.data ? 'Nobody here' : 'Loading')}
        action={person && !person.isMe && <Rename id={id} name={person.nameSource === 'none' ? '' : person.name} />}
      >
        {person && jobOf(person)}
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

function PersonBody({ person, onMore }: { person: Detail; onMore?: () => void }) {
  const signals = person.facts.filter((f) => isSignal(f.kind))
  const details = person.facts.filter((f) => !isSignal(f.kind))
  return (
    <div className="flex flex-col gap-6 text-sm">
      {!person.isMe && (
        <p className="text-muted-foreground">
          From <SourceLabel source={person.source} />
          {person.accounts.length > 0 && <span className="break-words"> through {person.accounts.map((a) => a.label).join(' and ')}</span>}. {NAME_FROM[person.nameSource ?? '']}{' '}
          {[
            [person.messageCount && plural(person.messageCount, 'message'), person.meetingCount && plural(person.meetingCount, 'meeting'), person.callCount && plural(person.callCount, 'call')].filter(Boolean).join(', ') || (person.groupMessageCount ? "You've only met in groups" : 'No messages yet'),
            person.lastContactAt && `Last contact ${ago(person.lastContactAt)}`,
            person.messageCount > 0 && !person.talkedTo && "You've never written back",
          ].filter(Boolean).join('. ')}.
        </p>
      )}
      {!person.isMe && person.openIn && <OpenInButton to={person.openIn} />}
      {!person.isMe && <PersonAccess person={person} />}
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
              <Bubble key={m.id} message={m} open={m.openIn} />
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
