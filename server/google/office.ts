import { decodeEntities } from '../ingest/html.ts'
import { hideSecrets } from '../ingest/secrets.ts'
import { link, webAddress, type Block } from '../notion/blocks.ts'
import { readZip, type Entry } from './zip.ts'

// Word, Excel and PowerPoint files are zips with XML in them. Only their text is read: no pictures, comments, formulas or macros.

/** One part of a file, and all parts of it together. More than any document somebody wrote. */
const MAX_PART = 32 * 1024 * 1024
const MAX_ALL = 96 * 1024 * 1024
const MOST_SLIDES = 500
const MOST_SHEETS = 20
const missing = (count: number, what: string): Block[] => (count > 0 ? [{ kind: 'text', text: `(${count.toLocaleString('en')} more ${what} only in the file)` }] : [])

/** The parts of a file by name. Throws if it is no zip, or wants to become larger than any real one. */
function open(file: Buffer) {
  const parts = new Map<string, Entry>(readZip(file, MAX_PART).map((e) => [e.name, e]))
  let left = MAX_ALL
  return {
    names: [...parts.keys()],
    read(name: string) {
      const part = parts.get(name)
      if (!part) return ''
      if ((left -= part.size) < 0) throw new Error('Too large')
      return part.read().toString('utf8')
    },
  }
}

type Piece = { kind: 'open' | 'close' | 'text'; name: string; attributes: string; empty: boolean; text: string }
/** Goes through XML once, from start to end. Entities a file defines itself are never looked up. Names come without their prefix. */
function* pieces(xml: string): Generator<Piece> {
  for (let at = 0; at < xml.length; ) {
    const start = xml.indexOf('<', at)
    if (start !== at) yield { kind: 'text', name: '', attributes: '', empty: false, text: decodeEntities(xml.slice(at, start < 0 ? undefined : start)) }
    if (start < 0) return
    const end = xml.indexOf('>', start)
    if (end < 0) return
    at = end + 1
    const closing = xml[start + 1] === '/'
    const empty = xml[end - 1] === '/'
    const inner = xml.slice(start + (closing ? 2 : 1), empty ? end - 1 : end)
    const space = inner.search(/\s/)
    const name = (space < 0 ? inner : inner.slice(0, space)).replace(/^.*:/, '')
    yield { kind: closing ? 'close' : 'open', name, attributes: space < 0 ? '' : inner.slice(space), empty, text: '' }
  }
}
const ATTRIBUTES = Object.fromEntries(['val', 'id', 'Id', 'Target', 'r', 's', 't', 'name', 'numFmtId', 'formatCode', 'date1904'].map((n) => [n, new RegExp(String.raw`\s(?:\w+:)?${n}\s*=\s*(?:"([^"]*)"|'([^']*)')`)]))
const attribute = (p: Piece, name: string) => {
  const found = ATTRIBUTES[name].exec(p.attributes)
  return found ? decodeEntities(found[1] ?? found[2]) : undefined
}

/** Leaves out everything inside of these elements. */
function* without(all: Iterable<Piece>, names: Set<string>) {
  let inside = ''
  let depth = 0
  for (const p of all) {
    if (inside) {
      if (p.name === inside && !p.empty) depth += p.kind === 'open' ? 1 : p.kind === 'close' ? -1 : 0
      if (!depth) inside = ''
    } else if (p.kind === 'open' && names.has(p.name)) {
      if (!p.empty) [inside, depth] = [p.name, 1]
    } else yield p
  }
}

/** What links in a file point to, by their id. */
function targets(xml: string) {
  const found = new Map<string, string>()
  for (const p of pieces(xml)) if (p.kind === 'open' && p.name === 'Relationship') found.set(attribute(p, 'Id') ?? '', attribute(p, 'Target') ?? '')
  return found
}

/** Text that was deleted or moved away, what older programs show instead, positions of tabs, and slide numbers. */
const UNSEEN = new Set(['Fallback', 'moveFrom', 'del', 'tabs', 'tabLst', 'fld'])
const HEADING = /^(?:heading|berschrift|titre|t[ií]?tulo)\s?([1-6])$/i

