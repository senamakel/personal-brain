import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { bookOf, chatList, choicesPath, groupsOf, howToImport, leftOut, maybeSameJson, report, toJsonl } from '../device/cli.ts'
import { addressBook, type AddressBook } from '../device/people.ts'
import { DeviceError, deviceDir, writePrivate } from '../device/snapshot.ts'
import type { Contact, DeviceBatch } from '../device/types.ts'
import { chatAddress, readGoogleChat } from './chat.ts'
import { readCards, readGoogleContacts } from './contacts.ts'
import { readDrive } from './drive.ts'
import { NoOwner, readGmail } from './gmail.ts'
import { readKeep } from './keep.ts'
import { canonical } from '../mail/mailbox.ts'
import { addMyAddresses, myAddresses } from '../mail/own.ts'
import { openTakeout } from './takeout.ts'

const LABELS: Record<string, string> = { gmail: 'Gmail', 'google-contacts': 'Google Contacts', 'google-chat': 'Google Chat', 'google-keep': 'Google Keep', 'google-drive': 'Google Drive' }
export const NAMES = Object.keys(LABELS)

const USAGE = `Usage: pnpm ingest:google <folder> [source...] [options]

Reads the files you downloaded from Google Takeout and writes data/device/<source>.jsonl, which "pnpm ingest" then
imports. It never changes them, unpacks nothing to the disk, doesn't open your database and uses no network.

  folder          With the .zip and .mbox files, as they came from Google
  source          ${NAMES.join(', ')} (all if you name none)
  --dry-run       Only count: writes no file
  --since <date>  Leave out messages before this day, such as 2025-01-01, and notes and documents
                  not edited since
  --answered      Only mail with people you wrote to yourself
  --wide          Also shared addresses such as support@, mail that looks automatic but isn't marked as
                  such, and addresses Google saved by itself. Newsletters and mailing lists stay out
  --groups <who>  "known" adds chat groups with what people you know wrote there, and mail from people you wrote to
                  that went to a group or more than ten people. "all" or a number adds more people from chat groups
  --me <address>  Another address of your own. The one you send from is found without this
  --country <XX>  Where phone numbers without a country code are from, such as DE
  --choose        Write a list of the people, to mark the ones you want to leave out

Delete the exported files with "pnpm ingest:device --clean".`

const n = (value: number) => value.toLocaleString('en')
export const idsPath = (dir: string) => join(dir, 'gmail-ids.txt')

