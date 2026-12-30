import { readFileSync } from 'node:fs'
import { emptyBatch, type Source } from './types.ts'

const REQUIRED = {
  person: ['source', 'id', 'name'],
  message: ['source', 'id', 'personId', 'body', 'sentAt'],
} as const

/**
 * Generic format for anything without its own reader. One JSON object per line:
 *   {"type":"person","source":"whatsapp","id":"p1","name":"Ada"}
 *   {"type":"message","source":"whatsapp","id":"m1","personId":"p1","fromMe":false,"body":"Hi","sentAt":"2026-01-01T00:00:00Z"}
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
      if (!required) throw fail('"type" must be "person" or "message"')
      for (const key of required)
        if (typeof row[key] !== 'string' || !row[key]) throw fail(`"${key}" must be a non-empty string`)
      if (row.type === 'person') {
        const { source, id, name, company, role, email } = row
        batch.people.push({ source, id, name, company, role, email })
      } else {
        const { source, id, personId, fromMe, body } = row
        const sentAt = new Date(row.sentAt)
        if (Number.isNaN(sentAt.getTime())) throw fail('"sentAt" is not a date')
        batch.messages.push({ source, id, personId, fromMe: fromMe === true, body, sentAt: sentAt.toISOString() })
      }
    })
    return batch
  },
}
