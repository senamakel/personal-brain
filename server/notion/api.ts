import { setTimeout as sleep } from 'node:timers/promises'
import { DeviceError } from '../device/snapshot.ts'
import { hideSecrets } from '../ingest/secrets.ts'
import { inline, link, pageUrl, webAddress, type Block, type Property, type Span } from './blocks.ts'
import { findContacts, type Page } from './pages.ts'

// Notion's official API, with a token you create. It only ever reads, and only sees pages you share with it.

const HOST = 'https://api.notion.com'
const VERSION = '2026-03-11'
/** Notion allows about three requests a second. */
const PAUSE_MS = 340
const TRIES = 5

type Row = Record<string, any>
export type Options = { token: string; host?: string; pause?: number; onProgress?: (done: number, total: number) => void }

/** The integration may not see it. */
class Missing extends Error {}
/** Asked for one thing, Notion refused, or could not be reached after several tries. */
class Failed extends DeviceError {
  /** Asking again would end the same way */
  refused: boolean
  constructor(message: string, refused: boolean) {
    super(message)
    this.refused = refused
  }
}
/** After so many failures in a row it isn't about single pages any more. */
const TROUBLES = 3
/** How many of a property's values may come with a page. Beyond that they have to be asked for. */
const VALUES = 25
/** What stands for a block that the API can't show. The page still counts as complete, or it would never be updated again. */
const UNSEEN = '[something that only Notion can show]'

