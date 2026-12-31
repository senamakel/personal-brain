import { HIDDEN_SECRET } from '../ingest/secrets.ts'
import { bare, CODE_LIKE, CODES, hideShort, hideUnder, keepPrivate, namesSecretThing, under, type Under } from './under.ts'

// A Notion page is a tree of blocks. Its app and its API write them differently, so both are turned into these first.

export type Span = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string }
export type Block =
  | { kind: 'text' | 'bullet' | 'number' | 'toggle' | 'quote'; text: string; children?: Block[]; start?: number }
  | { kind: 'heading'; text: string; level: number; children?: Block[] }
  | { kind: 'todo'; text: string; done: boolean; children?: Block[] }
  | { kind: 'code'; text: string; language?: string }
  | { kind: 'table'; rows: string[][]; header: boolean }
  | { kind: 'divider' }
  /** Only holds others: columns, synced blocks */
  | { kind: 'group'; children: Block[] }

export const pageUrl = (id: string) => `https://www.notion.so/${id.replaceAll('-', '')}`

/** What a link may point to. Anything else, such as javascript:, stays plain text. */
export function webAddress(href: unknown, page?: string): string | undefined {
  if (typeof href !== 'string') return undefined
  const full = href.startsWith('/') ? `https://www.notion.so${href}` : href.startsWith('#') && page ? pageUrl(page) + href : href
  try {
    const url = new URL(full)
    // A bracket or a space would end the link in Markdown.
    return ['https:', 'http:'].includes(url.protocol) ? full.trim().replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16)}`) : undefined
  } catch {
    return undefined
  }
}
export const link = (label: string, href?: string) => {
  const words = label.replace(/\s+/g, ' ').replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')')).trim()
  return !href ? words : !words || words === href ? href : `[${words}](${href})`
}

const same = (a: Span, b: Span) => a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.href === b.href
/** Text with its marks. A mark can't reach over a line break or start with a space, or it would be shown as an asterisk. */
export function inline(spans: Span[]) {
  const joined: Span[] = []
  for (const s of spans) {
    const last = joined.at(-1)
    if (last && same(last, s)) last.text += s.text
    else joined.push({ ...s })
  }
  return joined.map((s) => {
    if (!s.bold && !s.italic && !s.strike && !s.code && !s.href) return s.text
    return s.text.split('\n').map((line) => {
      const [, before, words, after] = line.match(/^(\s*)([^]*?)(\s*)$/)!
      if (!words) return line
      let out = s.href ? link(words, s.href) : s.code && !words.includes('`') ? `\`${words}\`` : words
      // Marks inside of marks are not worth it: only the strongest one is kept.
      const mark = s.bold ? '**' : s.strike ? '~~' : s.italic ? '*' : ''
      if (mark && !(s.code && !s.href) && !words.includes(mark[0])) out = `${mark}${out}${mark}`
      return before + out + after
    }).join('\n')
  }).join('')
}

export { bare, CODES }
const cell = (text: string) => text.replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|').trim()
function table({ rows, header }: { rows: string[][]; header: boolean }, inside?: Under) {
  const width = Math.max(0, ...rows.map((r) => r.length))
  if (!width || rows.every((r) => r.every((c) => !c.trim()))) return ''
  // Whatever is under "Password", or next to it, is one. Written side by side, no rule for sentences would see it.
  const secret = new Set(rows[0].flatMap((c, i) => (namesSecretThing(bare(c)) ? [i] : [])))
  const safe = rows.map((r, y) => {
    const named = r.findIndex((c) => namesSecretThing(bare(c)))
    return Array.from({ length: width }, (_, x) => {
      const text = cell(r[x] ?? '')
      if (text && ((y > 0 && secret.has(x)) || (!(header && y === 0) && named >= 0 && x === named + 1 && !namesSecretThing(bare(text))))) return HIDDEN_SECRET
      // Under "Passwords", the first column says what each one is for. If a column is called that, the others are not.
      return inside && !secret.size ? hideUnder(text, inside, width > 1 && x === 0) : text
    })
  })
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const [first, ...rest] = header ? safe : [Array<string>(width).fill(''), ...safe]
  return [line(first), line(Array(width).fill('---')), ...rest.map(line)].join('\n')
}

const LIST = new Set<Block['kind']>(['bullet', 'number', 'todo', 'toggle'])
const indent = (text: string) => text.replace(/^(?=.)/gm, '\t')
const words = (b: Block) => ('text' in b ? b.text : '')

/** `title` is what they are written under, because "Wifi password" can be there and nowhere in the text. */
export const toMarkdown = (blocks: Block[], title = '') => render(blocks, under(bare(title)))

