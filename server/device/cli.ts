import { closeSync, existsSync, openSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { openDb } from '../db.ts'
import { hideSecrets } from '../ingest/secrets.ts'
import { buildDocuments } from '../documents/build.ts'
import { estimateLlm, importBatch, runRules, withoutSecrets } from '../ingest/pipeline.ts'
import { addMyAddresses } from '../mail/own.ts'
import type { NameSource, PersonIn } from '../ingest/sources/types.ts'
import { addressBook, type AddressBook } from './people.ts'
import { DeviceError, deviceDir, NoAccess, removeOldCopies, writePrivate } from './snapshot.ts'
import { calendar } from './sources/calendar.ts'
import { calls } from './sources/calls.ts'
import { readContacts } from './sources/contacts.ts'
import { appleMail } from './sources/apple-mail.ts'
import { deviceSources as SOURCES } from './sources/index.ts'
import { imessage } from './sources/messages.ts'
import { notion } from './sources/notion.ts'
import { telegram } from './sources/telegram.ts'
import { whatsapp, whatsappNames } from './sources/whatsapp.ts'
import { NOT_IMPORTED, sizeOf } from './survey.ts'
import type { Chat, DeviceBatch, DeviceSource, Groups, ReadOptions, Survey } from './types.ts'

const NAMES = SOURCES.filter((s) => s !== telegram).map((s) => s.name)

const USAGE = `Usage: pnpm ingest:device --list
       pnpm ingest:device <source...> [options]

Reads apps on this Mac and writes data/device/<source>.jsonl, which "pnpm ingest" then imports. It never
changes the apps' own data, opens your database, or uses the network.

  source          ${NAMES.join(', ')}
  --list          Show what is on this Mac and whether it can be read
  --dry-run       Only count: writes no file
  --since <date>  Leave out anything before this day, such as 2025-01-01
  --groups <who>  Whose group messages: "known" is people you have a chat with or in your contacts, with your own
                  in between. "all" makes everybody in them a person, a number such as 15 only in groups with
                  up to that many members, "none" leaves groups out. ${whatsapp.label}: known. ${imessage.label}: none.
                  ${appleMail.label}: none. Anything else adds what people you wrote to sent to groups or more than ten people
  --answered      Mail: only with people you wrote to yourself
  --wide          Mail: also shared addresses such as support@, and what looks automatic
  --country <XX>  Where phone numbers without a country code are from, such as DE
  --completed     Also finished reminders
  --shared        ${notion.label}: also pages that only others wrote in
  --people        ${notion.label}: also add people from databases that are lists of contacts
  --choose        Write a list of your chats, to mark the ones you want to leave out
  --clean         Delete the exported files. Lists made with --choose stay`

const day = (at?: string) => at?.slice(0, 10) ?? ''
const n = (value: number) => value.toLocaleString('en')
const megabytes = (bytes?: number) => (bytes === undefined ? '' : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`)

/** What to switch on, and for which app. */
export const permissionHelp = (env = process.env) => {
  const app = env.TERM_PROGRAM && env.TERM_PROGRAM !== 'tmux' ? { ghostty: 'Ghostty', Apple_Terminal: 'Terminal', 'iTerm.app': 'iTerm', vscode: 'Visual Studio Code' }[env.TERM_PROGRAM] ?? env.TERM_PROGRAM : undefined
  return [
    'macOS does not let this terminal read it. To allow that:',
    `  System Settings > Privacy & Security > Full Disk Access > switch on ${app ?? 'the terminal app you are using'}`,
    `  Then quit ${app ?? 'the app'} completely, open it again and repeat this command.`,
    ...(env.TMUX ? ['  You are in tmux, which keeps the old permissions: run it in a new window outside tmux.'] : []),
  ].join('\n')
}

function access(home: string, path: string): 'missing' | 'denied' | 'ok' {
  try {
    const full = join(home, path)
    if (statSync(full).isDirectory()) readdirSync(full)
    else closeSync(openSync(full, 'r'))
    return 'ok'
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT') return 'missing'
    if (code === 'EPERM' || code === 'EACCES') return 'denied'
    throw err
  }
}

function list(options: ReadOptions) {
  const rows: string[][] = [['Source', 'Size', 'People', 'Messages', 'From', 'To', '']]
  let denied = false
  const add = (label: string, path: string, survey?: () => Survey) => {
    const state = access(options.home, path)
    if (state === 'missing') return rows.push([label, '', '', '', '', '', 'not on this Mac'])
    if (state === 'denied') return (denied = true), rows.push([label, '', '', '', '', '', 'no permission'])
    try {
      const s = survey?.() ?? {}
      rows.push([label, megabytes(sizeOf(join(options.home, path))), s.people === undefined ? '' : n(s.people), s.messages === undefined ? '' : n(s.messages), day(s.first), day(s.last), [s.items, s.remark].filter(Boolean).join('; ')])
    } catch (err) {
      if (!(err instanceof DeviceError)) throw err
      denied ||= err instanceof NoAccess
      rows.push([label, '', '', '', '', '', err.message])
    }
  }
  for (const s of SOURCES) add(s.label, s.paths[0], () => s.survey(options))
  for (const s of NOT_IMPORTED) add(`${s.label} (not imported)`, s.path)
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => (i === 6 ? 0 : r[i].length))))
  for (const r of rows) console.log(r.map((cell, i) => (i === 1 || i === 2 || i === 3 ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))).join('  ').trimEnd())
  if (denied) console.log(`\n${permissionHelp()}`)
}

export function toJsonl(original: DeviceBatch) {
  const batch = withoutSecrets(original)
  const lines = [
    ...(batch.accounts ?? []).map((a) => ({ type: 'account', ...a })),
    ...batch.people.map((p) => ({ type: 'person', ...p })),
    ...(batch.groups ?? []).map((g) => ({ type: 'group', ...g })),
    ...batch.messages.map((m) => ({ type: 'message', ...m })),
    ...(batch.notes ?? []).map((note) => ({ type: 'note', ...note })),
    ...(batch.events ?? []).map((event) => ({ type: 'event', ...event })),
    ...(batch.finished ?? []).map((task) => ({ type: 'finished', ...task })),
    ...(batch.present ?? []).map((p) => ({ type: 'present', ...p })),
    ...(batch.closed ?? []).map((c) => ({ type: 'closed', ...c })),
    ...(batch.complete ?? []).map((c) => ({ type: 'complete', ...c })),
  ]
  return lines.map((line) => JSON.stringify(line)).join('\n') + '\n'
}

export const maybeSameJson = (batch: DeviceBatch) => JSON.stringify(batch.maybeSame.map((m) => ({ ...m, name: hideSecrets(m.name) })), null, 2)

export const choicesPath = (dir: string, source: string) => join(dir, `${source}-chats.txt`)
/** Chats marked with "-". They stay left out until you change the file. */
export function leftOut(dir: string, source: string) {
  const path = choicesPath(dir, source)
  if (!existsSync(path)) return new Set<string>()
  return new Set(readFileSync(path, 'utf8').split('\n').filter((l) => l.startsWith('-')).map((l) => l.slice(1).trim().split('\t')[0]))
}
export function chatList(chats: Chat[], out: Set<string>) {
  const line = (c: Chat) => `${c.out || out.has(c.id) ? '-' : ' '}${c.id}\t${c.messages}\t${c.group ? 'group' : 'chat'}\t${hideSecrets(c.name).replace(/\s+/g, ' ')}`
  return `# Put a "-" in front of a chat to leave it out. Columns: id, messages with text, kind, name.\n${[...chats].sort((a, b) => b.messages - a.messages).map(line).join('\n')}\n`
}

/**
 * Runs the real import and cleaning on an empty database in memory, so the numbers are the ones you will get.
 * Calls and meetings are matched with people who are already there, so those can be put in first.
 */
export function rehearse(batch: DeviceBatch, known: PersonIn[] = []) {
  const db = openDb(':memory:')
  try {
    const count = () => {
      // As if you had switched them on, to say what a model would get then.
      db.exec('INSERT OR REPLACE INTO ai_sources SELECT source, 1 FROM people UNION SELECT scope, 1 FROM notes UNION SELECT source, 1 FROM events')
      runRules(db)
      buildDocuments(db)
      return db.prepare('SELECT count(*) AS n, coalesce(sum(tokens), 0) AS tokens FROM documents').get() as { n: number; tokens: number }
    }
    importBatch(db, { people: known, messages: [], skipped: {} })
    const before = count()
    const added = importBatch(db, batch)
    const { n, tokens } = count()
    // Titles are never sent on their own, only when somebody is looked up.
    const titles = db.prepare('SELECT count(title) AS n, coalesce(sum(length(title)), 0) AS chars FROM ai_events').get() as { n: number; chars: number }
    const kept = db.prepare("SELECT count(*) AS n, count(CASE WHEN props ->> '$.kept_private' = 'unchecked' THEN 1 END) AS unchecked FROM notes WHERE ai_private").get() as { n: number; unchecked: number }
    return { ...added, titles: { n: titles.n, tokens: Math.ceil(titles.chars / 2.3) }, kept, llm: estimateLlm(db), documents: { n: n - before.n, tokens: tokens - before.tokens } }
  } finally {
    db.close()
  }
}

const NAME_FROM: Record<NameSource, string> = {
  contacts: 'from your contacts', 'whatsapp-contacts': "from WhatsApp's contacts", business: 'of businesses', profile: 'from their profile', card: 'from a contact card', none: 'unknown',
}

export function report(source: Pick<DeviceSource, 'label'>, batch: DeviceBatch, known: PersonIn[] = []) {
  const { people, messages, notes, events, linked, strangers, nameless, titles, kept, llm, documents } = rehearse(batch, batch.events?.length ? known : [])
  const given = batch.events ?? []
  const dates = [...batch.messages.map((m) => m.sentAt), ...(batch.notes ?? []).map((x) => x.createdAt), ...given.map((e) => e.startsAt)].sort()
  const mine = batch.messages.filter((m) => m.fromMe)
  const wroteTo = new Set(mine.filter((m) => m.groupId === undefined).map((m) => m.personId)).size
  console.log(`\n${source.label}`)
  if (given.some((e) => e.kind === 'meeting')) {
    console.log(`  ${n(events)} meetings, ${n(given.filter((e) => e.repeats).length)} of them repeating (stored once) and ${n(given.filter((e) => (e.nextAt ?? e.startsAt) > new Date().toISOString()).length)} coming up`)
    console.log(`  ${n(people)} new people you met, and ${n(linked)} who are in your contacts. ${n(nameless)} more you met once are left out, because the invitation has no name`)
  }
  if (given.some((e) => e.kind === 'call')) {
    console.log(`  ${n(given.length)} calls, ${n(given.filter((e) => e.missed).length)} of them missed or not answered, with ${n(new Set(given.flatMap((e) => e.people.map((p) => p.handle))).size)} numbers`)
    console.log(`  ${n(events)} calls are with your contacts. ${n(strangers)} are not, and are only stored if somebody else in your brain has that number`)
  }
  if (batch.people.length) console.log(`  ${n(people)} people${messages ? `, ${n(wroteTo)} of them you wrote to` : ''}`)
  const names = Object.entries(NAME_FROM).map(([source, label]) => [batch.people.filter((p) => p.nameSource === source).length, label] as const).filter(([count]) => count)
  if (names.length) console.log(`  names: ${names.map(([count, label]) => `${n(count)} ${label}`).join(', ')}`)
  const inGroups = batch.messages.filter((m) => m.groupId !== undefined)
  if (messages) console.log(`  ${n(messages)} messages, ${n(mine.length)} from you`)
  if (batch.groups?.length) console.log(`  ${n(inGroups.length)} of them in groups, ${n(inGroups.filter((m) => m.fromMe).length)} from you. ${n(batch.groups.length)} groups, ${n(new Set(inGroups.map((m) => m.groupId)).size)} with messages`)
  if (notes) console.log(`  ${n(notes)} ${batch.notes!.some((x) => x.kind === 'task') ? 'reminders' : 'notes'}, ${n(kept.n)} of them private${kept.unchecked ? `. For ${n(kept.unchecked)} that is because this version can't tell whether they are tagged #private in the app` : ''}`)
  if (dates.length) console.log(`  from ${day(dates[0])} to ${day(dates.at(-1))}`)
  for (const line of batch.remarks ?? []) console.log(`  ${line}`)
  for (const [reason, count] of Object.entries(batch.skipped).sort((a, b) => b[1] - a[1])) console.log(`  left out ${n(count)}: ${reason}`)
  if (batch.maybeSame.length) console.log(`  ${n(batch.maybeSame.length)} may be one of your contacts: same full name, but no phone number or email in common. Not linked`)
  console.log(
    llm.requests
      ? `  Once you let AI read it, "pnpm ingest" would send ${n(llm.messages)} messages to a model: ${n(llm.requests)} requests, about ${n(llm.tokens)} tokens`
      : '  Even if you let AI read it, "pnpm ingest" would send nothing of this to a model',
  )
  if (titles.n) console.log(`  When you let AI look somebody up, it sees their latest titles, of ${n(titles.n)} meetings and calls with about ${n(titles.tokens)} tokens in all. Those marked private in the calendar have no title there`)
  console.log(`  And "pnpm embed" would send ${documents.n ? `${n(documents.n)} documents, about ${n(documents.tokens)} tokens` : 'nothing of this'}`)
}

function clean(dir: string) {
  const copies = removeOldCopies(dir)
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.jsonl(\.writing)?$|-maybe-same\.json$/.test(f)) : []
  for (const f of files) rmSync(join(dir, f))
  rmSync(join(dir, 'slack-cache'), { recursive: true, force: true }) // see server/slack/store.ts
  console.log(`Deleted ${files.length} exported files${copies ? ` and ${copies} old copies` : ''}.`)
}

/** Your address book makes names better, but the other sources also work without it. */
export function bookOf(options: ReadOptions): { book: AddressBook; people: PersonIn[] } | undefined {
  try {
    const { contacts } = readContacts(options)
    return { book: addressBook(contacts), people: contacts.map((c) => ({ source: 'contacts', ...c })) }
  } catch (err) {
    if (!(err instanceof DeviceError)) throw err
    console.log(`Contacts could not be read, so names come from the app only. ${err.message}`)
  }
}

export function groupsOf(value?: string): Groups | undefined {
  if (value === undefined || value === 'none' || value === 'known' || value === 'all') return value
  if (/^[1-9]\d{0,4}$/.test(value)) return Number(value)
  throw new DeviceError('Write --groups as none, known, all, or a number of members')
}

/** Names WhatsApp knows for a phone number, for the other apps. They also work without it. */
function namesOf(options: ReadOptions) {
  try {
    return whatsappNames(options)
  } catch (err) {
    if (!(err instanceof DeviceError)) throw err
    console.log(`Names from WhatsApp could not be read. ${err.message}`)
  }
}

export function main(args: string[], home = homedir(), dir = deviceDir()) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      list: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, groups: { type: 'string' }, answered: { type: 'boolean' }, wide: { type: 'boolean' }, choose: { type: 'boolean' }, clean: { type: 'boolean' }, completed: { type: 'boolean' }, shared: { type: 'boolean' }, people: { type: 'boolean' },
      since: { type: 'string' }, country: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.clean) return clean(dir)
  if (values.help || (!values.list && positionals.length === 0)) return console.log(USAGE)
  if (values.since && !(/^\d{4}-\d\d-\d\d$/.test(values.since) && !Number.isNaN(Date.parse(values.since)))) throw new DeviceError('Write --since as a date, such as 2025-01-01')
  if (values.country && !/^[A-Z]{2}$/.test(values.country)) throw new DeviceError('Write --country as two capital letters, such as DE')
  const options: ReadOptions = { home, dir, since: values.since, groups: groupsOf(values.groups), answered: values.answered, wide: values.wide, country: values.country, completed: values.completed, shared: values.shared, contacts: values.people }
  removeOldCopies(dir)
  if (values.list) return list(options)

  const chosen = positionals.map((name) => {
    const source = SOURCES.find((s) => s.name === name)
    if (!source) throw new DeviceError(`Unknown source "${name}". There is ${NAMES.join(', ')}.`)
    return source
  })
  for (const s of chosen) {
    const state = access(home, s.paths[0])
    if (state === 'missing') throw new DeviceError(`${s.label} is not on this Mac.`)
    if (state === 'denied') throw new NoAccess(`${s.label} can't be read.`)
  }
  const known = chosen.some((s) => [whatsapp, imessage, appleMail, calendar, calls].includes(s)) ? bookOf(options) : undefined
  options.book = known?.book
  options.names = chosen.includes(imessage) ? namesOf(options) : undefined
  const written: string[] = []
  for (const source of chosen) {
    options.without = leftOut(dir, source.name)
    const batch = source.read(options)
    if (values.choose) {
      if (!batch.chats.length) throw new DeviceError(`${source.label} has no chats to choose from.`)
      // One that isn't in the app right now stays left out for when it is back.
      for (const id of options.without) if (!batch.chats.some((c) => c.id === id)) batch.chats.push({ id, name: 'Not there now', group: false, messages: 0 })
      writePrivate(choicesPath(dir, source.name), chatList(batch.chats, options.without))
      console.log(`Open ${relative(process.cwd(), choicesPath(dir, source.name))} and put a "-" in front of every chat you want to leave out.`)
      continue
    }
    report(source, batch, known?.people ?? [])
    if (values['dry-run']) continue
    const path = join(dir, `${source.name}.jsonl`)
    writePrivate(path, toJsonl(batch))
    if (batch.maybeSame.length) writePrivate(join(dir, `${source.name}-maybe-same.json`), maybeSameJson(batch))
    if (batch.own && addMyAddresses(dir, batch.own)) console.log('  Found addresses of yours. If you also export Gmail, run "pnpm ingest:google" again, so that they are not taken for other people.')
    written.push(`data/device/${source.name}.jsonl`)
  }
  if (!written.length) return
  howToImport(written)
}

export function howToImport(written: string[]) {
  console.log('\nExported. To import with Docker running, without sending anything to a model:')
  for (const path of written) console.log(`  docker compose run --rm ingest ${path} --no-llm`)
  console.log('Without Docker, use "pnpm ingest" instead of "docker compose run --rm ingest".\nAfterwards delete the exported files: pnpm ingest:device --clean')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    // A stack trace or a value from a row could show something private.
    console.error(err instanceof DeviceError ? err.message : err instanceof Error && (err as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS') ? err.message : `Something went wrong that this command doesn't know (${err instanceof Error ? err.name : 'error'}).`)
    if (err instanceof NoAccess) console.error(permissionHelp())
    process.exitCode = 1
  }
}
