import { ToolMessage, type BaseMessage } from '@langchain/core/messages'

// Every step sends the whole conversation again, so one big result is paid for many times. The latest results go out in full,
// earlier ones only as short as it takes to fit. No model is needed for that, and ids and names always stay.

/** From mild to strong: how long a text may be, and how many entries a list may have. */
const LEVELS = [
  { text: 400, items: 40 },
  { text: 160, items: 20 },
  { text: 80, items: 8 },
]

/** Without what says nothing: null, undefined and empty texts. */
export const squeeze = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map((v) => squeeze(v) ?? null)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (v === null || v === undefined || v === '' ? [] : [[k, squeeze(v)]])))
      : value

function shorten(value: unknown, level: (typeof LEVELS)[number]): unknown {
  if (typeof value === 'string') return value.length > level.text ? `${value.slice(0, level.text).replace(/[\uD800-\uDBFF]$/, '')}…` : value
  if (Array.isArray(value)) {
    const kept = value.slice(0, level.items).map((v) => shorten(v, level))
    return value.length > level.items ? [...kept, `… ${value.length - level.items} more were here`] : kept
  }
  return value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v, level)])) : value
}

const short = (content: string, level: (typeof LEVELS)[number]) => {
  try {
    const out = JSON.stringify({ shortened: 'Look it up again if you need more of it.', result: shorten(JSON.parse(content), level) })
    return out.length < content.length ? out : content
  } catch {
    return content
  }
}

/** The same conversation in about `most` characters of results, if shortening all but the latest can do that. Changes nothing it is given. */
export function compress(messages: BaseMessage[], most: number): BaseMessage[] {
  const latest = messages.findLastIndex((m) => !ToolMessage.isInstance(m))
  const out = [...messages]
  const size = (m: BaseMessage) => (ToolMessage.isInstance(m) && typeof m.content === 'string' ? m.content.length : 0)
  let total = out.reduce((sum, m) => sum + size(m), 0)
  for (const level of LEVELS)
    for (let i = 0; i < latest && total > most; i++) {
      const m = messages[i]
      if (!ToolMessage.isInstance(m) || typeof m.content !== 'string') continue
      total -= size(out[i])
      out[i] = new ToolMessage({ tool_call_id: m.tool_call_id, name: m.name, content: short(m.content, level) })
      total += size(out[i])
    }
  return out
}
