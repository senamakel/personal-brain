import { readFileSync } from 'node:fs'
import { emptyBatch, isNameSource, type Source } from './types.ts'

const REQUIRED = {
  account: ['source', 'handle'],
  person: ['source', 'id', 'name'],
  message: ['source', 'id', 'body', 'sentAt'],
  group: ['source', 'id', 'name'],
  note: ['source', 'id', 'title', 'createdAt'],
  event: ['source', 'id', 'kind', 'startsAt'],
  finished: ['source', 'id'],
  closed: ['source', 'id'],
  present: ['source'],
  complete: ['source', 'from'],
} as const

/**
 * Generic format for anything without its own reader. One JSON object per line:
 *   {"type":"person","source":"whatsapp","id":"p1","name":"Ada"}
 *   {"type":"message","source":"whatsapp","id":"m1","personId":"p1","fromMe":false,"body":"Hi","sentAt":"2026-01-01T00:00:00Z"}
 *   {"type":"group","source":"whatsapp","id":"g1","name":"Book club","members":12,"people":["p1"]}
 *   {"type":"message","source":"whatsapp","id":"m2","groupId":"g1","personId":"p1","body":"Hi all","sentAt":"2026-01-01T00:00:00Z"}
 *   {"type":"note","source":"apple-notes","id":"n1","title":"Ideas","body":"...","createdAt":"2026-01-01T00:00:00Z"}
 *   {"type":"event","source":"calendar","id":"e1","kind":"meeting","title":"Lunch","startsAt":"2026-01-01T12:00:00Z","people":[{"handle":"ada@orbit.example","counts":true}]}
 *   {"type":"account","source":"whatsapp","handle":"+491510000000","name":"Work"}
 * The last one says whose data of that source this is, and belongs in every file if you have several accounts there. With several in one
 * file, give each other line "account" with the handle. A note can have "kind": "task", "done" and "due", and also "editedAt", "url", "path", "partial", "mentions" and "private". "finished", "present" and "complete" lines say what is over, and "closed" ones what no model may read any more, see types.ts.
 * In a group, personId is whoever wrote it, and left out with "fromMe": true. A person can also have "nameSource",
 * "phones", "emails" and "aliases" (other ids), and a message "replace": true or "repair": true and
 * for a reply "threadAt", when its thread started, see types.ts.
 */
