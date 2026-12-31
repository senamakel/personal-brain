import { join } from 'node:path'
import { openCopy, requireColumns } from '../device/snapshot.ts'
import type { ReadOptions, Survey } from '../device/types.ts'
import { hideSecrets } from '../ingest/secrets.ts'
import { inline, link, pageUrl, webAddress, type Block, type Property, type Span } from './blocks.ts'
import { findContacts, type Page } from './pages.ts'

// Notion's Mac app keeps the pages it has shown or downloaded in a SQLite database. That is most of what you
// use, but not everything: a block's list of what is in it can name blocks that are not there.

export const FILE = 'Library/Application Support/Notion/notion.db'
const TABLES = {
  block: ['id', 'type', 'properties', 'content', 'format', 'parent_id', 'parent_table', 'alive', 'collection_id', 'created_time', 'last_edited_time', 'created_by_id', 'created_by_table', 'last_edited_by_id', 'is_template', 'moved_to_trash_time', 'space_id', 'meta_user_id'],
  collection: ['id', 'name', 'schema', 'parent_id', 'parent_table', 'alive', 'template_pages'],
  notion_user: ['id', 'name', 'email'],
  space: ['id', 'name'],
  team: ['id', 'name'],
}

type Row = {
  id: string; type: string; properties: string | null; content: string | null; format: string | null; parent: string | null; parentTable: string | null; alive: number; collection: string | null
  created: number | null; edited: number | null; createdBy: string | null; createdByTable: string | null; editedBy: string | null; template: number | null; trashed: number | null; space: string | null
}
type Collection = { id: string; name: string; schema: Record<string, { name: string; type: string }>; parent: string | null; parentTable: string | null; alive: number }
type User = { name: string | null; email: string | null }

