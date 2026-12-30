import { HIDDEN_SECRET, namesSecret } from '../ingest/secrets.ts'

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

export const bare = (text: string) => text.replace(/[*_`~]/g, '').trim()
const cell = (text: string) => text.replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|').trim()
function table({ rows, header }: { rows: string[][]; header: boolean }) {
  const width = Math.max(0, ...rows.map((r) => r.length))
  if (!width || rows.every((r) => r.every((c) => !c.trim()))) return ''
  // Whatever is under "Password", or next to it, is one. Written side by side, no rule for sentences would see it.
  const secret = new Set(rows[0].flatMap((c, i) => (namesSecret(bare(c)) ? [i] : [])))
  const safe = rows.map((r, y) => {
    const named = r.findIndex((c) => namesSecret(bare(c)))
    return Array.from({ length: width }, (_, x) => {
      const text = cell(r[x] ?? '')
      return text && ((y > 0 && secret.has(x)) || (!(header && y === 0) && named >= 0 && x === named + 1 && !namesSecret(bare(text)))) ? HIDDEN_SECRET : text
    })
  })
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const [first, ...rest] = header ? safe : [Array<string>(width).fill(''), ...safe]
  return [line(first), line(Array(width).fill('---')), ...rest.map(line)].join('\n')
}

/** Backup codes and the like: short lines without a real word. */
const CODE_LIKE = /^(?=.*\d)[\w-]{4,24}(?:[ -][\w-]{4,24})?$|^[A-Z2-7]{8,}$/
export const CODES = /\b(?:back-?up|recovery|2fa|two-factor|one-time)\b[^\n]{0,20}\bcodes?\b/i

const LIST = new Set<Block['kind']>(['bullet', 'number', 'todo', 'toggle'])
const indent = (text: string) => text.replace(/^(?=.)/gm, '\t')
const words = (b: Block) => ('text' in b ? b.text : '')

export function toMarkdown(blocks: Block[]): string {
  const out: { text: string; list: boolean }[] = []
  let count = 0
  /** Set after a line that only says "Password" or "Backup codes": what comes next is that. */
  let naming: 'one' | 'codes' | undefined
  const flat = blocks.flatMap(function open(b): Block[] { return b.kind === 'group' ? b.children.flatMap(open) : [b] })
  for (const b of flat) {
    count = b.kind === 'number' ? (count ? count + 1 : (b.start ?? 1)) : 0
    let own = words(b).trim()
    if (own) {
      if (naming === 'one') {
        if (!namesSecret(bare(own)) && own.split(/\s+/).length <= 4) own = HIDDEN_SECRET
        naming = undefined
      } else if (naming === 'codes') {
        if (own.split('\n').every((l) => CODE_LIKE.test(bare(l)))) own = HIDDEN_SECRET
        else naming = undefined
      }
      if (own !== HIDDEN_SECRET) naming = CODES.test(bare(own)) && own.length < 80 ? 'codes' : namesSecret(bare(own)) ? 'one' : naming
    }
    const below = 'children' in b && b.children?.length ? toMarkdown(b.children) : ''
    let text: string
    if (b.kind === 'table') text = table(b)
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

export type Property = { name: string; text: string }
/** The properties of a page in a database, as a list above its text. */
export const propertyList = (properties: Property[]) =>
  properties.map(({ name, text }) => ({ name: name.replace(/\s+/g, ' ').trim(), text: text.replace(/\s*\n\s*/g, ' ').trim() })).filter((p) => p.text)
    .map(({ name, text }) => `- **${name.replaceAll('*', '')}:** ${namesSecret(name) ? HIDDEN_SECRET : text}`).join('\n')
