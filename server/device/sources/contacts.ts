import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { skip } from '../../ingest/sources/types.ts'
import { nameFrom, toEmail, toPhone } from '../people.ts'
import { openCopy, requireColumns } from '../snapshot.ts'
import { emptyDeviceBatch, type Contact, type DeviceSource, type ReadOptions } from '../types.ts'

const FOLDER = 'Library/Application Support/AddressBook'
const FILE = 'AddressBook-v22.abcddb'
const TABLES = {
  ZABCDRECORD: ['Z_PK', 'Z_ENT', 'ZUNIQUEID', 'ZFIRSTNAME', 'ZMIDDLENAME', 'ZLASTNAME', 'ZNICKNAME', 'ZORGANIZATION', 'ZJOBTITLE', 'ZCONTAINERWHERECONTACTISME'],
  ZABCDPHONENUMBER: ['ZOWNER', 'ZFULLNUMBER'],
  ZABCDEMAILADDRESS: ['ZOWNER', 'ZADDRESS'],
  Z_PRIMARYKEY: ['Z_ENT', 'Z_NAME'],
}

/** One database for this Mac and one for each account, such as iCloud. */
function files(home: string) {
  const folder = join(home, FOLDER)
  const sources = join(folder, 'Sources')
  const accounts = existsSync(sources) ? readdirSync(sources).map((id) => join(sources, id, FILE)) : []
  return [join(folder, FILE), ...accounts].filter((f) => existsSync(f))
}

type Row = Record<'first' | 'middle' | 'last' | 'nickname' | 'company' | 'role', string | null> & { pk: number; id: string }

export function readContacts(options: ReadOptions) {
  const skipped: Record<string, number> = {}
  const count = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  const contacts: Contact[] = []
  const seen = new Map<string, Contact>()
  for (const file of files(options.home)) {
    const { db, close } = openCopy(file, options)
    try {
      requireColumns(db, 'Contacts', TABLES)
      const values = (table: string, column: string) => {
        const found = new Map<number, string[]>()
        for (const { owner, value } of db.prepare(`SELECT ZOWNER AS owner, ${column} AS value FROM ${table} WHERE ZOWNER IS NOT NULL AND ${column} IS NOT NULL ORDER BY Z_PK`).all() as { owner: number; value: string }[])
          found.set(owner, [...(found.get(owner) ?? []), value])
        return found
      }
      const phones = values('ZABCDPHONENUMBER', 'ZFULLNUMBER')
      const emails = values('ZABCDEMAILADDRESS', 'ZADDRESS')
      const rows = db
        .prepare(
          `SELECT Z_PK AS pk, ZUNIQUEID AS id, ZFIRSTNAME AS first, ZMIDDLENAME AS middle, ZLASTNAME AS last, ZNICKNAME AS nickname, ZORGANIZATION AS company, ZJOBTITLE AS role
           FROM ZABCDRECORD WHERE Z_ENT = (SELECT Z_ENT FROM Z_PRIMARYKEY WHERE Z_NAME = 'ABCDContact') AND ZUNIQUEID IS NOT NULL AND ZCONTAINERWHERECONTACTISME IS NULL ORDER BY Z_PK`,
        )
        .all() as Row[]
      for (const row of rows) {
        const all = <T>(values: string[] | undefined, read: (v: string) => T | undefined, lost: string) => [
          ...new Set((values ?? []).flatMap((v) => read(v) ?? (count(lost), []))),
        ]
        const own = {
          phones: all(phones.get(row.pk), (v) => toPhone(v, options.country), options.country ? 'phone number that is not one' : 'phone number without a country code (see --country)'),
          emails: all(emails.get(row.pk), toEmail, 'email address that is not one'),
        }
        const full = [row.first, row.middle, row.last].filter(Boolean).join(' ')
        if (![full, row.nickname, row.company].some((n) => /\p{L}/u.test(n ?? ''))) {
          count('contact without a name')
          continue
        }
        const name = nameFrom(row.id, full, row.nickname, row.company)
        // The same card in two accounts: same name and a phone number or email in common.
        const twin = [...own.phones, ...own.emails].map((h) => seen.get(`${name}\n${h}`)).find(Boolean)
        const contact = twin ?? { id: row.id.replace(/:ABPerson$/, ''), name, company: row.company ?? undefined, role: row.role ?? undefined, phones: [], emails: [] }
        if (twin) count('same contact in another account')
        else contacts.push(contact)
        for (const key of ['phones', 'emails'] as const) contact[key] = [...new Set([...contact[key], ...own[key]])]
        for (const h of [...contact.phones, ...contact.emails]) seen.set(`${name}\n${h}`, contact)
      }
    } finally {
      close()
    }
  }
  return { contacts, skipped }
}

/** Your own email addresses, from the card marked as yours. */
export function readMyEmails(options: ReadOptions) {
  const found = new Set<string>()
  for (const file of files(options.home)) {
    const { db, close } = openCopy(file, options)
    try {
      requireColumns(db, 'Contacts', TABLES)
      const rows = db.prepare('SELECT e.ZADDRESS AS email FROM ZABCDEMAILADDRESS e JOIN ZABCDRECORD r ON r.Z_PK = e.ZOWNER WHERE r.ZCONTAINERWHERECONTACTISME IS NOT NULL').all() as { email: string | null }[]
      for (const { email } of rows) if (toEmail(email ?? '')) found.add(toEmail(email!)!)
    } finally {
      close()
    }
  }
  return found
}

export const contacts: DeviceSource = {
  name: 'contacts',
  label: 'Contacts',
  paths: [FOLDER],
  survey(options) {
    const { contacts } = readContacts(options)
    return { people: contacts.length, items: `${contacts.filter((c) => c.phones.length).length} with a phone number, ${contacts.filter((c) => c.emails.length).length} with an email` }
  },
  read(options) {
    const batch = emptyDeviceBatch()
    const { contacts, skipped } = readContacts(options)
    for (const [reason, n] of Object.entries(skipped)) skip(batch, reason, n)
    batch.people = contacts.map(({ emails, ...c }) => ({ source: 'contacts', ...c, email: emails[0], emails }))
    return batch
  },
}
