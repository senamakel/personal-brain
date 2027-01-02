import { enqueueFor } from '../agents/queue.ts'
import { AS_IF_ON, hideNames, inheritPrivate, unchanged } from '../ai/access.ts'
import { checkedBy, KeptPrivate } from '../ai/model-fetch.ts'
import { MAX_IN_A_ROW } from '../ai/refusals.ts'
import { whenFree } from '../busy.ts'
import { transaction, type Db } from '../db.ts'
import { llmConfig } from '../llm-config.ts'
import { startTrace } from '../tracing.ts'
import { CLEAN_VERSION, compact, toMarkdown } from './clean.ts'
import type { ChatLine, ExtractionError, Extractor } from './llm.ts'
import { extractRules } from './rules.ts'
import { isMachine } from '../mail/mailbox.ts'
import { hideSecrets } from './secrets.ts'
import { isSensitiveIn } from './sensitive.ts'
import { importAccounts, type AccountOptions } from './accounts.ts'
import { byHandle, importEvents } from './events.ts'
import { closeNotes, finishTasks, importNotes } from './notes.ts'
import { peopleWriter } from './people.ts'
import type { Batch } from './sources/types.ts'

const CHUNK_CHARS = 12_000
const MESSAGE_CHARS = 4_000
const RULES_BATCH = 1_000

const addFact = (db: Db) =>
  db.prepare('INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')

/** Passwords, keys and the like are cut out here, before anything is stored. Ids stay as they are, or nothing would be found again. */
export const withoutSecrets = <B extends Batch>(batch: B): B => ({
  ...batch,
  people: batch.people.map((p) => ({ ...p, name: hideSecrets(p.name), ...(p.role && { role: hideSecrets(p.role) }), ...(p.company && { company: hideSecrets(p.company) }) })),
  messages: batch.messages.map((m) => ({ ...m, body: hideSecrets(m.body) })),
  ...(batch.groups && { groups: batch.groups.map((g) => ({ ...g, name: hideSecrets(g.name) })) }),
  ...(batch.accounts && { accounts: batch.accounts.map((a) => ({ ...a, ...(a.name && { name: hideSecrets(a.name) }) })) }),
  ...(batch.notes && { notes: batch.notes.map((n) => ({ ...n, title: hideSecrets(n.title), body: hideSecrets(n.body), ...(n.path && { path: hideSecrets(n.path) }), ...(n.url && { url: hideSecrets(n.url) }) })) }),
  ...(batch.events && { events: batch.events.map((e) => ({ ...e, ...(e.title && { title: hideSecrets(e.title) }), people: e.people.map((p) => ({ ...p, ...(p.name && { name: hideSecrets(p.name) }) })) })) }),
})

/** Their exports have no message ids, so the reader makes one from the text and the names, and that is another one after somebody changed theirs. */
const ID_FROM_TEXT = ['linkedin']
/** An address book has the whole card, so what is not on it any more is no longer theirs. The other sources only know how they met somebody. */
const WHOLE_CARDS = ['contacts', 'google-contacts']

