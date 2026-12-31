import { estimateTokens } from '../documents/text.ts'
import { hideSecrets, HIDDEN_SECRET } from '../ingest/secrets.ts'
import { skip } from '../ingest/sources/types.ts'
import { emptyDeviceBatch, type DeviceBatch } from '../device/types.ts'
import { pageUrl, propertyList, toMarkdown, type Block, type Property } from './blocks.ts'

/** One page, from the app or from the API. */
export type Page = {
  id: string
  /** The id of the workspace it is in */
  workspace?: string
  title: string
  /** Titles of what it is in, from the outside in */
  path: string[]
  createdAt: number
  editedAt: number
  /** You made it or wrote in it */
  mine: boolean
  /** A program made it */
  byBot: boolean
  /** The database it is a row of */
  database?: string
  properties: Property[]
  blocks: Block[]
  /** Some of its text is not on this Mac, or was not shared with the integration. */
  partial: boolean
  /** Email addresses of others who are mentioned or chosen in it */
  people: string[]
  contact?: Contact
}
export type Contact = { name: string; email: string; company?: string; role?: string }
export type Choice = {
  since?: string
  /** Also pages that only others wrote in */
  shared?: boolean
  /** Also people from databases that are contact lists */
  contacts?: boolean
}

export const EMAIL = /[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/gu
export const isEmail = (text: string) => text.match(EMAIL)?.[0] === text

const MANY = 50
const AN_HOUR = 25
/**
 * Databases a program filled: many rows, and nine in ten made by one, or without any text and dozens an hour.
 * Notes you moved here from another app also come in all at once, but they have text.
 */
export function madeByMachine(pages: Page[]) {
  const databases = new Map<string, Page[]>()
  for (const p of pages) if (p.database) databases.set(p.database, [...(databases.get(p.database) ?? []), p])
  return new Set([...databases].filter(([, rows]) => {
    if (rows.length < MANY) return false
    if (rows.filter((r) => r.byBot).length >= rows.length * 0.9) return true
    const hours = new Set(rows.map((r) => Math.floor(r.createdAt / 3_600_000))).size
    return rows.length / hours >= AN_HOUR && rows.filter((r) => r.blocks.length || r.partial).length < rows.length / 10
  }).map(([id]) => id))
}

const COLUMN = { email: /^(?:e-?mail(?: address)?|mail)$/i, company: /^(?:company|organi[sz]ation|firm|employer|firma)$/i, role: /^(?:role|title|job title|position|rolle)$/i }
/** Rows of a database that is clearly a list of contacts: a column for the email address, filled in for most, and hardly any address twice. */
export function findContacts(rows: { id: string; name: string; properties: (Property & { type: string })[] }[]) {
  const found = rows.flatMap(({ id, name, properties }) => {
    const value = (test: (p: Property & { type: string }) => boolean) => properties.find((p) => test(p) && p.text.trim())?.text.trim()
    const email = (value((p) => p.type === 'email') ?? value((p) => COLUMN.email.test(p.name.trim())))?.toLowerCase()
    if (!email || !isEmail(email) || !name.trim() || isEmail(name.trim()) || name.length > 80) return []
    const [company, role] = [value((p) => COLUMN.company.test(p.name.trim())), value((p) => COLUMN.role.test(p.name.trim()))].map((v) => (v && v.length <= 120 && !v.includes('](') ? v : undefined))
    return [[id, { name: name.replace(/\s+/g, ' ').trim(), email, ...(company && { company }), ...(role && { role }) }] as const]
  })
  const sure = found.length >= 3 && found.length >= rows.length / 2 && new Set(found.map(([, c]) => c.email)).size >= found.length * 0.9
  return new Map<string, Contact>(sure ? found : [])
}

/** Longer than any page somebody wrote. */
export const MOST_CHARS = 200_000
const count = (text: string, part: string) => text.split(part).length - 1

/** Decides which pages become notes, and says what was left out and why. `skipped` is what the reader already left out. */
export function toBatch(pages: Page[], choice: Choice, own: Set<string>, skipped: Record<string, number> = {}, workspaces = new Map<string, string>()): DeviceBatch {
  const batch: DeviceBatch = { ...emptyDeviceBatch(), skipped: { ...skipped } }
  const machines = madeByMachine(pages)
  let hidden = 0
  let partial = 0
  let tokens = 0
  let shared = 0
  const linked = new Set<string>()
  // Only lists you had a hand in. A company's list of customers is not people you know.
  const yours = new Set(pages.filter((p) => p.mine || choice.shared).map((p) => p.database))
  const contacts = new Map(pages.flatMap((p) => (p.contact && yours.has(p.database) && !own.has(p.contact.email) ? [[p.contact.email, { source: 'notion', id: p.id, ...p.contact }] as const] : [])))
  if (choice.contacts) batch.people = [...contacts.values()].map((c) => ({ ...c, emails: [c.email], unlessKnown: true }))
  for (const p of pages) {
    const editedAt = new Date(p.editedAt).toISOString()
    if (p.database && machines.has(p.database)) { skip(batch, 'row of a database that a program filled'); continue }
    if (!p.mine && !choice.shared) { skip(batch, 'page that only others wrote in (add them with --shared)'); shared++; continue }
    if (choice.since && editedAt < choice.since) { skip(batch, 'not edited since --since'); continue }
    const properties = propertyList(p.properties, p.title)
    const text = toMarkdown(p.blocks, p.title)
    if (!properties && !text) { skip(batch, p.partial ? 'page whose text could not be read' : 'page with nothing but a title'); continue }
    const whole = [properties, text].filter(Boolean).join('\n\n')
    // Hidden before it is cut, or half a key could be left at the end.
    const safe = hideSecrets(whole.slice(0, 2 * MOST_CHARS))
    const body = safe.length > MOST_CHARS || whole.length > 2 * MOST_CHARS ? `${safe.slice(0, MOST_CHARS)}\n\n[The rest is only in Notion]` : safe
    hidden += count(body, HIDDEN_SECRET)
    tokens += estimateTokens(body)
    if (p.partial) partial++
    const emails = [...new Set([...p.people, ...(body.match(EMAIL) ?? []), ...(p.contact ? [p.contact.email] : [])].map((e) => e.toLowerCase()))].filter((e) => !own.has(e)).slice(0, 200)
    emails.forEach((e) => linked.add(e))
    batch.notes!.push({
      source: 'notion', id: p.id, title: (hideSecrets(p.title.replace(/\s+/g, ' ').trim()) || 'Untitled').slice(0, 200), body, createdAt: new Date(p.createdAt).toISOString(),
      editedAt, url: pageUrl(p.id), ...(p.path.length && { path: p.path.join(' / ') }), ...(p.partial && { partial: true }), ...(emails.length && { mentions: emails }), ...(p.workspace && { account: p.workspace }),
    })
  }
  for (const c of batch.people) c.account = pages.find((p) => p.id === c.id)?.workspace
  batch.accounts = [...new Set([...batch.people, ...batch.notes!].flatMap((row) => row.account ?? []))].map((handle) => ({ source: 'notion', handle, ...(workspaces.get(handle) && { name: workspaces.get(handle) }) }))
  const n = (value: number) => value.toLocaleString('en')
  const list = batch.notes!
  if (list.length) {
    const edited = list.map((x) => x.editedAt!).sort()
    batch.remarks = [
      `last edited from ${edited[0].slice(0, 10)} to ${edited.at(-1)!.slice(0, 10)}`,
      `${n(partial)} of them are not complete${partial ? ': some of their text could not be read' : ''}`,
      `${n(hidden)} passwords, keys and codes replaced with ${HIDDEN_SECRET}`,
      `${n(linked.size)} email addresses in them. Whoever in your brain has exactly that address gets linked`,
      choice.contacts ? `${n(contacts.size)} contacts from lists. Those nobody in your brain has the address of become people` : `${n(contacts.size)} contacts are in lists with names and email addresses. They are not added as people, unless you use --people`,
      `All of their text is about ${n(tokens)} tokens`,
    ]
  } else if (shared) batch.remarks = ['None of the pages are yours. Use --shared for those of others']
  return batch
}