/** The paragraphs and tables of a document or a slide, which are written nearly the same. */
function paragraphs(xml: string, links = new Map<string, string>()): Block[] {
  const out: Block[] = []
  const tables: string[][][] = []
  const open: { text: string; style: string; list: boolean }[] = []
  let label: { href: string; from: number } | undefined
  let inText = false
  const add = (text: string) => {
    const last = open.at(-1)
    if (last) last.text += text
  }
  const toCell = (text: string) => {
    const row = tables.at(-1)?.at(-1)
    if (row?.length && text) row[row.length - 1] += (row.at(-1) ? '\n' : '') + text
  }
  for (const p of without(pieces(xml), UNSEEN)) {
    if (p.kind === 'text') {
      if (inText) add(p.text)
    } else if (p.kind === 'open') {
      if (p.name === 't') inText = !p.empty
      else if (p.name === 'tab') add(' ')
      else if (p.name === 'br' || p.name === 'cr') add('\n')
      else if (p.name === 'noBreakHyphen') add('-')
      else if (p.name === 'pStyle' && open.length) open.at(-1)!.style = attribute(p, 'val') ?? ''
      else if (p.name === 'numPr' && open.length) open.at(-1)!.list = true
      else if (p.name === 'hyperlink' && open.length) label = { href: links.get(attribute(p, 'id') ?? '') ?? '', from: open.at(-1)!.text.length }
      else if (p.empty) continue
      else if (p.name === 'p') open.push({ text: '', style: '', list: false })
      else if (p.name === 'tbl') tables.push([])
      else if (p.name === 'tr') tables.at(-1)?.push([])
      else if (p.name === 'tc') tables.at(-1)?.at(-1)?.push('')
    } else if (p.name === 't') inText = false
    else if (p.name === 'hyperlink' && label) {
      const last = open.at(-1)
      if (last) {
        const words = last.text.slice(label.from)
        const [, address] = /^mailto:([^?]+)/i.exec(label.href) ?? []
        last.text = last.text.slice(0, label.from) + (address ? (words.includes(address) ? words : `${words} (${address})`) : link(words, webAddress(label.href)))
      }
      label = undefined
    } else if (p.name === 'p') {
      const { text = '', style = '', list = false } = open.pop() ?? {}
      const level = /^title$/i.test(style) ? 1 : Number(HEADING.exec(style)?.[1] ?? 0)
      // The table of contents says everything a second time.
      if (!text.trim() || /^TOC\d/i.test(style)) continue
      if (tables.length) toCell(text.trim())
      else out.push(level ? { kind: 'heading', text, level } : { kind: list ? 'bullet' : 'text', text })
    } else if (p.name === 'tbl') {
      const rows = tables.pop() ?? []
      if (tables.length) toCell(rows.map((r) => r.join(' ')).join('\n'))
      else if (rows.every((r) => r.length <= 1)) out.push(...rows.flat().filter(Boolean).map((text) => ({ kind: 'text', text }) as const))
      else out.push({ kind: 'table', rows, header: true })
    }
  }
  return out
}

export function readDocx(file: Buffer): Block[] {
  const { names, read } = open(file)
  if (!names.includes('word/document.xml')) throw new Error('Not a document')
  return paragraphs(read('word/document.xml'), targets(read('word/_rels/document.xml.rels')))
}

export function readPptx(file: Buffer): Block[] {
  const { names, read } = open(file)
  const slides = names.map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n)).filter((m) => m !== null).sort((a, b) => Number(a[1]) - Number(b[1]))
  if (!names.includes('ppt/presentation.xml')) throw new Error('Not a presentation')
  const found = slides.slice(0, MOST_SLIDES).flatMap(([name, number]) => {
    const blocks = paragraphs(read(name))
    return blocks.length ? [{ kind: 'heading', text: `Slide ${number}`, level: 2 } as const, ...blocks] : []
  })
  return [...found, ...missing(slides.length - MOST_SLIDES, 'slides')]
}

/** How much of a table is kept: enough to know what it is about. */
export const ROWS = 50
export const COLUMNS = 20
const CELL_CHARS = 300
const TABLE_CHARS = 12_000
/** Hidden before it is cut, or half a key could be left at the end. */
const shorten = (cell: string) => {
  if (cell.length <= CELL_CHARS) return cell
  const safe = hideSecrets(cell.slice(0, 4 * CELL_CHARS))
  return safe.length > CELL_CHARS || cell.length > 4 * CELL_CHARS ? `${safe.slice(0, CELL_CHARS)}…` : safe
}
/** The head of a table, and a line about what is missing. `more` is how many rows were not even given. */
export function headOf(all: string[][], more = 0): Block[] {
  const filled = all.filter((r) => r.some((c) => c.trim()))
  const wide = Math.max(0, ...filled.map((r) => r.findLastIndex((c) => c.trim()) + 1))
  const head = filled.slice(0, ROWS).map((r) => r.slice(0, Math.min(COLUMNS, wide)).map(shorten))
  let chars = 0
  const rows = head.filter((r, y) => (chars += r.join(' | ').length) <= TABLE_CHARS || y === 0)
  if (!rows.length) return []
  const left = filled.length - rows.length + more
  const rest = [left && `${left.toLocaleString('en')} more rows`, wide > COLUMNS && `${wide - COLUMNS} more columns`].filter(Boolean).join(' and ')
  return [{ kind: 'table', rows, header: true }, ...(rest ? [{ kind: 'text', text: `(${rest} only in the file)` } as const] : [])]
}

