import { join } from 'node:path'
import { makeDb } from '../device/fixtures.ts'
import { FILE } from './app.ts'

// Made-up pages in the tables that Notion's app uses. Nothing here was copied from a real database.

type Row = Record<string, string | number | null>
type Rich = unknown[]
export const ME = 'user-me'
export const at = (iso: string) => Date.parse(iso)
const MADE = at('2026-01-05T10:00:00Z')

export function block(id: string, type: string, parent: string, title?: Rich | string, more: { content?: string[]; properties?: object; format?: object } & Record<string, unknown> = {}): Row {
  const { content, properties, format, ...columns } = more
  const all = { ...(title !== undefined && { title: typeof title === 'string' ? [[title]] : title }), ...properties }
  return {
    id, type, properties: Object.keys(all).length ? JSON.stringify(all) : null, content: content ? JSON.stringify(content) : null, format: format ? JSON.stringify(format) : null,
    parent_id: parent, parent_table: 'block', alive: 1, collection_id: null, created_time: MADE, last_edited_time: at('2026-02-01T10:00:00Z'), created_by_id: ME, created_by_table: 'notion_user', last_edited_by_id: ME,
    is_template: null, moved_to_trash_time: null, space_id: 'space', meta_user_id: ME, ...columns as Row,
  }
}
export const others = { created_by_id: 'user-ada', last_edited_by_id: 'user-ada' }
export const inSpace = { parent_table: 'space' }
export const inTable = { parent_table: 'collection' }

export type Tables = { block: Row[]; collection?: Row[] }
export const collection = (id: string, name: string, parent: string, schema: Record<string, { name: string; type: string }>, templates: string[] = []): Row =>
  ({ id, name: JSON.stringify([[name]]), schema: JSON.stringify(schema), parent_id: parent, parent_table: 'block', alive: 1, template_pages: JSON.stringify(templates) })

export const appPath = (home: string) => join(home, FILE)
export function makeApp(home: string, { block, collection: collections = [] }: Tables) {
  makeDb(appPath(home), {
    block,
    collection: [collection('unused', 'Unused', 'nowhere', {}), ...collections],
    notion_user: [{ id: ME, name: 'Me Myself', email: 'me@home.example' }, { id: 'user-ada', name: 'Ada Example', email: 'Ada@orbit.example' }],
    space: [{ id: 'space', name: 'Home' }],
    team: [{ id: 'team', name: 'Builders' }],
  })
}
