import { GraphQLError } from 'graphql'
import type { Db } from './db.ts'

/** What can carry tags and properties, and the table it lives in. */
const TABLES = { PERSON: 'people', INSIGHT: 'insights', NOTE: 'notes' } as const
export type Taggable = keyof typeof TABLES
export type Props = Record<string, unknown>

export const parseProps = (json: string) => JSON.parse(json) as Props

/** "#Seed Round" -> "seed-round" */
export const toTag = (tag: unknown) => String(tag).trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')

export function tagsOf(props: Props): string[] {
  return Array.isArray(props.tags) ? props.tags.map(String) : []
}

/** Changes the given keys and leaves the rest alone. null removes a key. Returns all of them. */
export function setProps(db: Db, type: Taggable, id: unknown, change: Props) {
  const patch = { ...change }
  if (patch.tags != null) {
    if (!Array.isArray(patch.tags)) throw new GraphQLError('"tags" must be a list')
    patch.tags = [...new Set(patch.tags.map(toTag).filter(Boolean))]
  }
  const row = db
    .prepare(`UPDATE ${TABLES[type]} SET props = json_patch(props, ?) WHERE id = ? RETURNING props`)
    .get(JSON.stringify(patch), id as string) as { props: string } | undefined
  if (!row) throw new GraphQLError(`No ${type.toLowerCase()} with id ${id}`)
  return parseProps(row.props)
}
