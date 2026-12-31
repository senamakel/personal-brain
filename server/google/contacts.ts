import { createHash } from 'node:crypto'
import { cleanName, toEmail, toPhone } from '../device/people.ts'
import { emptyDeviceBatch, type Contact } from '../device/types.ts'
import { skip } from '../ingest/sources/types.ts'
import { decodeQuotedPrintable } from '../mail/mime.ts'
import type { Entry } from './zip.ts'

type Card = Contact & { /** Whether you saved it, or Google did after you wrote to that address. */ saved: boolean }

const unescape = (text: string) => text.replace(/\\([nN,;:\\])/g, (_, c: string) => (/n/i.test(c) ? ' ' : c)).trim()
/** Parts of a value with ";" in between, but not "\;". */
const parts = (text: string) => text.split(/(?<!\\);/).map(unescape)

function* cards(text: string) {
  let card: Map<string, string[]> | undefined
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (/^BEGIN:VCARD/i.test(line)) card = new Map()
    else if (/^END:VCARD/i.test(line)) {
      if (card) yield card
      card = undefined
    } else if (card) {
      const [, name, params, value] = /^(?:[\w-]+\.)?([\w-]+)((?:;(?:[^:"]|"[^"]*")*)?):(.*)$/.exec(line) ?? []
      if (!name || /^(?:photo|note|adr|bday|logo|sound|key)$/i.test(name)) continue
      const decoded = /quoted-printable/i.test(params) ? decodeQuotedPrintable(Buffer.from(value)).toString('utf8') : value
      card.set(name.toLowerCase(), [...(card.get(name.toLowerCase()) ?? []), decoded])
    }
  }
}

/** Reads the address book. The same person is in several files, one for each group, and none of them has everybody. */
export function readCards(files: Entry[], country?: string) {
  const skipped: Record<string, number> = {}
  const count = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  const contacts: Card[] = []
  const seen = new Map<string, Card>()
  const lost = new Set<string>()
  for (const file of files) {
    for (const card of cards(file.read().toString('utf8'))) {
      const [last = '', first = '', middle = ''] = parts(card.get('n')?.[0] ?? '')
      const company = parts(card.get('org')?.[0] ?? '')[0]
      const names = [unescape(card.get('fn')?.[0] ?? ''), [first, middle, last].filter(Boolean).join(' '), unescape(card.get('nickname')?.[0] ?? ''), company]
      const phones = [...new Set((card.get('tel') ?? []).flatMap((raw) => {
        const phone = toPhone(unescape(raw).replace(/^tel:/i, ''), country)
        // Once, not again for every group it is in.
        if (!phone && !lost.has(raw)) (count(country ? 'phone number that is not one' : 'phone number without a country code (see --country)'), lost.add(raw))
        return phone ?? []
      }))]
      const emails = [...new Set((card.get('email') ?? []).flatMap((raw) => toEmail(unescape(raw)) ?? []))]
      // Every card you saved is in a group, at least in the one called "myContacts".
      const saved = card.has('categories')
      const named = names.some((n) => /\p{L}/u.test(n.replace(/\S+@\S+/g, '')))
      const name = (named && names.map(cleanName).find(Boolean)) || ''
      const handles = [...emails, ...phones]
      if (!named && !handles.length) {
        count('contact without a name, number or address')
        continue
      }
      const keys = handles.length ? handles.map((h) => `${name}\n${h}`) : [name]
      const twin = keys.map((k) => seen.get(k)).find(Boolean)
      const contact: Card = twin ?? { id: '', name, phones: [], emails: [], saved }
      if (!twin) contacts.push(contact)
      contact.saved ||= saved
      contact.company ??= company || undefined
      contact.role ??= unescape(card.get('title')?.[0] ?? '') || undefined
      contact.phones = [...new Set([...contact.phones, ...phones])]
      contact.emails = [...new Set([...contact.emails, ...emails])]
      for (const k of keys) seen.set(k, contact)
    }
  }
  // Google gives them no id. An address or number is the next best: it stays when the name is corrected.
  const nameId = (...texts: string[]) => `name-${createHash('sha256').update(texts.join('\n')).digest('base64url').slice(0, 16)}`
  const taken = new Set<string>()
  for (const c of contacts) {
    const free = [...c.emails, ...c.phones].find((h) => !taken.has(h))
    c.id = free ?? nameId(c.name, ...c.emails, ...c.phones)
    taken.add(c.id)
  }
  // What somebody was stored under before they had a number or address that can be used. Not if two have that name: it could be either.
  const names = new Map<string, number>()
  for (const c of contacts) names.set(c.name, (names.get(c.name) ?? 0) + 1)
  const before = (c: Contact) => (c.name && names.get(c.name) === 1 && !c.id.startsWith('name-') ? [nameId(c.name)] : [])
  return { contacts, skipped, before }
}

export function readGoogleContacts(files: Entry[], options: { country?: string; wide?: boolean }) {
  const batch = emptyDeviceBatch()
  const { contacts, skipped, before } = readCards(files, options.country)
  batch.skipped = skipped
  const known = new Set(contacts.map((c) => c.id))
  for (const contact of contacts) {
    const { saved, name, ...c } = contact
    if (!saved && !options.wide) skip(batch, 'address Google saved by itself, not you (see --wide)')
    else if (!name) skip(batch, 'contact without a name')
    else {
      // The address it was stored under before, if you changed the first one since.
      const aliases = [...c.emails, ...c.phones, ...before(contact)].filter((h) => !known.has(h))
      batch.people.push({ source: 'google-contacts', ...c, name, nameSource: 'contacts', email: c.emails[0], aliases })
    }
  }
  return { batch, contacts }
}