function client({ token, host = HOST, pause = PAUSE_MS }: Options) {
  let next = 0
  let requests = 0
  async function ask(path: string, body?: object): Promise<Row> {
    for (let attempt = 1; ; attempt++) {
      const wait = next - Date.now()
      next = Math.max(next, Date.now()) + pause
      if (wait > 0) await sleep(wait)
      requests++
      let response: Response | undefined
      try {
        response = await fetch(`${host}/v1/${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { authorization: `Bearer ${token}`, 'notion-version': VERSION, ...(body && { 'content-type': 'application/json' }) },
          ...(body && { body: JSON.stringify(body) }),
          // A redirect could carry the token somewhere else.
          redirect: 'error', signal: AbortSignal.timeout(60_000),
        })
        if (response.ok) return await response.json() as Row
      } catch {
        response = undefined
      }
      // What Notion answers can quote your pages, so only the number is ever shown.
      if (response?.status === 401) throw new DeviceError('Notion does not accept the NOTION_TOKEN. Copy it again from the integration\'s page.')
      if (response?.status === 403 || response?.status === 404) throw new Missing()
      const again = !response || response.status === 429 || response.status >= 500
      if (!again || attempt === TRIES) throw new Failed(response ? `Notion answered with error ${response.status}. Try again later.` : 'Notion could not be reached. Check your connection and try again.', !again)
      const seconds = Number(response?.headers.get('retry-after'))
      await sleep(seconds > 0 ? Math.min(seconds, 120) * 1000 : pause * 2 ** attempt)
    }
  }
  /** Every page of a list. */
  async function all(path: string, body?: object) {
    const out: Row[] = []
    for (let cursor: string | undefined; ; ) {
      const page = body
        ? await ask(path, { ...body, page_size: 100, ...(cursor && { start_cursor: cursor }) })
        : await ask(`${path}?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`)
      out.push(...(page.results ?? []))
      if (!page.has_more || !page.next_cursor || page.next_cursor === cursor) return out
      cursor = page.next_cursor
    }
  }
  return { ask, all, requests: () => requests }
}

const LISTS: Record<string, 'bullet' | 'number' | 'toggle' | 'quote' | 'text'> = { bulleted_list_item: 'bullet', numbered_list_item: 'number', toggle: 'toggle', quote: 'quote', paragraph: 'text' }
const HEADING = /^heading_(\d)$/
const NOTHING = new Set(['table_of_contents', 'breadcrumb', 'template', 'custom_block', 'custom_page', 'button'])
/** Filled in by Notion itself, so they say nothing. */
const AUTOMATIC = new Set(['title', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id', 'button', 'verification'])

type Me = { ids: Set<string>; own: Set<string> }
type People = Map<string, { name: string; email?: string }>

const date = (d?: Row | null) => (d ? [d.start, d.end].filter(Boolean).map((t: string) => t.replace('T', ' ').replace(/:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?$/, '')).join(' to ') : '')

function reader(users: People, me: Me) {
  const person = (user: Row | undefined, found?: Set<string>) => {
    const known = users.get(user?.id)
    const email = user?.person?.email ?? known?.email
    if (email && !me.ids.has(user!.id)) found?.add(email)
    return user?.name ?? known?.name ?? 'someone'
  }
  function spans(parts: unknown, found?: Set<string>, page?: string): Span[] {
    if (!Array.isArray(parts)) return []
    return parts.map((r: Row): Span => {
      if (r.type === 'equation') return { text: `$${r.equation?.expression ?? r.plain_text}$` }
      if (r.type === 'mention') {
        const m = r.mention ?? {}
        if (m.type === 'user') return { text: `@${person(m.user, found)}` }
        if (m.type === 'date') return { text: date(m.date) }
        const id = m.page?.id ?? m.database?.id ?? m.data_source?.id
        if (id) return { text: r.plain_text || 'a page', href: pageUrl(id) }
        return { text: r.plain_text ?? '', href: webAddress(r.href) }
      }
      const a = r.annotations ?? {}
      return { text: r.plain_text ?? '', bold: !!a.bold, italic: !!a.italic, strike: !!a.strikethrough, code: !!a.code, href: webAddress(r.href, page) }
    }).filter((s) => s.text)
  }
  const plain = (parts: unknown) => spans(parts).map((s) => s.text).join('').replace(/\s+/g, ' ').trim()

  function value(p: Row, found: Set<string>, titles: Map<string, string>): string {
    const v = p[p.type]
    if (v === null || v === undefined) return ''
    switch (p.type) {
      case 'rich_text': return inline(spans(v, found))
      case 'title': return plain(v)
      case 'select': case 'status': return v.name ?? ''
      case 'multi_select': return v.map((o: Row) => o.name).join(', ')
      case 'people': return v.map((u: Row) => `@${person(u, found)}`).join(', ')
      case 'files': return v.map((f: Row) => f.name).join(', ')
      case 'relation': return v.map((r: Row) => link(titles.get(r.id) ?? 'a page', pageUrl(r.id))).join(', ')
      case 'date': return date(v)
      case 'checkbox': return v ? 'Yes' : 'No'
      case 'formula': return v.type === 'date' ? date(v.date) : String(v[v.type] ?? '')
      case 'rollup': return v.type === 'array' ? v.array.map((x: Row) => value(x, found, titles)).filter(Boolean).join(', ') : v.type === 'date' ? date(v.date) : String(v[v.type] ?? '')
      case 'place': return v.name ?? v.address ?? ''
      default: return ['string', 'number', 'boolean'].includes(typeof v) ? String(v) : ''
    }
  }
  return { spans, plain, value }
}

export type Fetched = { pages: Page[]; own: Set<string>; skipped: Record<string, number>; requests: number; /** Pages that had to be downloaded */ asked: number; reused: number; /** Pages the app thought were in the trash, and that are not */ restored: number; /** Why it ended early, and how many pages were not read */ stopped?: { why: string; left: number }; workspaces: Map<string, string> }

/**
 * Everything the token can see. `local` is what the app on this Mac has: a page that is complete there and not
 * older is not downloaded again, which is most of the requests.
 */
export async function fetchPages(
  options: Options,
  who: { ids?: Iterable<string>; email?: string; shared?: boolean; since?: string },
  local: { pages: Page[]; gone: Set<string>; trashed?: Set<string> } = { pages: [], gone: new Set() },
): Promise<Fetched> {
  const api = client(options)
  const skipped: Record<string, number> = {}
  const skip = (why: string) => void (skipped[why] = (skipped[why] ?? 0) + 1)

  // A token is for one workspace.
  let workspace: string | undefined
  const workspaces = new Map<string, string>()
  try {
    const { bot } = await api.ask('users/me')
    if (typeof bot?.workspace_id === 'string') workspaces.set(workspace = bot.workspace_id as string, bot.workspace_name ?? '')
  } catch (err) {
    if (!(err instanceof Missing)) throw err
  }
  let everyone: Row[] = []
  try {
    everyone = await api.all('users')
  } catch (err) {
    // The integration may not be allowed to see people. Then mentions have no email address.
    if (!(err instanceof Missing)) throw err
  }
  const users: People = new Map(everyone.map((u) => [u.id, { name: u.name ?? 'someone', email: u.person?.email?.toLowerCase() }]))
  const email = who.email?.toLowerCase()
  const ids = new Set([...(who.ids ?? []), ...[...users].flatMap(([id, u]) => (email && u.email === email ? [id] : []))])
  if (!ids.size && !who.shared) throw new DeviceError('Which pages are yours? Add --me with the email address you use in Notion, and allow the integration to read user information with email addresses. Or use --shared for all pages.')
  const me: Me = { ids, own: new Set([...(email ? [email] : []), ...[...ids].flatMap((id) => users.get(id)?.email ?? [])]) }
  const { spans, plain, value } = reader(users, me)
  const bots = new Set(everyone.filter((u) => u.type === 'bot').map((u) => u.id))

  const sort = { timestamp: 'last_edited_time', direction: 'descending' }
  const search = (value: string) => api.all('search', { filter: { property: 'object', value }, sort }).catch((err) => {
    throw err instanceof Missing ? new DeviceError('Your integration may not read pages. Open its settings in Notion, and under Capabilities allow "Read content".') : err
  })
  const found = new Map((await search('page')).filter((p) => p.object === 'page').map((p) => [p.id as string, p]))
  const sources = new Map((await search('data_source')).filter((d) => d.object === 'data_source').map((d) => [d.id as string, d]))
  if (!found.size) throw new DeviceError('Your integration can\'t see any page yet. In Notion, open a page, then "..." > Connections, and add it. That includes the pages inside.')

  const titleOf = (p: Row) => plain((Object.values(p.properties ?? {}).find((x: any) => x.type === 'title') as Row | undefined)?.title)
  const titles = new Map([...found].map(([id, p]) => [id, titleOf(p)]))
  function pathOf(page: Row) {
    const path: string[] = []
    let parent: Row | undefined = page.parent
    for (let steps = 0; parent && steps < 200; steps++) {
      const source: Row | undefined = parent.type === 'data_source_id' ? sources.get(parent.data_source_id) : undefined
      const above: Row | undefined = parent.type === 'page_id' ? found.get(parent.page_id) : undefined
      const title = source ? plain(source.title) : above ? titleOf(above) : ''
      if (title && title !== path[0]) path.unshift(title)
      parent = source ? source.database_parent : above?.parent
    }
    return path.map((p) => hideSecrets(p).slice(0, 100))
  }

  let troubles = 0
  /** One thing that can't be read is no reason to lose everything else. Undefined if it can't. */
  async function attempt(path: string): Promise<Row[] | undefined> {
    try {
      const rows = await api.all(path)
      troubles = 0
      return rows
    } catch (err) {
      if (!(err instanceof Missing) && !(err instanceof Failed)) throw err
      if (err instanceof Missing || err.refused) troubles = 0
      else if (++troubles === TROUBLES) throw err
    }
  }

  /** The blocks inside of a block or page, with everything below them. */
  async function blocksOf(id: string, state: { partial: boolean; people: Set<string>; page: string }, open = new Set<string>()): Promise<Block[]> {
    if (open.has(id) || open.size > 30) return []
    const within = new Set(open).add(id)
    const rows = await attempt(`blocks/${encodeURIComponent(id)}/children`)
    if (!rows) {
      state.partial = true
      return []
    }
    const out: Block[] = []
    for (const b of rows) {
      if (b.in_trash || b.archived) continue
      const type = String(b.type)
      const v: Row = b[type] ?? {}
      const text = inline(spans(v.rich_text, state.people, state.page))
      const children = async () => (b.has_children ? blocksOf(b.id, state, within) : [])
      const line = (words: string) => void (words && out.push({ kind: 'text', text: words }))
      const heading = type.match(HEADING)
      if (heading) out.push({ kind: 'heading', level: Number(heading[1]), text, children: await children() })
      else if (LISTS[type]) out.push({ kind: LISTS[type], text, start: v.list_start_index, children: await children() })
      else if (type === 'to_do') out.push({ kind: 'todo', text, done: v.checked === true, children: await children() })
      else if (type === 'callout') out.push({ kind: 'quote', text: [v.icon?.type === 'emoji' && v.icon.emoji, text].filter(Boolean).join(' '), children: await children() })
      else if (type === 'code') out.push({ kind: 'code', text: spans(v.rich_text).map((s) => s.text).join(''), language: v.language })
      else if (type === 'equation') line(v.expression && `$${v.expression}$`)
      else if (type === 'divider') out.push({ kind: 'divider' })
      else if (type === 'table') {
        const lines = b.has_children ? await attempt(`blocks/${b.id}/children`) : []
        if (lines) out.push({ kind: 'table', header: v.has_column_header === true, rows: lines.map((l) => (l.table_row?.cells ?? []).map((c: unknown) => inline(spans(c, state.people, state.page)))) })
        else state.partial = true
      } else if (type === 'child_page' || type === 'child_database') line(link(v.title || 'Untitled', pageUrl(b.id)))
      else if (type === 'link_to_page') {
        const id = v.page_id ?? v.database_id
        if (id) line(link(titles.get(id) || 'a page', pageUrl(id)))
      } else if (type === 'synced_block') out.push({ kind: 'group', children: v.synced_from?.block_id ? await blocksOf(v.synced_from.block_id, state, within) : await children() })
      else if (type === 'meeting_notes' || type === 'transcription') {
        const parts: Block[] = []
        for (const part of [v.children?.summary_block_id, v.children?.notes_block_id]) if (part) parts.push(...await blocksOf(part, state, within))
        if (v.children?.transcript_block_id) skip('transcript of a meeting (its notes and summary are kept)')
        out.push({ kind: 'heading', level: 3, text: plain(v.title) || 'Meeting', children: parts })
      } else if (type === 'unsupported') line(UNSEEN)
      else if (!NOTHING.has(type)) {
        const caption = [v.name, inline(spans(v.caption, state.people))].filter(Boolean).join(', ').replace(/[[\]]/g, '')
        // The address of a file in Notion stops working after an hour, and until then anybody could open it.
        const href = webAddress(v.url ?? v.external?.url)
        if (type === 'image') line(`[picture${caption && `: ${caption}`}]`)
        else if (href) line(link(caption, href))
        else if (caption) line(`[${type}: ${caption}]`)
        out.push({ kind: 'group', children: await children() })
      }
    }
    return out
  }

  const here = new Map(local.pages.map((p) => [p.id, p]))
  const pages = new Map<string, Page>(here)
  const wanted: Page[] = []
  const lists = new Map<string, { id: string; name: string; properties: (Property & { type: string })[] }[]>()
  let [reused, restored] = [0, 0]
  for (const [id, row] of found) {
    // The app's copy can be from before somebody took it out of the trash.
    const back = local.trashed?.has(id) && !row.in_trash && !row.archived
    const gone = local.gone.has(id) && !back
    if (row.in_trash || row.archived) { if (!gone) skip('page in the trash'); pages.delete(id); continue }
    if (back) restored++
    if (row.is_template || gone) { if (!gone) skip('template'); continue }
    const old = here.get(id)
    const editedAt = Date.parse(row.last_edited_time)
    const people = new Set<string>()
    const properties = Object.entries(row.properties ?? {}).flatMap(([name, p]: [string, any]) => {
      const text = AUTOMATIC.has(p.type) ? '' : value(p, people, titles)
      return text.trim() && !(p.type === 'checkbox' && text === 'No') ? [{ name, type: p.type as string, text }] : []
    })
    const page: Page = {
      id, ...((old?.workspace ?? workspace) && { workspace: old?.workspace ?? workspace }), title: titleOf(row), path: old?.path.length ? old.path : pathOf(row), createdAt: Date.parse(row.created_time), editedAt,
      mine: (old?.mine ?? false) || ids.has(row.created_by?.id) || ids.has(row.last_edited_by?.id), byBot: bots.has(row.created_by?.id),
      database: row.parent?.type === 'data_source_id' ? row.parent.data_source_id : undefined, properties: properties.map(({ name, text }) => ({ name, text })), blocks: [], partial: false, people: [...people],
    }
    if (page.database) lists.set(page.database, [...(lists.get(page.database) ?? []), { id, name: page.title, properties }])
    // The API only knows the minute.
    if (old && !old.partial && Math.floor(old.editedAt / 60_000) >= Math.floor(editedAt / 60_000)) { reused++; continue }
    pages.set(id, page)
    // Not worth a request: it will be left out anyway, and counted as that.
    if ((!page.mine && !who.shared) || (who.since && new Date(editedAt).toISOString() < who.since)) { page.partial = true; continue }
    wanted.push(page)
  }

  /** Values of a property that were left out of the page, because there are many. */
  async function allValues(page: Page, people: Set<string>) {
    for (const [name, p] of Object.entries((found.get(page.id)!.properties ?? {}) as Row)) {
      const given = p[p.type]
      if (!['relation', 'people', 'rich_text'].includes(p.type) || !Array.isArray(given) || !(p.has_more === true || given.length >= VALUES)) continue
      const property = page.properties.find((x) => x.name === name)
      // It is written for an address already, or not: that depends on the version.
      const key = /^(?:[\w.~-]|%[\da-f]{2})+$/i.test(p.id ?? '') ? p.id : encodeURIComponent(p.id ?? '')
      const items = key && await attempt(`pages/${encodeURIComponent(page.id)}/properties/${key}`)
      const values = (items || []).flatMap((item: Row) => item[item.type] ?? [])
      if (!property) continue
      if (values.length >= given.length) property.text = value({ ...p, [p.type]: values }, people, titles)
      else if (p.has_more === true) property.text += ', and more that is only in Notion'
    }
  }

  let stopped: Fetched['stopped']
  for (const [i, page] of wanted.entries()) {
    const state = { partial: false, people: new Set(page.people), page: page.id }
    try {
      await allValues(page, state.people)
      page.blocks = await blocksOf(page.id, state)
      // Nothing but what can't be shown is no text.
      if (page.blocks.length && page.blocks.every((b) => b.kind === 'text' && b.text === UNSEEN)) [page.blocks, state.partial] = [[], true]
    } catch (err) {
      if (!(err instanceof Failed)) throw err
      // What was read so far is kept, and what the app has.
      stopped = { why: err.message, left: wanted.length - i }
      for (const rest of wanted.slice(i)) {
        const old = here.get(rest.id)
        if (old) pages.set(rest.id, old)
        else rest.partial = true
        rest.blocks = []
      }
      break
    }
    page.partial = state.partial
    page.people = [...state.people]
    // Its older text is better than none.
    const old = here.get(page.id)
    if (page.partial && !page.blocks.length && old?.blocks.length) pages.set(page.id, old)
    options.onProgress?.(i + 1, wanted.length)
  }
  const contacts = new Map([...lists.values()].flatMap((l) => [...findContacts(l)]))
  for (const [id, contact] of contacts) if (pages.has(id)) pages.get(id)!.contact = contact
  return { pages: [...pages.values()], own: me.own, skipped, requests: api.requests(), asked: wanted.length, reused, restored, ...(stopped && { stopped }), workspaces }
}