function render(blocks: Block[], inside?: Under): string {
  const out: { text: string; list: boolean }[] = []
  let count = 0
  /** Set after a line that only says "Password" or "Backup codes": what comes next is that. */
  let naming: 'one' | 'codes' | undefined
  /** The level of a heading such as "Passwords", until the next one that is not below it. */
  let section = 0
  const flat = blocks.flatMap(function open(b): Block[] { return b.kind === 'group' ? b.children.flatMap(open) : [b] })
  for (const b of flat) {
    count = b.kind === 'number' ? (count ? count + 1 : (b.start ?? 1)) : 0
    let own = words(b).trim()
    const label = bare(own)
    const hasBelow = 'children' in b && !!b.children?.length
    if (b.kind === 'heading' && own && b.level <= section) section = 0
    /** What is inside of this block is under its text, or under what this is under. */
    let deeper = under(label) ?? inside
    if (own) {
      if (naming === 'one') {
        if (!namesSecretThing(label) && own.split(/\s+/).length <= 4) {
          own = keepPrivate(own, HIDDEN_SECRET)
          deeper ??= 'secrets'
        }
        naming = undefined
      } else if (naming === 'codes') {
        if (own.split('\n').every((l) => CODE_LIKE.test(bare(l)))) own = HIDDEN_SECRET
        else naming = undefined
      }
      if (!own.startsWith(HIDDEN_SECRET)) {
        naming = CODES.test(label) && own.length < 80 ? 'codes' : namesSecretThing(label) ? 'one' : naming
        // What has something inside of it, and a heading, says what that is.
        if (inside) own = hideUnder(own, inside, hasBelow || b.kind === 'heading')
        else if (section && b.kind !== 'heading' && b.kind !== 'code') own = hideShort(own)
        if (b.kind !== 'code') own = afterLabels(own)
      }
    }
    if (section && !deeper) deeper = 'short'
    const below = hasBelow ? render(b.children!, deeper) : ''
    // It was inside, so what comes next is something else.
    if (below && naming === 'one') naming = undefined
    if (b.kind === 'heading' && namesSecretThing(label)) section = b.level
    let text: string
    if (b.kind === 'table') text = table(b, inside ?? (section ? 'short' : undefined))
    else if (b.kind === 'divider') text = '---'
    else if (b.kind === 'code') text = own && `\`\`\`${(b.language ?? '').replace(/[^\w+#-]/g, '').toLowerCase()}\n${own.replaceAll('```', "'''")}\n\`\`\``
    else if (b.kind === 'heading') text = [own && `${'#'.repeat(b.level)} ${own.replace(/\s*\n\s*/g, ' ')}`, below].filter(Boolean).join('\n\n')
    else if (LIST.has(b.kind)) {
      const mark = b.kind === 'number' ? `${count}.` : b.kind === 'todo' ? `- [${b.done ? 'x' : ' '}]` : '-'
      text = own || below ? [`${mark} ${own.replace(/\n/g, '\n\t')}`.trimEnd(), below && indent(below)].filter(Boolean).join('\n') : ''
    } else {
      text = [own, below].filter(Boolean).join('\n\n')
      if (b.kind === 'quote') text = text.replace(/^/gm, '> ').replace(/ +$/gm, '')
    }
    if (text && text !== '> '.trim()) out.push({ text, list: LIST.has(b.kind) })
  }
  while (out.at(-1)?.text === '---') out.pop()
  while (out[0]?.text === '---') out.shift()
  return out.map((b, i) => (i === 0 ? '' : b.list && out[i - 1].list ? '\n' : '\n\n') + b.text).join('')
}

/** "Password" and the password itself can be two lines of one block. */
function afterLabels(text: string) {
  if (!text.includes('\n')) return text
  let named = false
  return text.split('\n').map((line) => {
    if (!line.trim()) return line
    const out = named ? hideUnder(line, 'secrets') : line
    named = namesSecretThing(bare(line))
    return out
  }).join('\n')
}

export type Property = { name: string; text: string }
/** Under a page called "Wifi password", these are where the password would be. */
const HOLDS = /^\P{L}*(?:value|code|key|pin|text|content|notes?|wert|valor)\P{L}*$/iu
/** The properties of a page in a database, as a list above its text. Tags stay as they are, because they can say "private". */
export const propertyList = (properties: Property[], title = '') => {
  const secret = under(bare(title)) !== undefined
  return properties.map(({ name, text }) => ({ name: name.replace(/\s+/g, ' ').trim(), text: text.replace(/\s*\n\s*/g, ' ').trim() })).filter((p) => p.text)
    .map(({ name, text }) => `- **${name.replaceAll('*', '')}:** ${namesSecretThing(name) || (secret && HOLDS.test(name)) ? keepPrivate(text, HIDDEN_SECRET) : secret ? hideShort(text) : text}`).join('\n')
}
