import type { Props } from '@/lib/api'

/** "#Seed Round" -> "seed-round", the same as the server stores it. */
const toTag = (text: string) => text.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')

export const tagsOf = (props: Props): string[] => (Array.isArray(props.tags) ? props.tags.map(String) : [])

/** The tag that keeps a note, or a person, away from AI models. The same as in server/props.ts. */
export const isPrivateTag = (tag: string) => /^private(\/|$)/.test(tag)

// Not after a letter, digit, / or &, so "C#" and links with a #fragment are left alone.
const TAG = /(?<![\p{L}\p{N}/&#])#([\p{L}\p{N}_/-]+)/gu
// "#12" is an issue number, not a tag.
const isTag = (name: string) => /[^\d]/.test(name)

/** The #tags inside some text. */
export const findTags = (text: string) => [...text.matchAll(TAG)].map((m) => m[1]).filter(isTag).map(toTag)

/** Takes the #tags out of a title: "Hire a designer #team" -> "Hire a designer" and team. */
export function splitTags(text: string) {
  const title = text.replace(TAG, (all, name) => (isTag(name) ? '' : all)).replace(/\s+/g, ' ').trim()
  // A title made only of tags would leave nothing to show.
  return { title: title || text.trim(), tags: findTags(text) }
}

/** Reads "#tag" or "key: value". Null when it is neither. */
export function parseEntry(text: string): { tags: string[] } | { key: string; value: string } | null {
  const entry = text.trim()
  if (entry.startsWith('#')) {
    const tags = entry.split(/\s+(?=#)/).map(toTag).filter(Boolean)
    return tags.length ? { tags } : null
  }
  const [, key, value] = entry.match(/^([^:]+):(?!\/\/)\s*(.+)$/s) ?? []
  if (!key?.trim() || !value) return null
  if (key.trim().toLowerCase() === 'tags') {
    const tags = value.split(/[,\s]+/).map(toTag).filter(Boolean)
    return tags.length ? { tags } : null
  }
  return { key: key.trim(), value }
}

/** A property value as plain text. */
export function showValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.map(showValue).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}
