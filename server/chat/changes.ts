import { GraphQLError } from 'graphql'
import { transaction, type Db } from '../db.ts'
import { rebuild } from '../documents/build.ts'
import { insertNote } from '../notes.ts'
import { isPrivateTag, parseProps, setProps, tagsOf, toTags } from '../props.ts'

/** What the agent can suggest. It only ever stores a suggestion; `decide` is the one place that carries it out. */
export type Change =
  | { kind: 'add_note'; args: { kind: 'task' | 'goal' | 'note'; title: string; body: string; tags: string[] } }
  | { kind: 'tag_people'; args: { person_ids: number[]; tags: string[] } }
  | { kind: 'set_insight_status'; args: { insight_id: number; status: 'done' | 'dismissed' } }
export type ShownChange = { id: number; kind: Change['kind']; title: string; details: string[]; people: { id: number; name: string }[]; status: string; note: string | null }
type Row = { id: number; kind: Change['kind']; args: string; status: string; note: string | null }

const parse = (row: Row) => ({ kind: row.kind, args: JSON.parse(row.args) }) as Change
const peopleOf = (db: Db, ids: number[]) =>
  db
    .prepare("SELECT id, name, role, company FROM people WHERE id IN (SELECT value FROM json_each(?)) AND NOT (source = 'manual' AND external_id IS 'me') ORDER BY name")
    .all(JSON.stringify(ids)) as { id: number; name: string; role: string | null; company: string | null }[]
const hashes = (tags: string[]) => toTags(tags).map((t) => `#${t}`).join(' ')
const insightTitle = (db: Db, id: number) => (db.prepare('SELECT title FROM insights WHERE id = ?').get(id) as { title: string } | undefined)?.title

/** Stores a suggestion, after checking that it could be carried out. `visible` is what the agent may see. */
export function propose(db: Db, messageId: number, change: Change, visible = db) {
  // Split and spelled as they will be stored. Otherwise "friend, private" is one harmless tag here and two once you confirm it.
  const { kind, args } = ('tags' in change.args ? { ...change, args: { ...change.args, tags: toTags(change.args.tags) } } : change) as Change
  if (kind === 'add_note' && !args.title.trim()) throw new Error('A note needs a title')
  if (kind === 'tag_people') {
    if (peopleOf(visible, args.person_ids).length !== new Set(args.person_ids).size) throw new Error('One of these person_ids does not exist')
    if (!args.tags.length) throw new Error('Give at least one tag')
    if (args.tags.some(isPrivateTag)) throw new Error('Who is kept away from AI is only for the user to decide, in the dashboard. Tell them about the switch in the person panel.')
  }
  if (kind === 'set_insight_status' && insightTitle(visible, args.insight_id) === undefined) throw new Error('No such insight')
  const { lastInsertRowid } = db.prepare('INSERT INTO chat_changes (message_id, kind, args) VALUES (?, ?, ?)').run(messageId, kind, JSON.stringify(args))
  return Number(lastInsertRowid)
}

/** What you see before you confirm. Made here from what would be written, never from the model's own description of it. */
export function showChange(db: Db, id: number): ShownChange | null {
  const row = db.prepare('SELECT id, kind, args, status, note FROM chat_changes WHERE id = ?').get(id) as Row | undefined
  if (!row) return null
  const change = parse(row)
  const shown = { id: row.id, kind: row.kind, status: row.status, note: row.note, people: [] }
  if (change.kind === 'add_note') {
    const { kind, title, body, tags } = change.args
    return { ...shown, title: `Add a ${kind} to My world`, details: [title, body, hashes(tags)].filter(Boolean) }
  }
  if (change.kind === 'tag_people') {
    const people = peopleOf(db, change.args.person_ids).map(({ id, name }) => ({ id, name }))
    return { ...shown, title: `Tag ${people.length === 1 ? people[0].name : `${people.length} people`}`, details: [hashes(change.args.tags)], people }
  }
  const { insight_id, status } = change.args
  return { ...shown, title: status === 'done' ? 'Mark an insight as done' : 'Dismiss an insight', details: [insightTitle(db, insight_id) ?? 'This insight is gone.'] }
}

function apply(db: Db, change: Change) {
  if (change.kind === 'add_note') {
    const { kind, title, body, tags } = change.args
    rebuild(db, 'NOTE', insertNote(db, { kind, title: title.trim(), body, props: { tags } }))
  } else if (change.kind === 'tag_people') {
    // One that was stored before suggestions were split.
    if (toTags(change.args.tags).some(isPrivateTag)) throw new Error('Who is kept away from AI is for you to decide, with the switch in the panel of a person.')
    const propsOf = db.prepare('SELECT props FROM people WHERE id = ?')
    for (const id of change.args.person_ids) {
      const row = propsOf.get(id) as { props: string } | undefined
      if (!row) throw new Error('One of these people no longer exists')
      setProps(db, 'PERSON', id, { tags: [...tagsOf(parseProps(row.props)), ...change.args.tags] })
      rebuild(db, 'PERSON', id)
    }
  } else {
    setProps(db, 'INSIGHT', change.args.insight_id, { status: change.args.status })
    rebuild(db, 'INSIGHT', change.args.insight_id)
  }
}

/** Your answer to one suggestion. It counts once, and carries out exactly what was stored. */
export function decide(db: Db, id: number, confirm: boolean) {
  const answer = (status: string, note: string | null = null) =>
    db.prepare("UPDATE chat_changes SET status = ?, note = ? WHERE id = ? AND status = 'pending' RETURNING id, kind, args, status, note").get(status, note, id) as Row | undefined
  try {
    transaction(db, () => {
      const row = answer(confirm ? 'confirmed' : 'declined')
      if (!row) throw new GraphQLError('This was already answered, or the conversation is gone')
      if (confirm) apply(db, parse(row))
    })
  } catch (err) {
    if (err instanceof GraphQLError && err.message.startsWith('This was already')) throw err
    // Everything was rolled back.
    answer('failed', err instanceof Error ? err.message : String(err))
  }
  return showChange(db, id)
}
