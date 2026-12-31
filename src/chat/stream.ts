/** The answer to POST /chat, one JSON object per line. See server/chat/http.ts, which writes them. */
export type Change = { id: number; kind: 'add_note' | 'tag_people' | 'set_insight_status'; title: string; details: string[]; people: { id: number; name: string }[]; status: string; note: string | null }
export type Step = { type: 'tool'; id: string; summary: string; source?: string; failed?: boolean; running?: boolean }
/** `sources` come with the finished text: where each linked person is from, by id. `links` are the web addresses that may be opened. */
export type Part = { type: 'text'; text: string; sources?: Record<string, string>; links?: string[] } | Step | { type: 'change'; change: Change }
export type Status = 'running' | 'done' | 'stopped' | 'failed'
export type Message = {
  /** Stays the same while the message is on screen */
  key: string
  /** Null until the server has stored it */
  id: number | null
  role: 'user' | 'assistant'
  parts: Part[]
  status: Status
  note: string | null
  cost: number | null
  /** For a question the server doesn't have: the id from which on it was to replace the earlier ones, which are still stored. */
  replaces?: number | null
}
export type StreamEvent =
  | { type: 'start'; chatId: number; title: string; questionId: number; answerId: number }
  | { type: 'text'; text: string }
  | { type: 'part'; part: Part }
  | { type: 'end'; parts: Part[]; status: Status; note: string | null; cost: number }

export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    for (const line of lines) if (line) yield JSON.parse(line)
  }
}

/** The parts of an answer after one more event. */
export function addTo(parts: Part[], event: Extract<StreamEvent, { type: 'text' | 'part' }>): Part[] {
  const last = parts.at(-1)
  if (event.type === 'text') return last?.type === 'text' ? [...parts.slice(0, -1), { type: 'text', text: last.text + event.text }] : [...parts, { type: 'text', text: event.text }]
  const { part } = event
  // A lookup is announced first and comes again with its result.
  const known = part.type === 'tool' ? parts.findIndex((p) => p.type === 'tool' && p.id === part.id) : -1
  return known === -1 ? [...parts, part] : parts.with(known, part)
}

export const textOf = (parts: Part[]) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n')
/** The people an answer links to, in order. */
export const peopleIn = (parts: Part[]) => [...new Set([...textOf(parts).matchAll(/\]\((?:person:|message:\d+-)(\d+)\)/g)].map((m) => m[1]))]
