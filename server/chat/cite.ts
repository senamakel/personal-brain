import type { Db } from '../db.ts'

/** What the tools have returned in this conversation. Only that can be cited. */
export type Seen = { people: Map<number, string>; messages: Set<number> }
export const nothingSeen = (): Seen => ({ people: new Map(), messages: new Set() })

/** Notes the ids in whatever a tool returned. */
export function remember(seen: Seen, value: unknown): void {
  if (Array.isArray(value)) return value.forEach((v) => remember(seen, v))
  if (typeof value !== 'object' || value === null) return
  const { person_id, name, message_id } = value as Record<string, unknown>
  if (typeof person_id === 'number' && typeof name === 'string') seen.people.set(person_id, name)
  if (typeof message_id === 'number') seen.messages.add(message_id)
  for (const [key, v] of Object.entries(value)) {
    if (key === 'message_ids' && Array.isArray(v)) v.forEach((id) => seen.messages.add(id))
    else remember(seen, v)
  }
}

const LINK = /(!?)\[([^[\]]*)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)[^()]*\)/g
/** Small models often write [person:12] instead, some with these brackets. */
const BARE = /[[【](person|message):(\d+)[\]】](?!\()/g
/** The same for things that can't be opened, such as [insight:4]. */
const NO_LINK = /\s?[[【][a-z_]{2,20}:\d+[\]】](?!\()/g
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * Keeps the citations that are right and turns the rest into plain text. A message link also gets the id of its
 * person, "message:34-12", because that is what the page opens. Images are never kept: loading one from
 * another website could carry private data out in its address.
 */
export function checkCitations(db: Db, seen: Seen, text: string) {
  const personOf = db.prepare('SELECT person_id AS id FROM messages WHERE id = ?')
  const cite = (kind: string, id: number, label: string) => {
    if (kind === 'person') {
      const name = seen.people.get(id)
      // The right name with somebody else's id is the likeliest mistake.
      const fits = name && (!label || words(label).some((w) => words(name).includes(w)))
      return fits ? `[${label || name}](person:${id})` : label
    }
    const person = seen.messages.has(id) ? (personOf.get(id) as { id: number } | undefined)?.id : undefined
    return person ? `[${label || 'message'}](message:${id}-${person})` : label
  }
  return text
    .replace(BARE, (_, kind, id) => cite(kind, Number(id), ''))
    .replace(NO_LINK, (all) => (/(person|message):/.test(all) ? all : ''))
    .replace(LINK, (all, image, label, target) => {
      if (image) return label
      const [, kind, id] = target.match(/^(person|message):(\d+)(?:-\d+)?$/) ?? []
      if (kind) return cite(kind, Number(id), label)
      return /^https?:/i.test(target) ? all : label
    })
}

/** Checks an answer while it is being written: text that could still become a citation waits for its end. */
export class CitationFilter {
  #held = ''
  #check: (text: string) => string
  constructor(check: (text: string) => string) {
    this.#check = check
  }

  push(text: string) {
    this.#held += text
    // An unfinished link: "[", "[Ada", "[Ada]", "[Ada](per", and "!" as it may start an image.
    const open = this.#held.search(/(?:!?\[[^[\]]{0,200}(?:\](?:\([^()]{0,300})?)?|【[^】]{0,40}|!)$/)
    const ready = open === -1 ? this.#held : this.#held.slice(0, open)
    this.#held = open === -1 ? '' : this.#held.slice(open)
    return this.#check(ready)
  }

  end() {
    const rest = this.#check(this.#held)
    this.#held = ''
    return rest
  }
}

/** The way the model writes them. */
export const forModel = (text: string) => text.replace(/\]\(message:(\d+)-\d+\)/g, '](message:$1)')
