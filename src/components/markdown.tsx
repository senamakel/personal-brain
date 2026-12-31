import type { ReactNode } from 'react'
import { LinkedText, WebLink } from '@/components/linked-text'
import { cn } from '@/lib/utils'

/*
 * Notes from other apps, shown as Markdown. Everything becomes a React element with text in it, never HTML, so a
 * note can't run anything. Pictures are not loaded: asking for one would tell its server that you read the note.
 *
 * Superbrain's own docs are shown with it too. They come with the app and can be trusted, so `Own` says how to show their links and pictures.
 */
export type Own = { link: (href: string, text: ReactNode, key: number) => ReactNode; image: (src: string, alt: string, key: number) => ReactNode; code: (text: string, key: number) => ReactNode; heading: (level: number, text: string, key: number) => ReactNode }

const INLINE = /(`[^`\n]+`)|!\[([^\]\n]*)\]\(([^)\s]*)\)|\[([^\]\n]+)\]\(([^\s)]+)\)|((?:https?:\/\/|www\.)[^\s*~<>"]+)|\*\*([^*\n]+)\*\*|(?<![\p{L}\p{N}*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\p{L}\p{N}*])|~~([^~\n]+)~~/gu

function inline(text: string, own?: Own): ReactNode[] {
  const out: ReactNode[] = []
  let from = 0
  for (const m of text.matchAll(INLINE)) {
    const [all, code, alt, src, label, href, url, bold, italic, struck] = m
    if (m.index > from) out.push(text.slice(from, m.index))
    const key = m.index
    if (code) out.push(<code key={key} className="bg-star/5 px-1 font-mono text-[0.9em]">{code.slice(1, -1)}</code>)
    else if (alt !== undefined && own) out.push(own.image(src, alt, key))
    else if (alt !== undefined) out.push(<span key={key} className="text-muted-foreground">[picture{alt && `: ${alt}`}]</span>)
    else if (href && own) out.push(own.link(href, inline(label, own), key))
    else if (href && !/^https?:\/\//.test(href)) out.push(all)
    // The address is shown too, because the text of a link can claim to be another one.
    else if (href) out.push(<span key={key}>{label} (<WebLink href={href}>{href}</WebLink>)</span>)
    else if (url) out.push(<LinkedText key={key}>{url}</LinkedText>)
    else if (bold) out.push(<strong key={key} className="font-semibold">{inline(bold, own)}</strong>)
    else if (italic) out.push(<em key={key}>{inline(italic, own)}</em>)
    else if (struck) out.push(<s key={key}>{struck}</s>)
    from = m.index + all.length
  }
  if (from < text.length) out.push(text.slice(from))
  return out
}

const ITEM = /^(\s*)(?:([-*•◦‣+])|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/

const DIVIDER = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/
const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.replaceAll('\\|', '|').trim())
/** How far in a line is, in steps. A tab is one step. */
const depth = (indent: string) => Math.min(Math.floor(indent.replace(/\t/g, '  ').length / 2), 4)

function Table({ rows: [head, ...rows], own }: { rows: string[][]; own?: Own }) {
  const cell = 'border border-border px-2 py-1 text-left align-top'
  return (
    <div className="max-w-full overflow-x-auto [overflow-wrap:normal]">
      <table className={own ? 'border-collapse text-sm' : 'border-collapse text-xs'}>
        {head.some(Boolean) && <thead><tr>{head.map((c, i) => <th key={i} className={`${cell} font-semibold`}>{inline(c, own)}</th>)}</tr></thead>}
        <tbody>{rows.map((r, y) => <tr key={y}>{r.map((c, i) => <td key={i} className={`${cell} min-w-24`}>{inline(c, own)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function blocks(text: string, own?: Own): ReactNode[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const key = i
    if (!line.trim()) i++
    else if (/^\s*```/.test(line)) {
      const code: string[] = []
      const [indent] = line.match(/^\s*/)!
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i])
      i++
      if (own) out.push(own.code(code.join('\n'), key))
      else out.push(<pre key={key} className="max-w-full overflow-x-auto bg-star/5 p-3 text-xs">{code.join('\n')}</pre>)
    } else if (/^\s*\|/.test(line) && DIVIDER.test(lines[i + 1] ?? '')) {
      const rows = [cells(line)]
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]))
      out.push(<Table key={key} rows={rows} own={own} />)
    } else if (/^#{1,6}\s+\S/.test(line)) {
      const [marks] = line.match(/^#+/)!
      const words = line.replace(/^#+\s+/, '')
      out.push(own ? own.heading(marks.length, words, key) : <h3 key={key} className="font-semibold">{inline(words)}</h3>)
      i++
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(<hr key={key} className="border-border" />)
      i++
    } else if (/^\s*>/.test(line)) {
      const quoted: string[] = []
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quoted.push(lines[i].replace(/^\s*>\s?/, ''))
      out.push(<blockquote key={key} className="flex flex-col gap-3 border-l-2 border-star/15 pl-3 text-muted-foreground">{blocks(quoted.join('\n'), own)}</blockquote>)
    } else if (ITEM.test(line)) {
      const items: ReactNode[] = []
      for (; i < lines.length; i++) {
        const m = lines[i].match(ITEM)
        if (!m) break
        const [, indent, , number, box, words] = m
        items.push(
          <li key={i} className="flex gap-2" style={{ marginLeft: `${depth(indent)}rem` }}>
            <span aria-hidden={box === undefined} className="shrink-0 text-muted-foreground tabular-nums">
              {box === undefined ? (number ? `${number}.` : '•') : box === ' ' ? '☐' : '☑'}
            </span>
            <span className="min-w-0">{inline(words, own)}</span>
          </li>,
        )
      }
      out.push(<ul key={key} className="flex flex-col gap-1">{items}</ul>)
    } else {
      // Notes are typed line by line, so each line break is one that was meant.
      const words: string[] = []
      for (; i < lines.length && lines[i].trim() && !ITEM.test(lines[i]) && !/^(?:#{1,6}\s+\S|\s*```|\s*>)/.test(lines[i]) && !(words.length && DIVIDER.test(lines[i + 1] ?? '')); i++) words.push(line.startsWith('\t') ? lines[i].trimStart() : lines[i])
      out.push(<p key={key} className="whitespace-pre-wrap" style={line.startsWith('\t') ? { marginLeft: `${depth(line.match(/^\s*/)![0])}rem` } : undefined}>{inline(words.join('\n'), own)}</p>)
    }
  }
  return out
}

export const Markdown = ({ children, own }: { children: string; own?: Own }) => (
  <div className={cn('flex min-w-0 flex-col gap-3 text-sm leading-relaxed break-words [overflow-wrap:anywhere]', own && 'gap-4 text-base')}>{blocks(children, own)}</div>
)
