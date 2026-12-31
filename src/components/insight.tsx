import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, RotateCcw, X } from 'lucide-react'
import { LinkedText } from '@/components/linked-text'
import { Bubble } from '@/components/bubble'
import { WriteTo } from '@/components/insight-card'
import { InsightIcon } from '@/components/kind-icon'
import { Answer, Meter, Note } from '@/components/panel'
import { OpenInLink } from '@/components/open-in'
import { GroupLink, PersonLink } from '@/components/person'
import { PropsEditor } from '@/components/props-editor'
import { SourceIcon } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { When } from '@/components/when'
import type { Group, Insight, Message, OpenIn, PersonRef } from '@/lib/api'
import { ago, plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { useRoute } from '@/lib/router'
import { tagsOf } from '@/lib/tags'
import { cn } from '@/lib/utils'

/** Everyone in an insight, after the source they are from. */
export const People = ({ people }: { people: Insight['people'] }) => (
  <>
    {[...new Set(people.map((p) => p.source))].map((source) => (
      <SourceIcon key={source} source={source} alone className="mr-1.5" />
    ))}
    {people.map((p, i) => (
      <span key={p.id}>
        {i > 0 && ' and '}
        <PersonLink id={p.id} className="text-foreground hover:underline">
          {p.name}
        </PersonLink>
        <OpenInLink to={p.openIn} name={p.name} className="ml-0.5 align-[-0.15em]" />
      </span>
    ))}
  </>
)

/** What it is, not which agent made it. Others are made with addInsight, under any name. */
const TYPES: Record<string, string> = { matchmaker: 'Introduction', 'follow-up': 'Follow-up', 'second-look': 'Second look' }
const typeName = (createdBy: string) => (Object.hasOwn(TYPES, createdBy) ? TYPES[createdBy] : createdBy.charAt(0).toUpperCase() + createdBy.slice(1))

export function Score({ value, label = 'Score' }: { value: number; label?: string }) {
  return (
    <span className="flex w-10 shrink-0 flex-col gap-1.5 pt-0.5">
      <span className="text-sm leading-none font-semibold tabular-nums">
        <span className="sr-only">{label} </span>
        {Math.round(value * 100)}
      </span>
      <Meter value={value} label={label} className="h-1" />
    </span>
  )
}

export function InsightRow({ insight, onMove }: { insight: Insight; onMove: (insight: Insight, status: string | null) => void }) {
  const { id, title, body, score, createdBy, createdAt, evidenceAt, messageIds, people, props } = insight
  // "See why" on Today leads here.
  const asked = useRoute().params.get('open') === id
  const [open, setOpen] = useState(asked)
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => void (asked && row.current?.scrollIntoView({ block: 'start' })), [asked])
  const status = typeof props.status === 'string' ? props.status : null
  const move = (to: string | null) => onMove(insight, to)

  return (
    <li ref={row} className="flex flex-col gap-3 border-t border-border py-4 first:border-t-0">
      <div className="flex gap-3 md:gap-4">
        <Score value={score} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-snug font-medium text-pretty break-words">{title}</h2>
          <p className="mt-0.5 max-w-prose text-pretty break-words text-muted-foreground"><LinkedText>{body}</LinkedText></p>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-sm bg-star/10 px-1.5 py-0.5 text-foreground"><InsightIcon createdBy={createdBy} />{typeName(createdBy)}</span>
            {people.length > 0 && (
              <span>
                <People people={people} />
              </span>
            )}
            {evidenceAt && <span>Last message <When at={evidenceAt} /></span>}
            <span>Found {ago(createdAt)}</span>
            {tagsOf(props).map((t) => (
              <span key={t}>#{t}</span>
            ))}
          </p>
        <div className="flex flex-wrap items-center gap-2 pt-3">
          {status ? (
            <Button variant="outline" size="sm" onClick={() => move(null)} aria-label={`Reopen: ${title}`}>
              <RotateCcw className="text-again" /> Reopen
            </Button>
          ) : (
            <>
              <WriteTo people={people} />
              <Button variant="outline" size="sm" onClick={() => move('done')} aria-label={`Mark as done: ${title}`}>
                <Check className="text-confirm" /> Done
              </Button>
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => move('dismissed')} aria-label={`Not useful: ${title}`}>
                <X className="text-remove" /> Not useful
              </Button>
            </>
          )}
        </div>
        </div>
      </div>
      <div className="md:pl-14">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
          {messageIds.length ? `${plural(messageIds.length, 'message')} behind this` : 'Add a tag'}
        </button>
        {open && (
          <div className="mt-3 grid gap-5 rounded-lg bg-card p-4 lg:grid-cols-[1fr_18rem]">
            <div className="flex min-w-0 flex-col gap-4">
              {messageIds.length === 0 && <Note>No messages are linked to this one.</Note>}
              {messageIds.length > 0 && <Evidence ids={messageIds} />}
            </div>
            <PropsEditor on="INSIGHT" id={id} props={props} name={title} />
          </div>
        )}
      </div>
    </li>
  )
}

type Behind = Message & { openIn: OpenIn | null; person: PersonRef; group: Pick<Group, 'id' | 'name'> | null }

/** By chat, in the order in which each one begins. */
function chatsIn(messages: Behind[]) {
  const chats = new Map<string, Behind[]>()
  for (const m of messages) {
    const chat = m.group ? `group ${m.group.id}` : m.person.id
    chats.set(chat, [...(chats.get(chat) ?? []), m])
  }
  return [...chats]
}

/** The messages themselves, one chat after the other. */
function Evidence({ ids }: { ids: string[] }) {
  const query = useQuery<{ messagesById: Behind[] }>(
    'query ($ids: [ID!]!) { messagesById(ids: $ids) { id channel fromMe body sentAt account { label } openIn { app label url } person { id name: displayName } group { id name } } }',
    { ids },
  )
  return (
    <Answer query={query} className="flex flex-col gap-4">
      {({ messagesById: messages }) => {
        const gone = ids.length - messages.length
        return (
          <>
            {chatsIn(messages).map(([chat, messages]) => {
              const { group, person } = messages[0]
              return (
                <div key={chat} className="flex flex-col">
                  <p className="mb-2 text-xs text-muted-foreground">{group ? <>In <GroupLink id={group.id} className="hover:underline">{group.name}</GroupLink></> : `With ${person.name}`}</p>
                  {messages.map((m) => (
                    <Bubble key={m.id} message={m} from={group && !m.fromMe && <PersonLink id={m.person.id} className="hover:underline">{m.person.name}</PersonLink>} open={group ? null : m.openIn} />
                  ))}
                </div>
              )
            })}
            {gone > 0 && <Note>{plural(gone, 'message')} {gone === 1 ? 'is' : 'are'} no longer here.</Note>}
          </>
        )
      }}
    </Answer>
  )
}