/** Whether a stored text is what an older reader left of this one: the same lines in the same order, with some missing. */
export function isPartOf(stored: string, whole: string) {
  // Links used to be cut in another way.
  const lines = (text: string) => text.split('\n').map((l) => l.replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').trim()).filter(Boolean)
  const [part, all] = [lines(hideSecrets(stored)), lines(whole)]
  let found = 0
  for (const line of all) if (line === part[found]) found++
  return found === part.length && part.length < all.length
}

/** What is new of one source and one account. The account is null if a reader brought in something that belongs to none. */
export type Added = { source: string; account: number | null; people: number; messages: number; notes: number; events: number }

/** Stage 1: stores people and messages. Importing the same data again changes nothing. */
export function importBatch(db: Db, original: Batch, options: AccountOptions = {}) {
  const batch = withoutSecrets(original)
  return transaction(db, () => {
    const number = (sql: string, ...args: number[]) => (db.prepare(sql).get(...args) as { n: number }).n
    // By id, because two people who turn out to be one make the number of people smaller.
    const lastPerson = number('SELECT coalesce(max(id), 0) AS n FROM people')
    const newPeople = () => number('SELECT count(*) AS n FROM people WHERE id > ?', lastPerson)
    const [lastMessage, lastNote, lastEvent] = ['messages', 'notes', 'events'].map((table) => number(`SELECT coalesce(max(id), 0) AS n FROM ${table}`))
    const messagesBefore = number('SELECT count(*) AS n FROM messages')
    const { last } = db.prepare('SELECT coalesce(max(id), 0) AS last FROM people').get() as { last: number }

    const accounts = importAccounts(db, batch, options)
    const inAccount = db.prepare('INSERT INTO person_accounts VALUES (?, ?) ON CONFLICT DO NOTHING')
    const link = (person: number, account: number | null | undefined) => account != null && inAccount.run(person, account)
    const storePerson = peopleWriter(db)
    const findPerson = db.prepare('SELECT id FROM people WHERE source = ? AND external_id = ?')
    // One that came in before groups were kept apart learns which group it is from.
    const insertMessage = db.prepare(`
      INSERT INTO messages (person_id, channel, external_id, from_me, body, sent_at, group_id, thread_at, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (channel, external_id) DO UPDATE SET group_id = excluded.group_id, person_id = excluded.person_id
        WHERE excluded.group_id IS NOT NULL AND group_id IS NOT excluded.group_id`)
    const storeGroup = db.prepare(`
      INSERT INTO groups (source, external_id, name, members, account_id) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (source, external_id) DO UPDATE SET name = excluded.name, members = coalesce(excluded.members, members), account_id = coalesce(account_id, excluded.account_id) RETURNING id`)
    // Of a group that two of your accounts are in, a file only knows the people of its own.
    const leaveGroup = db.prepare('DELETE FROM group_members WHERE group_id = ?1 AND person_id NOT IN (SELECT person_id FROM person_accounts WHERE account_id <> ?2)')
    const accountOf = db.prepare('SELECT account_id AS account FROM messages WHERE channel = ? AND external_id = ?')
    const moveMessage = db.prepare('UPDATE messages SET account_id = ?1 WHERE channel = ?2 AND external_id = ?3 AND account_id IS NOT ?1')
    const joinGroup = db.prepare('INSERT INTO group_members VALUES (?, ?) ON CONFLICT DO NOTHING')
    const addContact = db.prepare("INSERT INTO facts (person_id, kind, value, origin) VALUES (?, ?, ?, 'rule') ON CONFLICT DO NOTHING")
    // An edited message is cleaned and read again, and what was found in the old text goes.
    const edit = db.prepare(`
      UPDATE messages SET body = ?1, clean_body = NULL, extracted_at = NULL WHERE channel = ?2 AND external_id = ?3 AND body <> ?1 RETURNING id`)
    const forget = db.prepare('DELETE FROM facts WHERE message_id = ?')
    const storedText = db.prepare('SELECT id, body FROM messages WHERE channel = ? AND external_id = ?')
    // Only a secret less in it than before: cleaned again, but no model has to read it again.
    const hide = db.prepare('UPDATE messages SET body = ?, clean_version = 0 WHERE id = ?')
    const sameMoment = db.prepare('SELECT external_id AS id, body FROM messages WHERE channel = ? AND person_id = ? AND from_me = ? AND sent_at = ? AND id <= ?')
    const dropContacts = db.prepare(`
      DELETE FROM facts WHERE person_id = ?1 AND kind = ?2 AND origin = 'rule' AND message_id IS NULL AND lower(value) NOT IN (SELECT lower(value) FROM json_each(?3)) RETURNING value`)
    const inOtherAccounts = db.prepare('SELECT 1 FROM person_accounts WHERE person_id = ? AND account_id IS NOT ?')
    const mainEmail = db.prepare('UPDATE people SET email = ?1 WHERE id = ?2 AND lower(email) = lower(?3)')

    const me = storePerson({ source: 'manual', id: 'me', name: 'Me' })
    const touched = new Set<number>()
    const known = batch.people.some((p) => p.unlessKnown) ? byHandle(db) : undefined
    for (const p of batch.people) {
      if (p.unlessKnown && !findPerson.get(p.source, p.id) && p.emails?.some((email) => known!.has(email))) continue
      const id = storePerson(p)
      touched.add(id)
      link(id, accounts.of(p))
      if (WHOLE_CARDS.includes(p.source) && p.phones && p.emails && !inOtherAccounts.get(id, accounts.of(p) ?? null)) {
        dropContacts.all(id, 'phone', JSON.stringify(p.phones))
        for (const { value } of dropContacts.all(id, 'email', JSON.stringify(p.emails)) as { value: string }[]) mainEmail.run(p.emails[0] ?? null, id, value)
      }
      for (const phone of p.phones ?? []) addContact.run(id, 'phone', phone)
      for (const email of p.emails ?? []) addContact.run(id, 'email', email)
    }
    const groupIds = new Map<string, number>()
    for (const g of batch.groups ?? []) {
      const account = accounts.need(g)
      const { id } = storeGroup.get(g.source, accounts.idOf('groups', g, account, undefined, g.name), g.name, g.members ?? null, account) as { id: number }
      groupIds.set(`${account} ${g.source} ${g.id}`, id)
      groupIds.set(`${g.source} ${g.id}`, id)
      leaveGroup.run(id, account)
      for (const member of g.people) {
        const person = findPerson.get(g.source, member) as { id: number } | undefined
        if (person) joinGroup.run(id, person.id)
      }
    }
    for (const m of batch.messages) {
      const account = accounts.need(m)
      const group = m.groupId === undefined ? null : groupIds.get(`${account} ${m.source} ${m.groupId}`) ?? groupIds.get(`${m.source} ${m.groupId}`)
      if (group === undefined) throw new Error(`Message ${m.id} refers to an unknown ${m.source} group`)
      const person = group !== null && m.fromMe ? { id: me } : (findPerson.get(m.source, m.personId) as { id: number } | undefined)
      if (!person) throw new Error(`Message ${m.id} refers to unknown ${m.source} person ${m.personId}`)
      touched.add(person.id)
      if (person.id !== me) link(person.id, account)
      let externalId = accounts.idOf('messages', m, account, m.sentAt, m.body)
      if (ID_FROM_TEXT.includes(m.source) && !storedText.get(m.source, externalId)) {
        const same = (sameMoment.all(m.source, person.id, m.fromMe ? 1 : 0, m.sentAt, lastMessage) as { id: string; body: string }[]).find((s) => s.body === m.body || hideSecrets(s.body) === m.body)
        if (same) externalId = same.id
      }
      insertMessage.run(person.id, m.source, externalId, m.fromMe ? 1 : 0, m.body, m.sentAt, group, m.threadAt ?? null, account)
      if (accounts.claimed.has(m.source) && accounts.follows(m.source, (accountOf.get(m.source, externalId) as { account: number | null }).account)) moveMessage.run(account, m.source, externalId)
      if (!m.replace && !m.repair) continue
      const old = storedText.get(m.source, externalId) as { id: number; body: string }
      if (old.body === m.body) continue
      if (hideSecrets(old.body) === m.body) {
        hide.run(m.body, old.id)
        continue
      }
      if (!m.replace && !isPartOf(old.body, m.body)) continue
      const edited = edit.get(m.body, m.source, externalId) as { id: number } | undefined
      if (edited) forget.run(edited.id)
    }
    const notes = importNotes(db, batch.notes ?? [], accounts)
    finishTasks(db, batch, accounts)
    closeNotes(db, batch.closed ?? [], accounts)
    const { touched: met, ...events } = importEvents(db, batch, accounts)
    // Rows that moved to the account they are really from leave people behind in the one that had them all.
    for (const account of accounts.claimed.values())
      db.prepare(`DELETE FROM person_accounts AS x WHERE account_id = ?1 AND EXISTS (SELECT 1 FROM person_accounts WHERE person_id = x.person_id AND account_id <> ?1)
        AND NOT EXISTS (SELECT 1 FROM messages WHERE person_id = x.person_id AND account_id = ?1)`).run(account)
    for (const id of met) touched.add(id)
    // After the meetings, which add people too.
    inheritPrivate(db, last)

    // Link everyone to me; more messages, meetings and calls make a stronger tie (1 to about 5).
    const connect = db.prepare(`
      INSERT INTO connections (source_id, target_id, strength)
      SELECT ?1, ?2, 1 + log10(1 + (SELECT count(*) FROM direct_messages WHERE person_id = ?2) + (SELECT count(*) FROM contacts WHERE person_id = ?2)) WHERE true
      ON CONFLICT (source_id, target_id, kind) DO UPDATE SET strength = excluded.strength`)
    for (const id of touched) if (id !== me) connect.run(me, id)

    const added = db.prepare(`
      SELECT source, account, sum(kind = 'p') AS people, sum(kind = 'm') AS messages, sum(kind = 'n') AS notes, sum(kind = 'e') AS events FROM (
        SELECT source, (SELECT min(account_id) FROM person_accounts WHERE person_id = people.id) AS account, 'p' AS kind FROM people WHERE id > ? AND source <> 'manual'
        UNION ALL SELECT channel, account_id, 'm' FROM messages WHERE id > ? UNION ALL SELECT scope, account_id, 'n' FROM notes WHERE id > ? UNION ALL SELECT source, account_id, 'e' FROM events WHERE id > ?) GROUP BY 1, 2`,
    ).all(lastPerson, lastMessage, lastNote, lastEvent) as Added[]
    // Those in the file from which nothing was new, too.
    for (const { source, account } of accounts.all) if (!added.some((a) => a.source === source && a.account === account)) added.push({ source, account, people: 0, messages: 0, notes: 0, events: 0 })
    return { people: newPeople(), messages: number('SELECT count(*) AS n FROM messages') - messagesBefore, notes, ...events, byAccount: added }
  })
}

/**
 * Stage 2: turns messages into clean Markdown and runs the rule-based extractors. Also redoes those cleaned
 * by older rules. That leaves extracted_at alone, so none of them is paid for twice.
 */
export function runRules(db: Db) {
  const pending = db.prepare('SELECT id, person_id, channel, from_me, body FROM messages WHERE id > ? AND (clean_body IS NULL OR clean_version < ?) ORDER BY id LIMIT ?')
  const setClean = db.prepare('UPDATE messages SET clean_body = ?, clean_version = ? WHERE id = ?')
  const insertFact = addFact(db)
  // Found before the filter for one-time codes and bank messages existed.
  const forget = db.prepare('DELETE FROM facts WHERE message_id = ?')
  let messages = 0
  let facts = 0
  let last = 0
  for (;;) {
    const rows = pending.all(last, CLEAN_VERSION, RULES_BATCH) as { id: number; person_id: number; channel: string; from_me: number; body: string }[]
    if (rows.length === 0) {
      forgetServices(db)
      return { messages, facts }
    }
    transaction(db, () => {
      for (const row of rows) {
        // An empty clean_body is one that no agent, chat, fact extractor or search document reads.
        const sensitive = isSensitiveIn(row.channel, row.body)
        if (sensitive) forget.run(row.id)
        const prose = sensitive ? '' : hideSecrets(toMarkdown(row.body))
        // My own email or links say nothing about the other person.
        if (!row.from_me)
          for (const f of extractRules(prose))
            facts += Number(insertFact.run(row.person_id, row.id, f.kind, f.value, 'rule').changes)
        setClean.run(hideSecrets(compact(prose)), CLEAN_VERSION, row.id)
      }
    })
    messages += rows.length
    last = rows.at(-1)!.id
  }
}

/** What only a person has. From the mail of a service, it is mostly about you or somebody else. */
const PERSONAL = ['role', 'company', 'location', 'skill', 'interest', 'relationship']
const SHARED = /^(?:support|team|news|info|hello|billing|updates|marketing|service|admin)$/i
/** Whose mail a program sends: a no-reply or shared address, or "Ada via DocuSign". Nobody you ever wrote to. */
function services(db: Db) {
  const rows = db
    .prepare(`SELECT id, name, email FROM people p WHERE (email LIKE '%@%' OR name LIKE '% via %') AND NOT EXISTS (SELECT 1 FROM direct_messages WHERE person_id = p.id AND from_me = 1)`)
    .all() as { id: number; name: string; email: string | null }[]
  return new Set(rows.filter(({ name, email }) => / via \S/i.test(name) || (email && (isMachine(email) || SHARED.test(email.split('@')[0])))).map((r) => r.id))
}
/** Removes what models took for facts about them before this was checked. */
function forgetServices(db: Db) {
  db.prepare(`DELETE FROM facts WHERE origin <> 'rule' AND message_id IS NOT NULL AND kind IN (SELECT value FROM json_each(?)) AND person_id IN (SELECT value FROM json_each(?))`)
    .run(JSON.stringify(PERSONAL), JSON.stringify([...services(db)]))
}

type Pending = { id: number; personId: number; groupId: number | null; source: string; fromMe: number; sentAt: string; text: string }

/**
 * Cuts unprocessed messages into chunks small enough for one request, each from one chat or one group, latest conversations first. Leaves out
 * what this model could not read a short while ago, or several times. What was only put back comes last, so that it holds nothing up.
 */
function pendingChunks(db: Db, source: string | null = null, asIfOn = false, model = llmConfig()?.model ?? ''): Pending[][] {
  const rows = db
    .prepare(
      `SELECT id, person_id AS personId, group_id AS groupId, channel AS source, from_me AS fromMe, sent_at AS sentAt, substr(clean_body, 1, ${MESSAGE_CHARS}) AS text
       FROM ${asIfOn ? AS_IF_ON : 'ai_messages'} WHERE extracted_at IS NULL AND clean_body IS NOT NULL AND (?1 IS NULL OR channel = ?1)
         AND id NOT IN (SELECT message_id FROM extract_failures WHERE model = ?2 AND retry_at > ?3)
       ORDER BY max(sent_at) OVER (PARTITION BY group_id, iif(group_id IS NULL, person_id, NULL)) DESC, group_id, iif(group_id IS NULL, person_id, NULL), coalesce(thread_at, sent_at), sent_at, id`,
    )
    .iterate(source, model, Date.now()) as Iterable<Pending>
  const chunks: Pending[][] = []
  let size = 0
  for (const row of rows) {
    const current = chunks.at(-1)
    const same = current && current[0].groupId === row.groupId && (row.groupId !== null || current[0].personId === row.personId)
    if (!current || !same || size + row.text.length > CHUNK_CHARS) {
      chunks.push([row])
      size = row.text.length
    } else {
      current.push(row)
      size += row.text.length
    }
  }
  const failed = new Set((db.prepare('SELECT message_id AS id FROM extract_failures WHERE model = ?').all(model) as { id: number }[]).map((r) => r.id))
  if (!failed.size) return chunks
  const last = (chunk: Pending[]) => Number(chunk.some((m) => failed.has(m.id)))
  return chunks.sort((a, b) => last(a) - last(b))
}

const DAY_MS = 86_400_000
/** How long to wait after each failure before paying for another try. After the last one, only an edit or another model gives a new one. */
const RETRY_AFTER_DAYS = [1, 7]
const NEVER = Date.UTC(9999, 0)

/**
 * Notes that these messages could not be read. `skipped` ones only wait behind the others. Neither is it a failure yet the first time in `doubt`:
 * then nothing else was read either, so it can be the settings, and nobody should have to wait a day once those are right.
 */
function rememberFailure(db: Db, chunk: Pending[], model: string, why: 'failed' | 'doubt' | 'skipped', now = Date.now()) {
  const known = db.prepare('SELECT failures FROM extract_failures WHERE message_id = ? AND model = ?')
  const upsert = db.prepare(`INSERT INTO extract_failures VALUES (?, ?, ?, ?) ON CONFLICT (message_id) DO UPDATE SET
    model = excluded.model, failures = excluded.failures, retry_at = excluded.retry_at`)
  transaction(db, () => {
    for (const { id } of chunk) {
      const row = known.get(id, model) as { failures: number } | undefined
      const before = row?.failures ?? 0
      const later = why === 'skipped' || (why === 'doubt' && !row)
      const days = RETRY_AFTER_DAYS[before]
      upsert.run(id, model, later ? before : before + 1, later ? 0 : days === undefined ? NEVER : now + days * DAY_MS)
    }
  })
}

/** Whether a chunk has any real words from the other person. */
const worthReading = (chunk: Pending[]) =>
  chunk.filter((m) => !m.fromMe).map((m) => m.text.replace(/\[(?:code|blob|secret)\]|https?:\/\/\S+|[^\p{L}]/gu, '')).join('').length >= 15

/** What stage 3 would send if it ran now, or if this source were switched on. A token is about four characters. */
export function estimateLlm(db: Db, source: string | null = null, asIfOn = false) {
  const chunks = pendingChunks(db, source, asIfOn).filter(worthReading)
  const messages = chunks.flat()
  const PROMPT_CHARS = 2_000
  const LINE_CHARS = 25 // number, date and sender
  const chars = messages.reduce((sum, m) => sum + m.text.length + LINE_CHARS, 0) + chunks.length * PROMPT_CHARS
  return { requests: chunks.length, messages: messages.length, tokens: Math.ceil(chars / 4) }
}

export type ExtractOptions = {
  /** Only messages from this one */
  source?: string
  /** Most LLM requests to make. */
  limit?: number
  concurrency?: number
  onProgress?: (done: number, total: number) => void
}

/** An answer that can't be used is paid for, so a chunk is only cut in half this often to find out what the matter is. */
const MAX_PAID_CUTS = 2

/**
 * Stage 3: asks the LLM for facts. Failed chunks stay pending, so running again resumes. A chunk that the model refuses or can't answer is cut in
 * half until the rest of it is read, and what is left is remembered, so that it neither stops the others nor costs something on every run.
 */
export async function runLlm(db: Db, extractor: Extractor, options: ExtractOptions = {}) {
  const { source = null, limit = Infinity, concurrency = 6, onProgress } = options
  const insertFact = addFact(db)
  const markDone = db.prepare('UPDATE messages SET extracted_at = CURRENT_TIMESTAMP WHERE id = ?')

  const { model } = extractor
  const machines = services(db)
  const all = pendingChunks(db, source, false, model)
  const useful = all.filter(worthReading)
  transaction(db, () => {
    for (const chunk of all) if (!worthReading(chunk)) for (const m of chunk) markDone.run(m.id)
  })

  const queue = useful.slice(0, limit)
  /** The queue was read when the run started, and a big one takes hours. */
  const allowed = db.prepare('SELECT id FROM ai_messages WHERE id IN (SELECT value FROM json_each(?))')
  const readable = (chunk: Pending[]) => {
    const ids = new Set((allowed.all(JSON.stringify(chunk.map((m) => m.id))) as { id: number }[]).map((m) => m.id))
    return chunk.filter((m) => ids.has(m.id))
  }
  const result = { requests: queue.length, facts: 0, failed: 0, /** Kept away from AI while this ran */ dropped: 0, remaining: 0, tokens: 0, cost: 0, error: '' }
  let next = 0
  let done = 0
  let stop = false
  let sent = 0
  let read = 0
  let failedInARow = 0
  /** How often the most cut chunk among those was cut */
  let deepest = 0
  const workers = Math.min(concurrency, queue.length)
  /** How often a chunk was cut out of a bigger one */
  const cuts = new WeakMap<Pending[], number>()
  const refused: Pending[] = []
  const skipped: Pending[] = []
  const forgetFailure = db.prepare('DELETE FROM extract_failures WHERE message_id = ?')
  const worker = async () => {
    // The pieces of a chunk are requests too, and the limit is what somebody wants to pay for.
    while (!stop && next < queue.length && sent < limit) {
      let chunk = queue[next++]
      const cut = cuts.get(chunk) ?? 0
      const check = unchanged(db)
      // Of a group, what the others wrote is still wanted.
      chunk = readable(chunk)
      if (!chunk.length) {
        result.dropped++
        onProgress?.(++done, queue.length)
        continue
      }
      sent++
      const hide = hideNames(db)
      const writers = [...new Set(chunk.filter((m) => !m.fromMe).map((m) => m.personId))]
      const lines: ChatLine[] = chunk.map((m) => ({
        fromMe: Boolean(m.fromMe), sentAt: m.sentAt, text: hide(m.text), ...(m.groupId !== null && !m.fromMe && { writer: writers.indexOf(m.personId) + 1 }),
      }))
      const { source, groupId } = chunk[0]
      const personId = groupId === null ? chunk[0].personId : undefined
      const trace = startTrace('fact-extractor', { stage: 'extract', source, personId, items: chunk.length })
      try {
        const { facts, tokens, cost } = await checkedBy(check, () => extractor.extract(lines, trace))
        trace.end()
        result.tokens += tokens
        result.cost += cost
        read++
        failedInARow = deepest = 0
        const stored = await whenFree(() => transaction(db, () => {
          // It was on its way when you kept somebody in it private. Nothing of it is stored.
          if (readable(chunk).length < chunk.length) return false
          let found = 0
          for (const f of facts) {
            const { personId, id, fromMe, groupId } = chunk[f.line]
            // In a group, my messages are not in anybody's chat.
            if (groupId !== null && fromMe) continue
            if (machines.has(personId) && PERSONAL.includes(f.kind)) continue
            const { changes } = insertFact.run(personId, id, f.kind, f.value, extractor.model)
            found += Number(changes)
            if (changes) enqueueFor(db, personId, f.kind, Date.now(), groupId !== null)
          }
          for (const m of chunk) {
            markDone.run(m.id)
            forgetFailure.run(m.id)
          }
          return { found }
        }))
        if (!stored) {
          queue.push(chunk)
          continue
        }
        result.facts += stored.found
      } catch (thrown) {
        const err = thrown as ExtractionError
        trace.end(err)
        // Every try was paid for, also those that led to nothing.
        result.tokens += err?.tokens ?? 0
        result.cost += err?.cost ?? 0
        if (err instanceof KeptPrivate) {
          // Stopped before a retry. Looks again whether it was about this chat.
          queue.push(chunk)
          continue
        }
        // A bad key or model name will fail every time, so don't work through the queue. Many failures with nothing in between mean the same.
        const problem = err?.problem
        // That the pieces of an unusable chunk fail as well says nothing new.
        if (!(problem === 'unusable' && cut)) failedInARow++
        deepest = Math.max(deepest, cut)
        // One bad message is refused again with every half it is in, and that by each of the workers at once. A service that refuses everything gets there too.
        if (err?.fatal || failedInARow >= MAX_IN_A_ROW + (problem === 'refused' ? workers * (deepest + 1) - 1 : 0)) stop = true
        if (!stop && problem && chunk.length > 1 && (problem === 'refused' || cut < MAX_PAID_CUTS)) {
          const half = Math.ceil(chunk.length / 2)
          const pieces = [chunk.slice(0, half), chunk.slice(half)]
          for (const piece of pieces) cuts.set(piece, cut + 1)
          // The good half of a refused one shows at once that the service works, and it costs nothing. What has to be paid for twice comes last.
          if (problem === 'refused') queue.splice(next, 0, ...pieces)
          else queue.push(...pieces)
        } else {
          result.failed++
          result.error ||= err instanceof Error ? err.message : String(err)
          if (problem === 'unusable') await whenFree(() => rememberFailure(db, chunk, model, 'failed'))
          else if (problem) (chunk.length > 1 ? skipped : refused).push(...chunk)
        }
      }
      onProgress?.(++done, queue.length)
    }
  }
  await Promise.all(Array.from({ length: workers }, worker))
  // Pieces that were not sent any more. Their chat comes last next time, or it would hold up the others again.
  skipped.push(...queue.slice(next).filter((chunk) => cuts.has(chunk)).flat())
  if (skipped.length) await whenFree(() => rememberFailure(db, skipped, model, 'skipped'))
  if (refused.length) await whenFree(() => rememberFailure(db, refused, model, read ? 'failed' : 'doubt'))
  result.remaining = pendingChunks(db, source, false, model).length
  return result
}
