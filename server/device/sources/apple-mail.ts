import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, fstatSync } from 'node:fs'
import { join } from 'node:path'
import { skip } from '../../ingest/sources/types.ts'
import { Mailbox, type Place } from '../../mail/mailbox.ts'
import { myAddresses } from '../../mail/own.ts'
import { Mail } from '../../mail/mime.ts'
import { DeviceError, deviceDir, openCopy, requireColumns } from '../snapshot.ts'
import type { DeviceSource, ReadOptions } from '../types.ts'

const FOLDER = 'Library/Mail'
const INDEX = 'MailData/Envelope Index'
const TABLES = {
  messages: ['ROWID', 'mailbox', 'deleted', 'date_received'],
  mailboxes: ['ROWID', 'url'],
  labels: ['message_id', 'mailbox_id'],
}
/** The text comes before the attached files, so the start of a large mail is enough. */
const MAX_BYTES = 8 * 1024 * 1024

/** Mail keeps everything in a folder with the version of its format, such as V10. An old one can still be there. */
function root(home: string) {
  const folder = join(home, FOLDER)
  const [latest] = readdirSync(folder).filter((f) => /^V\d+$/.test(f) && existsSync(join(folder, f, INDEX))).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))
  if (!latest) throw new DeviceError('Mail on this Mac has no mails, or stores them in a way this version doesn\'t know.')
  return join(folder, latest)
}

/** The file of each mail, by its number in the index. ".partial" means that attached files were not downloaded. */
function filesIn(folder: string, found = new Map<number, string>()) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== 'Attachments' && entry.name !== 'MailData') filesIn(join(folder, entry.name), found)
      continue
    }
    const number = /^(\d+)(?:\.partial)?\.emlx$/.exec(entry.name)?.[1]
    if (number && entry.isFile()) found.set(Number(number), join(folder, entry.name))
  }
  return found
}

/** An .emlx file is the length of the mail, the mail, and then what Mail itself knows about it. */
export function readEmlx(path: string) {
  const fd = openSync(path, 'r')
  try {
    const bytes = Buffer.alloc(Math.min(fstatSync(fd).size, MAX_BYTES))
    const read = bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, 0))
    const line = read.indexOf(10)
    const length = Number(read.toString('latin1', 0, Math.max(0, line)).trim())
    return line > 0 && length > 0 ? new Mail(read.subarray(line + 1, line + 1 + length)) : undefined
  } finally {
    closeSync(fd)
  }
}

/** From the names of the folders and Gmail labels it is in. */
export function placeOf(urls: string[]): Place {
  const names = urls.map((url) => {
    const last = url.split('/').at(-1) ?? ''
    try {
      return decodeURIComponent(last).toLowerCase()
    } catch {
      return last.toLowerCase()
    }
  })
  const any = (pattern: RegExp) => names.some((name) => pattern.test(name))
  return {
    leftOut: any(/^(?:junk(?: e-?mail)?|spam|bulk mail|werbung|courrier indésirable)$/) ? 'spam'
      : any(/^(?:trash|bin|deleted (?:messages|items)|papierkorb|gelöschte (?:objekte|elemente)|corbeille|papelera|lixeira|cestino)$/) ? 'trash'
      : any(/^(?:drafts?|entwürfe|brouillons|borradores|rascunhos|bozze|outbox)$/) ? 'draft' : undefined,
    sent: any(/^(?:sent(?: (?:mail|messages|items))?|gesendet(?:e (?:objekte|elemente))?|messages envoyés|éléments envoyés|enviados|posta inviata)$/),
  }
}

/** Mail names the folder after a number it gave to the account, or "local" for what is only on this Mac. */
const accountOf = (url: string) => (/^local:/i.test(url) ? 'on my mac' : /^[\w-]+:\/\/([^/]+)/.exec(url)?.[1].toLowerCase() ?? 'mail')

type Row = { id: number; at: number; deleted: number; url: string; labels: string | null }

/** Mails that came in with "pnpm ingest:google" already. */
function fromGoogle(options: ReadOptions) {
  const path = join(options.dir ?? deviceDir(), 'gmail-ids.txt')
  return existsSync(path) ? new Set(readFileSync(path, 'utf8').split('\n').filter((l) => l && !l.startsWith('#'))) : undefined
}

export const appleMail: DeviceSource = {
  name: 'apple-mail',
  label: 'Apple Mail',
  paths: [FOLDER],
  survey(options) {
    const { db, close } = openCopy(join(root(options.home), INDEX), options)
    try {
      requireColumns(db, 'Mail', TABLES)
      const { n, first, last } = db.prepare('SELECT count(*) AS n, min(date_received) AS first, max(date_received) AS last FROM messages WHERE date_received > 0').get() as { n: number; first: number; last: number }
      return { messages: n, items: 'newsletters and notifications included', ...(n && { first: new Date(first * 1000).toISOString(), last: new Date(last * 1000).toISOString() }) }
    } finally {
      close()
    }
  },
  read(options) {
    const folder = root(options.home)
    const { db, close } = openCopy(join(folder, INDEX), options)
    let rows: Row[]
    try {
      requireColumns(db, 'Mail', TABLES)
      rows = db
        .prepare(
          `SELECT m.ROWID AS id, m.date_received AS at, m.deleted, b.url,
             (SELECT group_concat(l.url, char(10)) FROM labels j JOIN mailboxes l ON l.ROWID = j.mailbox_id WHERE j.message_id = m.ROWID) AS labels
           FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox ORDER BY m.ROWID`,
        )
        .all() as Row[]
    } finally {
      close()
    }
    const files = filesIn(folder)
    const google = fromGoogle(options)
    const box = new Mailbox(google)
    let [missing, broken] = [0, 0]
    for (const row of rows) {
      const file = files.get(row.id)
      // Mail can delete one while we read.
      const mail = file && existsSync(file) ? readEmlx(file) : undefined
      if (!mail) file ? broken++ : missing++
      else {
        const place = placeOf([row.url, ...(row.labels?.split('\n') ?? [])])
        box.add(mail, new Date(row.at * 1000), row.deleted ? { ...place, leftOut: 'trash' } : place, accountOf(row.url))
      }
    }
    if (broken > rows.length / 100) throw new DeviceError(`${broken} of ${rows.length} mails could not be read. Mail probably stores them in a new way that this version doesn't know yet, so nothing was read.`)
    const me = myAddresses(options.dir ?? deviceDir())
    if (box.total && !box.own(me).size) throw new DeviceError('No mail on this Mac is in a folder for sent mail, so it is not clear which address is yours.')
    const batch = box.toBatch('Mail', 'apple-mail', { ...options, me })
    if (missing) skip(batch, 'not downloaded to this Mac', missing)
    if (broken) skip(batch, 'could not be read', broken)
    return batch
  },
}
