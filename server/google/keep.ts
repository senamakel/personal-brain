import { basename } from 'node:path'
import { webAddress, type Block } from '../notion/blocks.ts'
import { collect, textBlocks } from './notes.ts'
import { skip } from '../ingest/sources/types.ts'
import { isPrivateTag } from '../props.ts'
import type { Entry } from './zip.ts'

const MAX_NOTE = 4 * 1024 * 1024
const TITLE_CHARS = 200

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const list = (value: unknown) => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : []) as Record<string, unknown>[]
/** Google counts in millionths of a second. */
const date = (value: unknown) => {
  const at = new Date(Number(value) / 1000)
  return typeof value === 'number' && value > 0 && !Number.isNaN(at.getTime()) ? at : undefined
}

/** Notes and lists from Google Keep, archived ones too. Pictures, drawings and recordings are only counted. */
export function readKeep(files: Entry[], options: { since?: string; own: Set<string> }) {
  const notes = collect('google-keep', 'Google Keep', options)
  const keys = new Set<string>()
  let [lists, archived, attached] = [0, 0, 0]
  for (const file of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (file.size > MAX_NOTE) { skip(notes.batch, 'too large for a note'); continue }
    // Outside of the try: a damaged zip is worth stopping for.
    const bytes = file.read()
    let note: Record<string, unknown> | undefined
    try {
      note = JSON.parse(bytes.toString('utf8'))
    } catch {}
    const created = date(note?.createdTimestampUsec) ?? date(note?.userEditedTimestampUsec)
    if (!note || !created) { skip(notes.batch, 'not a note, or one that could not be read'); continue }
    if (note.isTrashed !== false && note.isTrashed !== undefined) { skip(notes.batch, 'in the trash'); continue }
    const items = list(note.listContent).map((item): Block => ({ kind: 'todo', text: text(item.text), done: item.isChecked === true }))
    const written = text(note.textContent).trim()
    let title = text(note.title).trim()
    let blocks = textBlocks(written)
    if (!title && written) {
      // Like Apple Notes: the first line is the title.
      const [first, ...rest] = written.split('\n')
      title = first.slice(0, TITLE_CHARS)
      if (first.length <= TITLE_CHARS) blocks = textBlocks(rest.join('\n'))
    } else if (!title && items.length) title = 'List'
    const links = list(note.annotations).map((a) => webAddress(text(a.url))).filter((url) => url && !written.includes(url))
    blocks.push(...items, ...links.map((url): Block => ({ kind: 'bullet', text: url! })))
    const labels = list(note.labels).map((l) => text(l.name).trim()).filter(Boolean)
    // Two notes that were brought in from elsewhere can have the same moment.
    let key = `${note.createdTimestampUsec ?? note.userEditedTimestampUsec}`
    if (keys.has(key)) key += `/${basename(file.name)}`
    keys.add(key)
    const path = [note.isArchived === true && 'Archive', labels.join(', ')].filter(Boolean).join(' / ')
    const people = list(note.sharees).map((s) => text(s.email)).filter((e) => e.includes('@'))
    if (!notes.add({ key, title, blocks, createdAt: created, editedAt: date(note.userEditedTimestampUsec) ?? created, path, people, private: labels.some(isPrivateTag) })) continue
    if (items.length) lists++
    if (note.isArchived === true) archived++
    attached += list(note.attachments).length
  }
  return notes.done(`${lists} of them are lists, and ${archived} are archived${attached ? `. ${attached} pictures and recordings in them are not kept` : ''}`)
}
