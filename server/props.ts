import { GraphQLError } from 'graphql'
import type { Db } from './db.ts'

/** What can carry tags and properties, and the table it lives in. */
const TABLES = { PERSON: 'people', INSIGHT: 'insights', NOTE: 'notes', GROUP: 'groups' } as const
export type Taggable = keyof typeof TABLES
export type Props = Record<string, unknown>

export const parseProps = (json: string) => JSON.parse(json) as Props

/** "#Seed Round" -> "seed-round" */
export const toTag = (tag: string) => tag.replace(/^[#\s]+/, '').trim().toLowerCase().replace(/\s+/g, '-')

/** Splits "#private #health" and "private, health", which would otherwise become one odd tag. */
export function toTags(value: unknown) {
  if (!Array.isArray(value) || !value.every((t) => typeof t === 'string')) throw new GraphQLError('"tags" must be a list of strings')
  return [...new Set(value.flatMap((t) => t.split(/,|\s+(?=#)/)).map(toTag).filter(Boolean))]
}

export function tagsOf(props: Props): string[] {
  return Array.isArray(props.tags) ? props.tags.map(String) : []
}

/** Not "private-equity", but "private/health" is, as nested tags are in Obsidian. */
const PRIVATE = String.raw`private(?![\p{L}\p{N}_-])`
const PRIVATE_TAG = new RegExp(`^${PRIVATE}`, 'u')
const PRIVATE_TEXT = new RegExp(`#${PRIVATE}`, 'iu')

export const isPrivateTag = (tag: unknown) => PRIVATE_TAG.test(toTag(String(tag)))
const hasPrivateTag = (props: Props) => [props.tags].flat().some(isPrivateTag)

/** Errs on the side of private: also when "#private" is in the text, or a tag was stored in another spelling. */
export const isPrivate = (note: { title: string; body: string; props: Props }) =>
  // The path is where an imported note is in its app. For kept_private see importNotes. The same rule is note_privacy in migrations/018_ai_notes.sql.
  PRIVATE_TEXT.test(`${note.title}\n${note.body}\n${note.props.path ?? ''}`) || hasPrivateTag(note.props) || note.props.kept_private != null

function checked(change: Props): Props {
  // A "Tags" next to "tags" would look like a tag and not work like one, which matters for "private".
  if (Object.keys(change).some((k) => k !== 'tags' && k.trim().toLowerCase() === 'tags')) throw new GraphQLError('Write "tags" in lower case')
  return change.tags == null ? change : { ...change, tags: toTags(change.tags) }
}
const withoutNull = (props: Props) => Object.fromEntries(Object.entries(props).filter(([, value]) => value !== null))
/** The properties of something new, as setProps would store them. */
export const cleanProps = (props: Props) => withoutNull(checked(props))

/** Replaces the given keys and leaves the rest alone. null removes a key. Returns all of them. */
export function setProps(db: Db, type: Taggable, id: unknown, change: Props) {
  const patch = checked(change)
  const row = db.prepare(`SELECT props FROM ${TABLES[type]} WHERE id = ?`).get(id as string) as { props: string } | undefined
  if (!row) throw new GraphQLError(`No ${type.toLowerCase()} with id ${id}`)
  // Not json_patch: it merges nested objects, so you could never take something out of one.
  const props = withoutNull({ ...parseProps(row.props), ...patch })
  db.prepare(`UPDATE ${TABLES[type]} SET props = ? WHERE id = ?`).run(JSON.stringify(props), id as string)
  // On a person the tag is the same as the switch "Keep away from AI", see ai/access.ts. Taking it off is not: that needs the switch.
  if (type === 'PERSON' && hasPrivateTag(props) && !hasPrivateTag(parseProps(row.props)))
    db.prepare("UPDATE people SET ai_private = 1 WHERE id = ? AND NOT ai_private AND NOT (source = 'manual' AND external_id IS 'me')").run(id as string)
  return props
}
