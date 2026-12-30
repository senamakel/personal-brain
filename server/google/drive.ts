import { parse } from 'csv-parse/sync'
import { htmlToMarkdown } from '../ingest/html.ts'
import { skip } from '../ingest/sources/types.ts'
import type { Block } from '../notion/blocks.ts'
import { collect, namedCredentials, textBlocks } from './notes.ts'
import { headOf, readDocx, readPptx, readXlsx } from './office.ts'
import type { Entry } from './zip.ts'

const MAX_TEXT = 16 * 1024 * 1024
/** With pictures in it, which are never unpacked. */
const MAX_OFFICE = 64 * 1024 * 1024

function decode(bytes: Buffer) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined
  if (!encoding && bytes.subarray(0, 4096).includes(0)) throw new Error('Not a text')
  try {
    return new TextDecoder(encoding ?? 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
const plain = (bytes: Buffer) => textBlocks(decode(bytes))
function table(bytes: Buffer): Block[] {
  const text = decode(bytes)
  const first = text.slice(0, text.search(/\r?\n|$/))
  const delimiter = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  return headOf(parse(text, { delimiter, relax_column_count: true, relax_quotes: true, skip_empty_lines: true }) as string[][])
}

const READ: Record<string, (bytes: Buffer) => Block[]> = {
  docx: readDocx, xlsx: readXlsx, pptx: readPptx, csv: table, tsv: table, txt: plain, md: plain, markdown: plain,
  html: (bytes) => textBlocks(htmlToMarkdown(decode(bytes))),
}
READ.htm = READ.html
const OFFICE = new Set(['docx', 'xlsx', 'pptx'])

const NOT_READ: [reason: string, kinds: RegExp][] = [
  ['picture, video or sound', /^(?:jpe?g|png|gif|webp|heic|svg|bmp|tiff?|ico|mp4|mov|avi|mkv|webm|m4v|mp3|m4a|wav|aac|ogg|flac)$/],
  ['PDF, whose text this command can\'t read', /^pdf$/],
  ['archive, which is not opened', /^(?:zip|rar|7z|tar|gz|tgz|bz2|xz)$/],
  ['design file', /^(?:psd|ai|indd|idml|sketch|fig|xd|eps)$/],
  ['other office format (as .docx, .xlsx or .pptx it can be read)', /^(?:docm?|dotx?|xlsm?|xlsb|pptm?|od[tsp]|rtf|pages|numbers|key)$/],
  ['database, program or code', /^(?:sql|sqlite|db|apk|exe|dmg|iso|jar|cgi|js|ts|py|rb|php|css|sh|java|c|cpp|h|json|xml|ya?ml|log|bin|ttf|otf|woff2?)$/],
]

/** Texts, tables and slides from Google Drive. The rest is never opened, only counted by kind. */
export function readDrive(files: Entry[], options: { since?: string; own: Set<string> }) {
  const notes = collect('google-drive', 'Google Drive', options)
  const kinds = new Map<string, number>()
  for (const file of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const leave = (reason: string) => skip(notes.batch, reason)
    const path = file.name.split('/').slice(2)
    const name = path.at(-1)!
    // A second file of the same name is "Plan.docx(1)" in the export.
    const [, title = name, ending = '', copy = ''] = /^(.*)\.(\w{1,12})(\(\d+\))?$/s.exec(name) ?? []
    const kind = ending.toLowerCase()
    if (namedCredentials(path.join('/').replace(/\(\d+\)$/, ''))) { leave('named like a file with passwords or keys'); continue }
    if (path.length > 1 && /^(?:trash|bin|papierkorb|corbeille|papelera)$/i.test(path[0])) { leave('in the trash'); continue }
    if (!Object.hasOwn(READ, kind)) { leave(NOT_READ.find(([, kinds]) => kinds.test(kind))?.[0] ?? 'another kind of file'); continue }
    if (file.size > (OFFICE.has(kind) ? MAX_OFFICE : MAX_TEXT)) { leave('too large'); continue }
    // Outside of the try: a damaged export is worth stopping for, one broken document in it is not.
    const bytes = file.read()
    let blocks: Block[]
    try {
      blocks = READ[kind](bytes)
    } catch {
      leave('damaged, locked with a password, or not what its name says')
      continue
    }
    if (!blocks.length) { leave('no text in it'); continue }
    const edited = file.modified ?? new Date(Date.UTC(1980, 0, 1))
    // The export has no id and no link, so a file is known by where it is.
    if (notes.add({ key: path.join('/'), title: `${title}${copy && ` ${copy}`}`, blocks, createdAt: edited, editedAt: edited, path: path.slice(0, -1).join(' / ') })) kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
  }
  return notes.done([...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${count} ${kind}`).join(', '))
}