const DATE_FORMATS = [[14, 22], [27, 36], [45, 47], [50, 58]]
/** Excel stores a date as a number of days, and only the style of the cell says that it is one. */
function dateStyles(xml: string) {
  const own = new Map<string, string>()
  const styles: boolean[] = []
  let inCells = false
  for (const p of pieces(xml)) {
    if (p.name === 'cellXfs') inCells = p.kind === 'open'
    else if (p.kind !== 'open') continue
    else if (p.name === 'numFmt') own.set(attribute(p, 'numFmtId') ?? '', attribute(p, 'formatCode') ?? '')
    else if (p.name === 'xf' && inCells) {
      const id = attribute(p, 'numFmtId') ?? '0'
      const code = own.get(id)
      styles.push(code === undefined ? DATE_FORMATS.some(([a, b]) => Number(id) >= a && Number(id) <= b) : /[ymdhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')))
    }
  }
  return styles
}
function toDate(days: number, from1904: boolean) {
  const at = new Date(Date.UTC(from1904 ? 1904 : 1899, from1904 ? 0 : 11, from1904 ? 1 : 30) + Math.round(days * 86_400) * 1000)
  if (Number.isNaN(at.getTime())) return String(days)
  const [day, time] = [at.toISOString().slice(0, 10), at.toISOString().slice(11, 16)]
  return days < 1 ? time : time === '00:00' ? day : `${day} ${time}`
}
/** "AB12" -> 27 */
const columnOf = (cell = '') => [...cell.replace(/[^A-Z]/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
const PHONETIC = new Set(['rPh'])

export function readXlsx(file: Buffer): Block[] {
  const { names, read } = open(file)
  if (!names.includes('xl/workbook.xml')) throw new Error('Not a spreadsheet')
  const sheets: { name: string; path: string }[] = []
  const links = targets(read('xl/_rels/workbook.xml.rels'))
  let from1904 = false
  for (const p of pieces(read('xl/workbook.xml'))) {
    if (p.kind !== 'open') continue
    if (p.name === 'workbookPr') from1904 = ['1', 'true'].includes(attribute(p, 'date1904') ?? '')
    if (p.name === 'sheet') sheets.push({ name: attribute(p, 'name') ?? '', path: (links.get(/\s\w+:id\s*=\s*"([^"]*)"/.exec(p.attributes)?.[1] ?? '') ?? '').replace(/^(?:\/?xl\/)?/, 'xl/') })
  }
  const shared: string[] = []
  for (const p of without(pieces(read('xl/sharedStrings.xml')), PHONETIC)) {
    if (p.kind === 'open' && p.name === 'si') shared.push('')
    else if (p.kind === 'text' && shared.length) shared[shared.length - 1] += p.text
  }
  const dates = dateStyles(read('xl/styles.xml'))
  const found = sheets.slice(0, MOST_SHEETS).flatMap(({ name, path }) => {
    const rows: string[][] = []
    let more = 0
    let row: string[] = []
    let cell = { at: 0, type: '', date: false, text: '' }
    let reading = false
    for (const p of without(pieces(read(path)), PHONETIC)) {
      if (p.kind === 'text') {
        if (reading) cell.text += p.text
      } else if (p.kind === 'open') {
        if (p.name === 'row') row = []
        else if (p.name === 'c') {
          const at = columnOf(attribute(p, 'r'))
          cell = { at: at < 0 ? row.length : at, type: attribute(p, 't') ?? 'n', date: dates[Number(attribute(p, 's') ?? -1)] ?? false, text: '' }
        } else if (p.name === 'v' || p.name === 't') reading = !p.empty
      } else if (p.name === 'v' || p.name === 't') reading = false
      else if (p.name === 'c') {
        const { at, type, date, text } = cell
        // More columns than Excel allows would only be there to fill the memory.
        if (!text || at > 16_384) continue
        const number = type === 'n' ? Number(text) : NaN
        while (row.length < at) row.push('')
        row[at] = type === 's' ? shared[Number(text)] ?? '' : type === 'b' ? (text === '1' ? 'yes' : 'no') : Number.isNaN(number) ? text : date ? toDate(number, from1904) : String(Number(number.toPrecision(15)))
      } else if (p.name === 'row' && row.some((c) => c?.trim())) {
        if (rows.length < ROWS) rows.push(row)
        else more++
      }
    }
    const blocks = headOf(rows, more)
    return blocks.length ? [{ name, blocks }] : []
  })
  return [
    ...found.flatMap(({ name, blocks }) => (found.length > 1 ? [{ kind: 'heading', text: name, level: 2 } as const, ...blocks] : blocks)),
    ...missing(sheets.length - MOST_SHEETS, 'sheets'),
  ]
}
