import { useState } from 'react'
import { UsersRound } from 'lucide-react'
import { Bubble } from '@/components/bubble'
import { Drawer, DrawerHeader, Title } from '@/components/drawer'
import { Answer, LINK, Note } from '@/components/panel'
import { PersonLink } from '@/components/person'
import { PropsEditor } from '@/components/props-editor'
import { SourceLabel } from '@/components/source-icon'
import type { Group, Message, PersonRef, Props } from '@/lib/api'
import { plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { openGroup } from '@/lib/router'

type Detail = Group & { props: Props; messageCount: number; members: PersonRef[]; messages: (Message & { person: PersonRef })[] }
const QUERY = `query ($id: ID!, $limit: Int) {
  group(id: $id) {
    id name source memberCount props messageCount
    members { id name: displayName }
    messages(limit: $limit) { id channel fromMe body sentAt account { label } person { id name: displayName } }
  }
}`
/** The most messages the API returns at once */
const MOST = 500

export function GroupDrawer({ id }: { id: string | null }) {
  return <Drawer id={id} onClose={() => openGroup(null)}>{(id) => <Body key={id} id={id} />}</Drawer>
}

function Body({ id }: { id: string }) {
  const [limit, setLimit] = useState(50)
  const query = useQuery<{ group: Detail | null }>(QUERY, { id, limit })
  const group = query.data?.group
  return (
    <>
      <DrawerHeader
        icon={<span aria-hidden className="grid size-11 shrink-0 place-items-center bg-muted"><UsersRound className="size-5" /></span>}
        title={group?.name ?? (query.data ? 'No such group' : 'Loading')}
      >
        {group && (group.memberCount === null ? "A group you're no longer in" : plural(group.memberCount, 'member'))}
      </DrawerHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:thin] md:p-5">
        <Answer query={query}>{({ group }) => (group ? <GroupBody group={group} onMore={limit < MOST ? () => setLimit(MOST) : undefined} /> : <Note>This group isn't in your brain. The link may be old.</Note>)}</Answer>
      </div>
    </>
  )
}

function GroupBody({ group, onMore }: { group: Detail; onMore?: () => void }) {
  return (
    <div className="flex flex-col gap-6 text-sm">
      <p className="text-muted-foreground">
        From <SourceLabel source={group.source} />. {plural(group.messageCount, 'message')} here: yours and those of people you know. Tag it #private to keep it from every model.
      </p>
      <PropsEditor on="GROUP" id={group.id} props={group.props} name={group.name} />
      {group.members.length > 0 && (
        <section>
          <Title>People you know in it</Title>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
            {group.members.map((p) => (
              <li key={p.id} className="max-w-full truncate"><PersonLink id={p.id} className="hover:underline">{p.name}</PersonLink></li>
            ))}
          </ul>
        </section>
      )}
      {group.messages.length > 0 && (
        <section>
          <Title>Messages, newest first</Title>
          <div className="flex flex-col">
            {group.messages.map((m) => (
              <Bubble key={m.id} message={m} from={!m.fromMe && <PersonLink id={m.person.id} className="hover:underline">{m.person.name}</PersonLink>} />
            ))}
          </div>
          {group.messages.length < group.messageCount &&
            (onMore ? <button type="button" onClick={onMore} className={`${LINK} mt-2 text-foreground`}>Show older messages</button> : <Note>{`Only the latest ${MOST} are shown here.`}</Note>)}
        </section>
      )}
    </div>
  )
}
