import { readFileSync } from 'node:fs'
import { emptyBatch, isNameSource, type Source } from './types.ts'

const REQUIRED = {
  person: ['source', 'id', 'name'],
  message: ['source', 'id', 'body', 'sentAt'],
  group: ['source', 'id', 'name'],
  note: ['source', 'id', 'title', 'createdAt'],
} as const

/**
 * Generic format for anything without its own reader. One JSON object per line:
 *   {"type":"person","source":"whatsapp","id":"p1","name":"Ada"}
 *   {"type":"message","source":"whatsapp","id":"m1","personId":"p1","fromMe":false,"body":"Hi","sentAt":"2026-01-01T00:00:00Z"}
 *   {"type":"group","source":"whatsapp","id":"g1","name":"Book club","members":12,"people":["p1"]}
 *   {"type":"message","source":"whatsapp","id":"m2","groupId":"g1","personId":"p1","body":"Hi all","sentAt":"2026-01-01T00:00:00Z"}
 *   {"type":"note","source":"apple-notes","id":"n1","title":"Ideas","body":"...","createdAt":"2026-01-01T00:00:00Z"}
 * In a group, personId is whoever wrote it, and left out with "fromMe": true. A person can also have "nameSource",
 * "phones", "emails" and "aliases" (other ids), and a message "replace": true and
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
      if (!required) throw fail('"type" must be "person", "group", "message" or "note"')
      for (const key of required)
        if (typeof row[key] !== 'string' || !row[key]) throw fail(`"${key}" must be a non-empty string`)
      if (row.type === 'person') {
        const { source, id, name, company, role, email } = row
        for (const key of ['phones', 'emails', 'aliases'])
          if (row[key] !== undefined && !(Array.isArray(row[key]) && row[key].every((v: unknown) => typeof v === 'string'))) throw fail(`"${key}" must be a list of strings`)
        const { phones, emails, aliases, nameSource } = row
        if (nameSource !== undefined && !isNameSource(nameSource)) throw fail('"nameSource" is not one of those in types.ts')
        batch.people.push({ source, id, name, company, role, email, ...(nameSource && { nameSource }), ...(phones && { phones }), ...(emails && { emails }), ...(aliases && { aliases }) })
        return
      }
      if (row.type === 'group') {
        const { source, id, name, members, people = [] } = row
        if (members !== undefined && !(Number.isInteger(members) && members >= 0)) throw fail('"members" must be a whole number')
        if (!(Array.isArray(people) && people.every((v: unknown) => typeof v === 'string'))) throw fail('"people" must be a list of strings')
        ;(batch.groups ??= []).push({ source, id, name, members, people })
        return
      }
      const date = (key: string) => {
        const at = new Date(row[key])
        if (Number.isNaN(at.getTime())) throw fail(`"${key}" is not a date`)
        return at.toISOString()
      }
      if (row.type === 'note') {
        const { source, id, title, body } = row
        if (source === 'world') throw fail('"source" can\'t be "world", which the agents read')
        ;(batch.notes ??= []).push({ source, id, title, body: typeof body === 'string' ? body : '', createdAt: date('createdAt') })
      } else {
        const { source, id, personId = '', fromMe, body, replace, groupId, threadAt } = row
        if (typeof personId !== 'string' || (!personId && !(groupId && fromMe === true))) throw fail('"personId" must be a non-empty string')
        if (groupId !== undefined && !(typeof groupId === 'string' && groupId)) throw fail('"groupId" must be a non-empty string')
        batch.messages.push({ source, id, personId, fromMe: fromMe === true, body, sentAt: date('sentAt'), ...(groupId && { groupId }), ...(threadAt !== undefined && { threadAt: date('threadAt') }), ...(replace === true && { replace }) })
      }
    })
    return batch
  },
}
