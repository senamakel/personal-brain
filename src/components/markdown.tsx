import type { ReactNode } from 'react'

/*
 * Notes from other apps, shown as Markdown. Everything becomes a React element with text in it, never HTML, so a
 * note can't run anything. Pictures are not loaded: asking for one would tell its server that you read the note.
 */

const INLINE = /(`[^`\n]+`)|!\[([^\]\n]*)\]\([^)\s]*\)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])|\*\*([^*\n]+)\*\*|(?<![\p{L}\p{N}*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\p{L}\p{N}*])|~~([^~\n]+)~~/gu

const Link = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="break-all underline decoration-white/30 underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring">
    {children}
  </a>
)

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let from = 0
  for (const m of text.matchAll(INLINE)) {
    const [all, code, alt, label, href, url, bold, italic, struck] = m
    if (m.index > from) out.push(text.slice(from, m.index))
    const key = m.index
    if (code) out.push(<code key={key} className="bg-white/5 px-1 font-mono text-[0.9em]">{code.slice(1, -1)}</code>)
    else if (alt !== undefined) out.push(<span key={key} className="text-muted-foreground">[picture{alt && `: ${alt}`}]</span>)
    // The address is shown too, because the text of a link can claim to be another one.
    else if (href) out.push(<span key={key}>{label} (<Link href={href}>{href}</Link>)</span>)
    else if (url) out.push(<Link key={key} href={url}>{url}</Link>)
    else if (bold) out.push(<strong key={key} className="font-semibold">{inline(bold)}</strong>)
    else if (italic) out.push(<em key={key}>{inline(italic)}</em>)
    else if (struck) out.push(<s key={key}>{struck}</s>)
    from = m.index + all.length
  }
  if (from < text.length) out.push(text.slice(from))
  return out
}

const ITEM = /^(\s*)(?:([-*•◦‣+])|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/

function blocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const key = i
    if (!line.trim()) i++
    else if (/^\s*```/.test(line)) {
      const code: string[] = []
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i])
      i++
      out.push(<pre key={key} className="max-w-full overflow-x-auto bg-white/5 p-3 text-xs">{code.join('\n')}</pre>)
    } else if (/^#{1,6}\s+\S/.test(line)) {
      out.push(<h3 key={key} className="font-semibold">{inline(line.replace(/^#+\s+/, ''))}</h3>)
      i++
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(<hr key={key} className="border-white/[0.07]" />)
      i++
    } else if (/^\s*>/.test(line)) {
      const quoted: string[] = []
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quoted.push(lines[i].replace(/^\s*>\s?/, ''))
      out.push(<blockquote key={key} className="flex flex-col gap-3 border-l-2 border-white/15 pl-3 text-muted-foreground">{blocks(quoted.join('\n'))}</blockquote>)
    } else if (ITEM.test(line)) {
      const items: ReactNode[] = []
      for (; i < lines.length; i++) {
        const m = lines[i].match(ITEM)
        if (!m) break
        const [, indent, , number, box, words] = m
        items.push(
          <li key={i} className="flex gap-2" style={{ marginLeft: `${Math.min(Math.floor(indent.replace(/\t/g, '  ').length / 2), 4)}rem` }}>
            <span aria-hidden={box === undefined} className="shrink-0 text-muted-foreground tabular-nums">
              {box === undefined ? (number ? `${number}.` : '•') : box === ' ' ? '☐' : '☑'}
            </span>
            <span className="min-w-0">{inline(words)}</span>
          </li>,
        )
      }
      out.push(<ul key={key} className="flex flex-col gap-1">{items}</ul>)
    } else {
      // Notes are typed line by line, so each line break is one that was meant.
      const words: string[] = []
      for (; i < lines.length && lines[i].trim() && !ITEM.test(lines[i]) && !/^(?:#{1,6}\s+\S|\s*```|\s*>)/.test(lines[i]); i++) words.push(lines[i])
      out.push(<p key={key} className="whitespace-pre-wrap">{inline(words.join('\n'))}</p>)
    }
  }
  return out
}

export const Markdown = ({ children }: { children: string }) => (
  <div className="flex min-w-0 flex-col gap-3 text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{blocks(children)}</div>
)
