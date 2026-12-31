import type { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { forAi, hideNames } from '../ai/access.ts'
import { answer, type LIMITS } from '../chat/agent.ts'
import { addUsage, knownLinks, saveUsage, textOf } from '../chat/store.ts'
import { whenFree, type Db } from '../db.ts'
import { sourceLabel } from '../documents/build.ts'
import { openInOf } from '../open-in.ts'
import { startTrace } from '../tracing.ts'

type Person = { id: number; name: string; source: string; external_id: string | null; email: string | null; last: string | null }
type Message = { id: number; personId: number; name: string; source: string; fromMe: number; at: string; groupName: string | null }

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const LINK = /\[([^[\]]*)\]\((person|message):(\d+)(?:-\d+)?\)/g

/** Links that only the dashboard can open become numbers, with a list of what they stand for below the text. */
export function withSources(all: Db, text: string) {
  const db = forAi(all)
  const person = db.prepare('SELECT id, name, source, external_id, email, (SELECT max(sent_at) FROM direct_messages WHERE person_id = people.id) AS last FROM people WHERE id = ?')
  const message = db.prepare(
    `SELECT m.id, m.person_id AS personId, p.name, m.channel AS source, m.from_me AS fromMe, m.sent_at AS at, g.name AS groupName
     FROM messages m JOIN people p ON p.id = m.person_id LEFT JOIN groups g ON g.id = m.group_id WHERE m.id = ?`,
  )
  const opens = (id: number) => {
    const row = person.get(id) as Person | undefined
    const link = row && openInOf(db, row)
    return link ? `. ${link.label}: ${link.url}` : ''
  }
  const describe = (kind: string, id: number) => {
    if (kind === 'person') {
      const p = person.get(id) as Person | undefined
      return p && `${oneLine(p.name)}, on ${sourceLabel(p.source)}, ${p.last ? `last message ${p.last.slice(0, 10)}` : 'no messages'} (person_id ${p.id})${opens(p.id)}`
    }
    const m = message.get(id) as Message | undefined
    if (!m) return
    const where = `on ${sourceLabel(m.source)}, ${m.at.slice(0, 10)} (message_id ${m.id}, person_id ${m.personId})`
    if (m.groupName !== null) return `Message from ${m.fromMe ? 'the user' : oneLine(m.name)} in the group "${oneLine(m.groupName)}" ${where}`
    return `Message ${m.fromMe ? `from the user to ${oneLine(m.name)}` : `from ${oneLine(m.name)} to the user`} ${where}${opens(m.personId)}`
  }

  // The dashboard shows web addresses that are in none of your messages, but nobody can click them. Elsewhere they might be opened
  // or loaded, and a planted message could have made the model write one with private data in it.
  const known = knownLinks(db, text)
  const safe = text
    .replace(/\[([^[\]]*)\]\((https?:[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)[^()]*\)/gi, (_, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/https?:\/\/[^\s<>"\])]+/gi, (url) => (known.some((k) => url.startsWith(k) && /^[.,;:!?'*_]*$/.test(url.slice(k.length))) ? url : '[address left out]'))

  const sources = new Map<string, string>()
  const body = safe.replace(LINK, (_, label: string, kind: string, id: string) => {
    const key = `${kind}:${id}`
    if (!sources.has(key)) {
      const about = describe(kind, Number(id))
      if (!about) return label
      sources.set(key, about)
    }
    return `${label} [${[...sources.keys()].indexOf(key) + 1}]`
  })
  const list = [...sources.values()].map((about, i) => `[${i + 1}] ${about}`)
  return hideNames(all)(list.length ? `${body}\n\nSources:\n${list.join('\n')}` : body)
}

export type Asked = {
  db: Db
  model: BaseChatModel
  question: string
  signal: AbortSignal
  /** What it is looking up, in a few words */
  onStep?: (summary: string) => void
  limits?: typeof LIMITS
}

/** One question to the chat's agent. It leaves no conversation behind, but what it cost is counted and traced like one. */
export async function ask({ db, model, question, signal, onStep, limits }: Asked) {
  const usageId = addUsage(db, (model as { model?: string }).model ?? 'unknown')
  const trace = startTrace('chat', { stage: 'chat', source: 'mcp', chatUsageId: usageId })
  const result = await answer({
    db, model, text: question, history: [], source: null, answerId: null, signal, trace, limits,
    emit: (event) => void (event.type === 'part' && event.part.type === 'tool' && event.part.running && onStep?.(event.part.summary)),
  })
  trace.end(result.status === 'failed' ? result.note : undefined)
  await whenFree(() => saveUsage(db, usageId, result))
  const text = withSources(db, textOf(result.parts))
  return { ok: result.status === 'done', text: [text, result.note && `(${result.note})`].filter(Boolean).join('\n\n') }
}