const json = (text: string | null): any => {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const list = (text: string | null): string[] => {
  const ids = json(text)
  return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
}

type Moment = { start_date?: string; start_time?: string; end_date?: string; end_time?: string }
const moment = (d: Moment) => [[d.start_date, d.start_time], [d.end_date, d.end_time]].map((p) => p.filter(Boolean).join(' ')).filter(Boolean).join(' to ')

const HEADINGS: Record<string, number> = { header: 1, sub_header: 2, sub_sub_header: 3, header_4: 4 }
/** Pages of their own, which are only linked where they are */
const PAGES = new Set(['page', 'meeting_note_page'])
/** Notion's own controls, without any text of yours */
const NOTHING = new Set(['table_of_contents', 'button', 'breadcrumb', 'copy_indicator', 'form', 'personal_home_page', 'custom_block'])
/** Filled in by Notion itself, so they say nothing. Formulas and sums are not stored. */
const AUTOMATIC = new Set(['title', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'last_visited_time', 'auto_increment_id', 'button', 'formula', 'rollup'])

export type App = {
  pages: Page[]
  /** Ids of the pages left out as trash or as templates */
  gone: Set<string>
  /** Those of them in the trash. This copy can be older than what the API says. */
  trashed: Set<string>
  skipped: Record<string, number>
  /** Your user ids and email addresses */
  me: Set<string>
  own: Set<string>
  /** Names of the workspaces by their ids */
  workspaces: Map<string, string>
}

export function readApp(options: Pick<ReadOptions, 'home' | 'dir'>): App {
  const { db, close } = openCopy(join(options.home, FILE), options)
  try {
    requireColumns(db, 'Notion', TABLES)
    const rows = new Map((db.prepare(
      `SELECT id, type, properties, content, format, parent_id AS parent, parent_table AS parentTable, alive, collection_id AS collection, created_time AS created, last_edited_time AS edited,
         created_by_id AS createdBy, created_by_table AS createdByTable, last_edited_by_id AS editedBy, is_template AS template, moved_to_trash_time AS trashed, space_id AS space FROM block`,
    ).all() as Row[]).map((r) => [r.id, r]))
    const users = new Map((db.prepare('SELECT id, name, email FROM notion_user').all() as (User & { id: string })[]).map((u) => [u.id, u]))
    const named = (table: 'space' | 'team') => new Map((db.prepare(`SELECT id, name FROM ${table}`).all() as { id: string; name: string | null }[]).map((r) => [r.id, r.name?.trim() ?? '']))
    const [spaces, teams] = [named('space'), named('team')]
    // Whoever is signed in on this Mac.
    const me = new Set((db.prepare('SELECT DISTINCT meta_user_id AS id FROM block WHERE meta_user_id IS NOT NULL').all() as { id: string }[]).map((r) => r.id))
    const own = new Set([...me].flatMap((id) => users.get(id)?.email?.toLowerCase() ?? []))
    const templates = new Set<string>()
    const collections = new Map((db.prepare('SELECT id, name, schema, parent_id AS parent, parent_table AS parentTable, alive, template_pages AS templates FROM collection').all() as any[]).map((c): [string, Collection] => {
      list(c.templates).forEach((id) => templates.add(id))
      return [c.id, { ...c, name: plain(json(c.name)), schema: json(c.schema) ?? {} }]
    }))

    /** Text without marks, for titles. */
    function plain(value: unknown) {
      return spans(value).map((s) => s.text).join('').replace(/\s+/g, ' ').trim()
    }
    function titleOf(id: string) {
      const row = rows.get(id)
      if (!row) return ''
      const database = collectionOf(row)
      return plain(json(row.properties)?.title) || (database && collections.get(database)?.name) || ''
    }
    function collectionOf(row: Row): string | undefined {
      return row.collection ?? json(row.format)?.collection_pointer?.id
    }

    /**
     * Notion's rich text: a list of [text, marks]. Mentions are a single sign with a mark that says what of.
     * Emails of the people mentioned go into `people`.
     */
    function spans(value: unknown, people?: Set<string>, page?: string): Span[] {
      if (!Array.isArray(value)) return []
      return value.flatMap((part): Span[] => {
        if (!Array.isArray(part) || typeof part[0] !== 'string') return []
        const marks = new Map<string, any>((Array.isArray(part[1]) ? part[1] : []).filter(Array.isArray).map((m: any[]) => [m[0], m[1]]))
        if (part[0] === '‣' && marks.size) {
          if (marks.has('u')) {
            const user = users.get(marks.get('u'))
            if (user?.email && !me.has(marks.get('u'))) people?.add(user.email)
            return [{ text: `@${user?.name?.trim() || 'someone'}` }]
          }
          if (marks.has('p')) return [{ text: titleOf(marks.get('p')) || 'a page', href: pageUrl(String(marks.get('p'))) }]
          if (marks.has('d')) return [{ text: moment(marks.get('d') ?? {}) }]
          const other = marks.get('lm') ?? marks.get('plc')
          if (other) return [{ text: String(other.title || other.name || other.href || ''), href: webAddress(other.href) }]
          if (marks.has('eoi')) return [external(rows.get(marks.get('eoi')))]
          return []
        }
        if (marks.has('e')) return [{ text: `$${marks.get('e')}$` }]
        return [{ text: part[0], bold: marks.has('b'), italic: marks.has('i'), strike: marks.has('s'), code: marks.has('c'), href: webAddress(marks.get('a'), page) }]
      }).filter((s) => s.text)
    }
    /** Something from another service, such as an issue on GitHub. */
    function external(row?: Row): Span {
      const href = webAddress(json(row?.format ?? null)?.original_url)
      return { text: href ?? '', href }
    }

    /** Null while it is a page you can still open, otherwise why it is left out. */
    const states = new Map<string, 'trash' | 'template' | null>()
    function state(id: string, table: string | null, depth = 0): 'trash' | 'template' | null {
      const known = states.get(id)
      if (known !== undefined) return known
      states.set(id, null) // against loops
      const found = table === 'collection' ? collections.get(id) : table === 'block' ? rows.get(id) : undefined
      let out: 'trash' | 'template' | null = null
      if (found) {
        if (!found.alive || ('trashed' in found && found.trashed)) out = 'trash'
        else if (('template' in found && found.template) || templates.has(id)) out = 'template'
        else if (found.parent && depth < 200) out = state(found.parent, found.parentTable, depth + 1)
      }
      states.set(id, out)
      return out
    }

    const manySpaces = new Set([...rows.values()].filter((r) => r.type === 'page' && me.has(r.createdBy ?? '')).map((r) => r.space)).size > 1
    function pathOf(row: Row) {
      const path: string[] = []
      let [id, table] = [row.parent, row.parentTable]
      for (let steps = 0; id && steps < 200; steps++) {
        const found: Row | Collection | undefined = table === 'collection' ? collections.get(id) : table === 'block' ? rows.get(id) : undefined
        if (!found) {
          if (table === 'team') path.unshift(teams.get(id) ?? '')
          break
        }
        const title = 'schema' in found ? found.name : PAGES.has(found.type) ? titleOf(found.id) : ''
        // A database on a page of its own has the same name as that page.
        if (title && title !== path[0]) path.unshift(title)
        ;[id, table] = [found.parent, found.parentTable]
      }
      if (manySpaces && row.space) path.unshift(spaces.get(row.space) ?? '')
      return path.map((p) => hideSecrets(p.replace(/\s+/g, ' ').trim()).slice(0, 100)).filter(Boolean)
    }

    const skipped: Record<string, number> = {}
    const skip = (why: string) => void (skipped[why] = (skipped[why] ?? 0) + 1)

    /** What is on one page. Pages inside of it are only linked. */
    function read(page: Row) {
      const people = new Set<string>()
      const result = { partial: false, mine: me.has(page.createdBy ?? '') || me.has(page.editedBy ?? '') }
      const open = new Set<string>()
      const text = (row: Row, key = 'title') => inline(spans(json(row.properties)?.[key], people, page.id))
      const inside = (ids: string[]): Block[] => ids.flatMap((id) => {
        const row = rows.get(id)
        if (!row) {
          result.partial = true
          return []
        }
        // The same synced block can be in itself.
        if (!row.alive || open.has(id)) return []
        open.add(id)
        if (me.has(row.createdBy ?? '') || me.has(row.editedBy ?? '')) result.mine = true
        const out = convert(row)
        open.delete(id)
        return out
      })
      function convert(row: Row): Block[] {
        const { type } = row
        const format = json(row.format) ?? {}
        const children = () => inside(list(row.content))
        const line = (words: string): Block[] => (words ? [{ kind: 'text', text: words }] : [])
        if (HEADINGS[type]) return [{ kind: 'heading', level: HEADINGS[type], text: text(row), children: children() }]
        if (NOTHING.has(type)) return []
        if (PAGES.has(type)) return line(link(titleOf(row.id) || 'Untitled', pageUrl(row.id)))
        switch (type) {
          case 'text': return [{ kind: 'text', text: text(row), children: children() }]
          case 'bulleted_list': return [{ kind: 'bullet', text: text(row), children: children() }]
          case 'numbered_list': return [{ kind: 'number', text: text(row), start: Number(format.list_start_index) || undefined, children: children() }]
          case 'toggle': return [{ kind: 'toggle', text: text(row), children: children() }]
          case 'to_do': return [{ kind: 'todo', text: text(row), done: json(row.properties)?.checked?.[0]?.[0] === 'Yes', children: children() }]
          case 'quote': return [{ kind: 'quote', text: text(row), children: children() }]
          case 'callout': {
            const icon = typeof format.page_icon === 'string' && /^\p{Extended_Pictographic}/u.test(format.page_icon) ? `${format.page_icon} ` : ''
            const own = text(row)
            const below = children()
            const [first] = below
            if (own || !icon || first?.kind !== 'text') return [{ kind: 'quote', text: (icon + own).trim(), children: below }]
            return [{ kind: 'quote', text: '', children: [{ ...first, text: icon + first.text }, ...below.slice(1)] }]
          }
          case 'code': return [{ kind: 'code', text: spans(json(row.properties)?.title).map((s) => s.text).join(''), language: plain(json(row.properties)?.language) }]
          case 'equation': return line(plain(json(row.properties)?.title) && `$${plain(json(row.properties)?.title)}$`)
          case 'divider': return [{ kind: 'divider' }]
          case 'table': {
            const lines = list(row.content).flatMap((id) => {
              const found = rows.get(id)
              if (!found) result.partial = true
              return found?.alive ? [found] : []
            })
            const order: string[] = Array.isArray(format.table_block_column_order) ? format.table_block_column_order : [...new Set(lines.flatMap((l) => Object.keys(json(l.properties) ?? {})))]
            return [{ kind: 'table', header: format.table_block_column_header === true, rows: lines.map((l) => order.map((key) => text(l, key))) }]
          }
          case 'collection_view': case 'collection_view_page': return line(link(titleOf(row.id) || 'Database', pageUrl(row.id)))
          case 'alias': case 'link_to_page': {
            const id = format.alias_pointer?.id
            return id ? line(link(titleOf(id) || 'a page', pageUrl(id))) : []
          }
          // The text is somewhere else, and shown here too.
          case 'transclusion_reference': return inside([format.transclusion_reference_pointer?.id].filter(Boolean))
          case 'external_object_instance': return line(external(row).text)
          // Word for word what everybody said is long, and not something you wrote.
          case 'transcription': {
            const spoken = format.transcription_transcript_id
            if (spoken && rows.get(spoken)?.content) skip('transcript of a meeting (its notes and summary are kept)')
            return [{ kind: 'heading', level: 3, text: text(row) || 'Meeting', children: inside(list(row.content).filter((id) => id !== spoken)) }]
          }
          default: {
            // Pictures, files, bookmarks, embeds, and whatever is new.
            const p = json(row.properties) ?? {}
            const caption = [text(row, 'title'), text(row, 'caption'), text(row, 'description')].filter(Boolean).join(', ')
            const href = webAddress(plain(p.link) || plain(p.source))
            if (type === 'image') return [...line(`[picture${caption && `: ${caption.replace(/[[\]]/g, '')}`}]`), ...children()]
            // A file in Notion can only be opened there.
            const mine = !href || /amazonaws\.com|notion\.so\/|notionusercontent/.test(href)
            const words = mine ? caption && `[${type.replaceAll('_', ' ')}: ${caption.replace(/[[\]]/g, '')}]` : link(caption, href)
            return [...line(['column', 'column_list', 'tab', 'transclusion_container'].includes(type) ? caption : words), { kind: 'group', children: children() }]
          }
        }
      }
      const blocks = inside(list(page.content))
      return { ...result, blocks, people }
    }

    function propertiesOf(row: Row, people: Set<string>) {
      const schema = row.parentTable === 'collection' ? collections.get(row.parent!)?.schema : undefined
      const values = json(row.properties) ?? {}
      return Object.entries(schema ?? {}).flatMap(([key, { name, type }]): (Property & { type: string })[] => {
        if (AUTOMATIC.has(type) || values[key] === undefined) return []
        // Names of files, without the address they are stored at.
        const text = type === 'file' ? plain(values[key]) : type === 'multi_select' ? plain(values[key]).split(',').join(', ') : inline(spans(values[key], people, row.id))
        return text.trim() ? [{ name: String(name ?? key), type, text }] : []
      })
    }

    const pages: Page[] = []
    const [gone, trashed] = [new Set<string>(), new Set<string>()]
    const lists = new Map<string, { id: string; name: string; properties: (Property & { type: string })[] }[]>()
    for (const row of rows.values()) {
      if (!PAGES.has(row.type)) continue
      const why = state(row.id, 'block')
      if (why) {
        gone.add(row.id)
        if (why === 'trash') trashed.add(row.id)
        skip(why === 'trash' ? 'page in the trash' : 'template')
        continue
      }
      const { people, ...content } = read(row)
      const properties = propertiesOf(row, people)
      const title = titleOf(row.id)
      const database = row.parentTable === 'collection' ? row.parent! : undefined
      if (database) lists.set(database, [...(lists.get(database) ?? []), { id: row.id, name: title, properties }])
      pages.push({
        id: row.id, ...(row.space && { workspace: row.space }), title, path: pathOf(row), createdAt: row.created ?? row.edited ?? 0, editedAt: row.edited ?? row.created ?? 0, byBot: row.createdByTable === 'bot', database,
        properties: properties.map(({ name, text }) => ({ name, text })), ...content, people: [...people],
      })
    }
    const contacts = new Map([...lists.values()].flatMap((l) => [...findContacts(l)]))
    for (const p of pages) if (contacts.has(p.id)) p.contact = contacts.get(p.id)
    return { pages, gone, trashed, skipped, me, own, workspaces: spaces }
  } finally {
    close()
  }
}

export function surveyApp(options: ReadOptions): Survey {
  const { db, close } = openCopy(join(options.home, FILE), options)
  try {
    requireColumns(db, 'Notion', TABLES)
    const { n, mine, first, last } = db.prepare(
      "SELECT count(*) AS n, sum(created_by_id = meta_user_id OR last_edited_by_id = meta_user_id) AS mine, min(last_edited_time) AS first, max(last_edited_time) AS last FROM block WHERE type = 'page' AND alive = 1",
    ).get() as { n: number; mine: number | null; first: number; last: number }
    return { items: `${n} pages, ${mine ?? 0} by you`, ...(n && { first: new Date(first).toISOString(), last: new Date(last).toISOString() }), remark: 'only what the app has loaded' }
  } finally {
    close()
  }
}
