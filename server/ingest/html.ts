/** Only these count as markup, so "<3", "a < b" and "Vec<String>" stay as they are. */
const TAGS =
  'html|head|body|meta|link|title|style|script|noscript|svg|path|template|p|div|section|article|header|footer|main|span|font|center|a|b|strong|i|em|u|s|del|strike|ins|mark|small|sub|sup|br|hr|wbr|img|picture|video|audio|iframe|button|label|h[1-6]|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|caption|colgroup|col|blockquote|q|pre|code|kbd|samp|tt|o:p'
// Limited in length and never past the next "<", so broken markup can't make this slow.
const TAG = new RegExp(String.raw`<(\/?)(${TAGS})(\s(?=\s*[\w:@-])(?:[^<>"']|"[^"<>]{0,4000}"|'[^'<>]{0,4000}'){0,4000})?\s*\/?>`, 'gi')
const ANY_TAG = new RegExp(TAG.source, 'i')

export const isHtml = (text: string) => ANY_TAG.test(text)

const NAMED: Record<string, string> = {
  nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™', szlig: 'ß',
}
const ACCENTS: Record<string, string> = { acute: '\u0301', grave: '\u0300', uml: '\u0308', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', ring: '\u030a' }

export function decodeEntities(text: string) {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, decimal, hex, name) => {
    if (name) {
      const accent = ACCENTS[name.slice(1)]
      return NAMED[name] ?? (accent ? (name[0] + accent).normalize('NFC') : all)
    }
    const code = decimal ? Number(decimal) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : ''
  })
}

/** Removes everything from one marker to another. Not a regex: many unclosed markers would make that slow. */
function dropBetween(text: string, from: string, to: string) {
  // Not in a copy in small letters: some letters get longer there, and then every position after them is wrong.
  const [start, end] = [from, to].map((marker) => new RegExp(marker.replace(/[^\w\s]/g, '\\$&'), 'gi'))
  let out = ''
  let at = 0
  for (;;) {
    start.lastIndex = at
    const opened = start.exec(text)
    if (!opened) return out + text.slice(at)
    end.lastIndex = start.lastIndex
    if (!end.exec(text)) return out + text.slice(at)
    out += text.slice(at, opened.index)
    at = end.lastIndex
  }
}

type Frame = { tag: string; text: string; href?: string; items: number }

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Marks can't contain a line break or start or end with a space. */
function mark(text: string, sign: string) {
  const inner = text.trim()
  return !inner || inner.includes('\n') ? text : text.replace(inner, () => sign + inner + sign)
}

function link(text: string, href = '') {
  const label = oneLine(text).replace(/[[\]]/g, '')
  const [, scheme, address] = /^\s*(https?|mailto|tel):(.*)$/is.exec(href) ?? []
  if (!label || !scheme) return label
  if (!/^http/i.test(scheme)) {
    const to = address.replace(/\?.*/s, '')
    return label.includes(to) ? label : `${label} (${to})`
  }
  const url = href.trim().replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')
  const bare = (s: string) => s.replace(/^https?:\/\/(?:www\.)?|\/$/gi, '')
  return bare(label) === bare(url) ? url : `[${label}](${url})`
}

function render({ tag, text, href }: Frame, parent: Frame) {
  if (/^h[1-6]$/.test(tag)) return oneLine(text) && `\n\n${'#'.repeat(Number(tag[1]))} ${oneLine(text)}\n\n`
  switch (tag) {
    case 'a': return link(text, href)
    case 'b': case 'strong': return mark(text, '**')
    case 'i': case 'em': return mark(text, '*')
    case 's': case 'del': case 'strike': return mark(text, '~~')
    case 'li': return text.trim() && `\n${parent.tag === 'ol' ? `${++parent.items}.` : '-'} ${text.trim()}`
    case 'blockquote': return text.trim() && `\n\n${text.trim().replace(/\n\s*\n+/g, '\n').replace(/^/gm, '> ')}\n\n`
    case 'pre': return '\n[code]\n'
    case 'code': case 'kbd': case 'samp': case 'tt':
      return text.length > 40 || text.includes('\n') ? '[code]' : mark(text, '`')
    case 'td': case 'th': return `${text}\t`
    case 'tr': return `\n${text.split('\t').map(oneLine).filter(Boolean).join(' | ')}`
    case 'p': case 'ul': case 'ol': case 'dl': case 'table': return `\n\n${text}\n\n`
    case 'div': case 'section': case 'article': case 'header': case 'footer': case 'main': case 'center': case 'dt': case 'dd': return `\n${text}\n`
    default: return text
  }
}

const EMPTY = /^(?:br|hr|wbr|img|meta|link|col|path)$/
/** What a new one ends, because people leave out the closing tag. */
const ENDS: Record<string, RegExp> = { li: /^(?:ul|ol)$/, tr: /^table$/, td: /^(?:tr|table)$/, th: /^(?:tr|table)$/, p: /^(?:div|li|td|blockquote)$/ }
/** Deeper than this it is broken or hostile, and copying the text at every level would take forever. */
const MAX_DEPTH = 50

/** Turns HTML into Markdown. Never throws: whatever is broken just loses its formatting, not its text. */
export function htmlToMarkdown(html: string) {
  let source = dropBetween(html, '<!--', '-->')
  for (const tag of ['script', 'style', 'svg', 'template', 'title']) source = dropBetween(source, `<${tag}`, `</${tag}>`)

  const stack: Frame[] = [{ tag: '', text: '', items: 0 }]
  const top = () => stack.at(-1)!
  const closeTo = (depth: number) => {
    while (stack.length > depth) {
      const frame = stack.pop()!
      top().text += render(frame, top())
    }
  }
  let at = 0
  for (const match of source.matchAll(TAG)) {
    const [all, slash, name, attributes = ''] = match
    top().text += decodeEntities(source.slice(at, match.index)).replace(/\t/g, ' ')
    at = match.index + all.length
    const tag = name.toLowerCase()
    if (tag === 'br' || tag === 'hr') top().text += '\n'
    if (EMPTY.test(tag)) continue
    if (slash) {
      const open = stack.findLastIndex((f) => f.tag === tag)
      if (open > 0) closeTo(open)
      continue
    }
    if (ENDS[tag]) {
      const same = stack.findLastIndex((f) => f.tag === tag)
      if (same > 0 && same > stack.findLastIndex((f) => ENDS[tag].test(f.tag))) closeTo(same)
    }
    if (stack.length > MAX_DEPTH) continue
    const href = tag === 'a' ? /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(attributes)?.slice(1).find(Boolean) : undefined
    stack.push({ tag, text: '', href: href && decodeEntities(href), items: 0 })
  }
  top().text += decodeEntities(source.slice(at)).replace(/\t/g, ' ')
  closeTo(1)
  return top().text
}