/** The hashes of this account's mails in place of those from its last export. Those of your other accounts stay. */
function withIds(path: string, address: string, ids: Iterable<string>) {
  const title = (text: string) => `# ${createHash('sha256').update(canonical(text)).digest('base64url').slice(0, 12)}`
  const parts = (existsSync(path) ? readFileSync(path, 'utf8') : '').split(/^(?=#)/m).filter((part) => part.trim() && !part.startsWith(title(address)))
  return [...parts.map((p) => p.trimEnd()), [title(address), ...ids].join('\n')].join('\n') + '\n'
}

/** Google's own address book first, then the one on this Mac. Also finds a Gmail address that is written with other dots. */
function bothBooks(contacts: Contact[], mac?: AddressBook): AddressBook {
  const google = addressBook(contacts.map((c) => ({ ...c, emails: [...new Set([...c.emails, ...c.emails.map(canonical)])] })))
  return {
    size: google.size + (mac?.size ?? 0),
    has: (handle) => google.has(handle) || !!mac?.has(handle),
    find: (handle) => google.find(handle) ?? mac?.find(handle),
    maybe: (name) => google.maybe(name) ?? mac?.maybe(name),
  }
}

export async function main(args: string[], home = homedir(), dir = deviceDir()) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean' }, answered: { type: 'boolean' }, wide: { type: 'boolean' }, groups: { type: 'string' }, choose: { type: 'boolean' },
      since: { type: 'string' }, country: { type: 'string' }, me: { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' },
    },
  })
  const [folder, ...names] = positionals
  if (values.help || !folder) return console.log(USAGE)
  if (values.since && !(/^\d{4}-\d\d-\d\d$/.test(values.since) && !Number.isNaN(Date.parse(values.since)))) throw new DeviceError('Write --since as a date, such as 2025-01-01')
  if (values.country && !/^[A-Z]{2}$/.test(values.country)) throw new DeviceError('Write --country as two capital letters, such as DE')
  if (values.me?.some((a) => !/^[^\s@]+@[^\s@]+$/.test(a))) throw new DeviceError('Write --me as an email address')
  const unknown = names.find((name) => !NAMES.includes(name))
  if (unknown) throw new DeviceError(`Unknown source "${unknown}". There is ${NAMES.join(', ')}.`)

  const takeout = openTakeout(folder)
  const there: Record<string, boolean> = { gmail: takeout.mboxes.length > 0, 'google-contacts': takeout.contacts.length > 0, 'google-chat': takeout.chat.length > 0, 'google-keep': takeout.keep.length > 0, 'google-drive': takeout.drive.length > 0 }
  const missing = names.find((name) => !there[name])
  if (missing) throw new DeviceError(`There is nothing from ${LABELS[missing]} in this export.`)
  const chosen = names.length ? NAMES.filter((name) => names.includes(name)) : NAMES.filter((name) => there[name])

  const { since, country, wide, answered } = values
  const groups = groupsOf(values.groups)
  const me = [...(values.me ?? []), ...myAddresses(dir)]
  const cards = readCards(takeout.contacts, country).contacts
  const book = chosen.some((name) => name === 'gmail' || name === 'google-chat') ? bothBooks(cards.filter((c) => c.name), bookOf({ home, dir, country })?.book) : undefined
  const written: string[] = []
  /** Whose export this is. Everything in it is from one Google account. */
  let handle = chatAddress(takeout.chat)
  const finish = (source: string, batch: DeviceBatch) => {
    if (values.choose) {
      if (!batch.chats.length) return
      // Those you left out of another account, or the next export of that one would bring them back.
      for (const id of leftOut(dir, source)) if (!batch.chats.some((c) => c.id === id)) batch.chats.push({ id, name: 'Not in this export', group: false, messages: 0 })
      writePrivate(choicesPath(dir, source), chatList(batch.chats, leftOut(dir, source)))
      return console.log(`Open ${relative(process.cwd(), choicesPath(dir, source))} and put a "-" in front of everybody you want to leave out.`)
    }
    if (handle && !batch.accounts?.length) batch.accounts = [{ source, handle }]
    report({ label: LABELS[source] }, batch)
    if (!batch.accounts?.length) console.log('  The export doesn\'t say which Google account it is from: import it with --account and your address')
    if (values['dry-run']) return
    writePrivate(join(dir, `${source}.jsonl`), toJsonl(batch))
    if (batch.maybeSame.length) writePrivate(join(dir, `${source}-maybe-same.json`), maybeSameJson(batch))
    if (batch.own) addMyAddresses(dir, batch.own)
    written.push(`data/device/${source}.jsonl`)
  }

  const own = new Set(me.map((a) => canonical(a.toLowerCase())))
  const start = performance.now()
  // First, because the mail says whose addresses and whose account all of this is.
  const read = !chosen.includes('gmail') ? undefined : await readGmail(takeout.mboxes, (share) => {
    if (process.stderr.isTTY) process.stderr.write(`\rReading mail: ${Math.round(share * 100)}%`)
  }, me).catch((err) => {
    // The rest of the export needs no mail. If you asked for the mail, it is what you want to hear about.
    if (!(err instanceof NoOwner) || names.includes('gmail') || chosen.length === 1) throw err
    console.log(`\nGmail is left out. ${err.message}`)
    return undefined
  })
  const box = read?.box
  const seconds = Math.round((performance.now() - start) / 1000)
  if (chosen.includes('gmail') && process.stderr.isTTY) process.stderr.write('\r\x1b[K')
  for (const address of box?.own(me) ?? []) own.add(address)
  handle ??= box?.handleOf('', me)
  if (chosen.includes('google-contacts')) finish('google-contacts', readGoogleContacts(takeout.contacts, { country, wide }).batch)
  if (box) {
    finish('gmail', box.toBatch('Gmail', 'gmail', { book, since, groups, wide, answered, me, without: leftOut(dir, 'gmail') }))
    if (!values.choose) {
      const files = Object.entries(box.attachments).sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${n(count)} ${kind}`)
      console.log(`  read ${n(box.total)} mails in ${seconds} seconds; your own addresses: ${n(box.own(me).size)}`)
      if (!read!.labelled) console.log('  no mail is marked as sent in a language this command knows, so yours is told by your address. Drafts and trash may be in here: look with --choose')
      if (files.length) console.log(`  attached files, not opened: ${files.join(', ')}`)
      // So that "pnpm ingest:device apple-mail" can leave out what is in here. Only hashes.
      if (!values['dry-run']) writePrivate(idsPath(dir), withIds(idsPath(dir), box.handleOf('', me) ?? '', box.ids))
    }
  }
  if (chosen.includes('google-chat')) finish('google-chat', readGoogleChat(takeout.chat, own, { home, dir, since, country, groups, book, without: leftOut(dir, 'google-chat') }))
  // After the mail, which finds your own addresses.
  if (chosen.includes('google-keep')) finish('google-keep', readKeep(takeout.keep, { since, own }))
  if (chosen.includes('google-drive')) finish('google-drive', readDrive(takeout.drive, { since, own }))
  if (written.length) howToImport(written)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    // A stack trace or a value from a mail could show something private.
    console.error(err instanceof DeviceError || (err as NodeJS.ErrnoException)?.code?.startsWith('ERR_PARSE_ARGS') ? err.message : `Something went wrong that this command doesn't know (${err instanceof Error ? err.name : 'error'}).`)
    process.exitCode = 1
  })
}
