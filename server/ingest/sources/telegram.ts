import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyBatch, skip, type Source } from './types.ts'

type Entity = string | { type: string; text: string }
type Chat = {
  id: number
  type: string
  name?: string | null
  messages: { id: number; type: string; date_unixtime?: string; edited_unixtime?: string; date: string; from_id?: string; text: string | Entity[] }[]
}

/** Flattens Telegram's rich text, fencing code so the cleaner can strip it. */
function toText(text: string | Entity[]) {
  if (typeof text === 'string') return text
  return text
    .map((e) => {
      if (typeof e === 'string') return e
      return e.type === 'pre' ? `\n\`\`\`\n${e.text}\n\`\`\`\n` : e.type === 'code' ? `\`${e.text}\`` : e.text
    })
    .join('')
}

const resolve = (path: string) => (path.endsWith('.json') ? path : join(path, 'result.json'))

/** Reads result.json from Telegram Desktop's "Export Telegram data" (JSON), or a single exported chat. */
export const telegram: Source = {
  name: 'telegram',
  detect: (path) => existsSync(resolve(path)),
  read(path) {
    const batch = emptyBatch()
    const source = 'telegram'
    const data = JSON.parse(readFileSync(resolve(path), 'utf8'))
    const chats: Chat[] = data.chats?.list ?? (Array.isArray(data.messages) ? [data] : undefined)
    if (!chats) throw new Error(`${path}: not a Telegram JSON export`)

    // Only a full export has this. The number stays the same whatever you change about the account.
    const me = data.personal_information
    if (me?.user_id) batch.accounts = [{ source, handle: String(me.user_id), ...((me.first_name || me.last_name) && { name: [me.first_name, me.last_name].filter(Boolean).join(' ') }) }]

    for (const chat of chats) {
      if (chat.type !== 'personal_chat') {
        skip(batch, `in a ${chat.type.replaceAll('_', ' ')}`, chat.messages.length)
        continue
      }
      const them = `user${chat.id}`
      batch.people.push({ source, id: them, name: chat.name || 'Deleted account', ...(!chat.name && { nameSource: 'none' as const }) })
      for (const m of chat.messages) {
        const body = toText(m.text ?? '').trim()
        if (m.type !== 'message' || !body) {
          skip(batch, 'no text (media, calls)')
          continue
        }
        const sentAt = m.date_unixtime ? new Date(Number(m.date_unixtime) * 1000) : new Date(m.date)
        batch.messages.push({
          source,
          id: `${chat.id}:${m.id}`,
          personId: them,
          fromMe: m.from_id !== them,
          body,
          sentAt: sentAt.toISOString(),
          ...(m.edited_unixtime && { replace: true }),
        })
      }
    }
    return batch
  },
}