export const jsonl: Source = {
  name: 'jsonl',
  detect: (path) => path.endsWith('.jsonl'),
  read(path) {
    const batch = emptyBatch()
    readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
      if (!line.trim()) return
      const fail = (why: string) => new Error(`${path}:${i + 1}: ${why}`)
      let row: any
      try {
        row = JSON.parse(line)
      } catch {
        throw fail('not valid JSON')
      }
      const required = REQUIRED[row?.type as keyof typeof REQUIRED]
      if (!required) throw fail('"type" must be "person", "group", "message", "note", "event", "account", "finished", "present", "closed" or "complete"')
      for (const key of required)
        if (typeof row[key] !== 'string' || !row[key]) throw fail(`"${key}" must be a non-empty string`)
      if (row.account !== undefined && !(typeof row.account === 'string' && row.account)) throw fail('"account" must be a non-empty string')
      const from = row.account && { account: row.account as string }
      if (row.type === 'account') {
        if (row.name !== undefined && typeof row.name !== 'string') throw fail('"name" must be a string')
        return void (batch.accounts ??= []).push({ source: row.source, handle: row.handle, ...(row.name && { name: row.name }) })
      }
      if (row.type === 'person') {
        const { source, id, name, company, role, email } = row
        for (const key of ['phones', 'emails', 'aliases'])
          if (row[key] !== undefined && !(Array.isArray(row[key]) && row[key].every((v: unknown) => typeof v === 'string'))) throw fail(`"${key}" must be a list of strings`)
        const { phones, emails, aliases, nameSource, unlessKnown } = row
        if (nameSource !== undefined && !isNameSource(nameSource)) throw fail('"nameSource" is not one of those in types.ts')
        batch.people.push({ source, id, name, company, role, email, ...(nameSource && { nameSource }), ...(phones && { phones }), ...(emails && { emails }), ...(aliases && { aliases }), ...(unlessKnown === true && { unlessKnown }), ...from })
        return
      }
      if (row.type === 'group') {
        const { source, id, name, members, people = [] } = row
        if (members !== undefined && !(Number.isInteger(members) && members >= 0)) throw fail('"members" must be a whole number')
        if (!(Array.isArray(people) && people.every((v: unknown) => typeof v === 'string'))) throw fail('"people" must be a list of strings')
        ;(batch.groups ??= []).push({ source, id, name, members, people, ...from })
        return
      }
      const date = (key: string) => {
        const at = new Date(row[key])
        if (Number.isNaN(at.getTime())) throw fail(`"${key}" is not a date`)
        return at.toISOString()
      }
      if (row.type === 'finished') return void (batch.finished ??= []).push({ source: row.source, id: row.id, ...from })
      if (row.type === 'closed') return void (batch.closed ??= []).push({ source: row.source, id: row.id, ...from })
      if (row.type === 'present') {
        if (!(Array.isArray(row.ids) && row.ids.every((v: unknown) => typeof v === 'string'))) throw fail('"ids" must be a list of strings')
        return void (batch.present ??= []).push({ source: row.source, ids: row.ids, ...from })
      }
      if (row.type === 'complete') return void (batch.complete ??= []).push({ source: row.source, from: date('from'), ...from })
      if (row.type === 'event') {
        const { source, id, kind, uid, title, allDay, repeats, others, people = [], fromMe, missed } = row
        if (kind !== 'meeting' && kind !== 'call') throw fail('"kind" must be "meeting" or "call"')
        if (repeats !== undefined && !['daily', 'weekly', 'monthly', 'yearly'].includes(repeats)) throw fail('"repeats" must be "daily", "weekly", "monthly" or "yearly"')
        if (!Array.isArray(people) || !people.every((p) => typeof p?.handle === 'string' && p.handle)) throw fail('"people" must be a list, each with a "handle"')
        const at = (key: string) => (row[key] === undefined ? undefined : allDay === true ? date(key).slice(0, 10) : date(key))
        ;(batch.events ??= []).push({
          source, id, kind, uid, title, startsAt: at('startsAt')!, endsAt: at('endsAt'), allDay: allDay === true, repeats, lastAt: at('lastAt'), nextAt: at('nextAt'),
          others: Number.isInteger(others) ? others : people.length, people: people.map((p) => ({ handle: p.handle, name: typeof p.name === 'string' ? p.name : undefined, counts: p.counts === true })),
          fromMe: fromMe === true, missed: missed === true, private: row.private === true, ...from,
        })
        return
      }
      if (row.type === 'note') {
        const { source, id, title, body, kind, done, due, url, path, partial, mentions } = row
        if (source === 'world') throw fail('"source" can\'t be "world", which holds your own notes')
        // It becomes a link in the dashboard.
        if (url !== undefined && !(typeof url === 'string' && /^https:\/\/[^\s"<>]+$/.test(url))) throw fail('"url" must start with https://')
        if (path !== undefined && typeof path !== 'string') throw fail('"path" must be a string')
        if (mentions !== undefined && !(Array.isArray(mentions) && mentions.every((v: unknown) => typeof v === 'string'))) throw fail('"mentions" must be a list of strings')
        ;(batch.notes ??= []).push({ source, id, title, body: typeof body === 'string' ? body : '', createdAt: date('createdAt'), ...(row.editedAt !== undefined && { editedAt: date('editedAt') }), ...(url && { url }), ...(path && { path }), ...(partial === true && { partial }), ...(mentions?.length && { mentions }), ...(typeof row.private === 'boolean' && { private: row.private }), ...(kind === 'task' && { kind, done: done === true, ...(due && { due: date('due').slice(0, 10) }) }), ...from })
      } else {
        const { source, id, personId = '', fromMe, body, replace, repair, groupId, threadAt } = row
        if (typeof personId !== 'string' || (!personId && !(groupId && fromMe === true))) throw fail('"personId" must be a non-empty string')
        if (groupId !== undefined && !(typeof groupId === 'string' && groupId)) throw fail('"groupId" must be a non-empty string')
        batch.messages.push({ source, id, personId, fromMe: fromMe === true, body, sentAt: date('sentAt'), ...(groupId && { groupId }), ...(threadAt !== undefined && { threadAt: date('threadAt') }), ...(replace === true && { replace }), ...(repair === true && { repair }), ...from })
      }
    })
    return batch
  },
}
