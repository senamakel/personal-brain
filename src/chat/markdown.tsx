import { MarkdownTextPrimitive } from '@assistant-ui/react-markdown'
import { MessageSquareText } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import remarkGfm from 'remark-gfm'
import { useAuiState } from '@assistant-ui/react'
import { WebLink } from '@/components/linked-text'
import { PersonLink } from '@/components/person'
import { SourceIcon } from '@/components/source-icon'
import type { Shown } from './runtime'

const PLUGINS = [remarkGfm]
/** Only what a citation or a web address looks like. */
const keepUrl = (url: string) => (/^(person:\d+|message:\d+-\d+|https?:\/\/\S+)$/i.test(url) ? url : '')

/**
 * People and messages open in the drawer. A web address opens in a new tab if the server found it in your own data.
 * Any other is only shown: a message from someone else could have put it there, with private data in it.
 */
function Link({ href = '', children }: { href?: string; children?: ReactNode }) {
  const { sources, links } = useAuiState((s) => s.message.metadata.custom) as Shown
  const [, kind, id] = href.match(/^(person:|message:\d+-)(\d+)$/) ?? []
  if (!kind && links.includes(href)) return <WebLink href={href}>{children === href ? href : <>{children} ({href})</>}</WebLink>
  if (!kind) return href && href !== children ? <span className="break-words">{children} <span className="text-muted-foreground">({href})</span></span> : <span className="break-words">{children}</span>
  const source = kind === 'person:' && sources[id]
  return (
    <PersonLink id={id} className="underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground">
      {children}
      {source && <SourceIcon source={source} alone className="ml-1" />}
      {kind !== 'person:' && <MessageSquareText aria-label=", opens the chat" className="ml-1 inline size-3 align-baseline text-muted-foreground" />}
    </PersonLink>
  )
}

const COMPONENTS: ComponentProps<typeof MarkdownTextPrimitive>['components'] = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // Never loaded. The server already removes them.
  img: ({ alt }) => <>{alt}</>,
  // Answers have no headings of their own on the page.
  h1: ({ children }) => <p className="font-semibold">{children}</p>,
  h2: ({ children }) => <p className="font-semibold">{children}</p>,
  h3: ({ children }) => <p className="font-semibold">{children}</p>,
  ul: ({ children }) => <ul className="flex list-disc flex-col gap-1 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground">
      {children}
    </ol>
  ),
  table: ({ children }) => (
    <div className="max-w-full overflow-x-auto [scrollbar-width:thin]" tabIndex={0} role="group" aria-label="Table">
      <table className="border-collapse text-left tabular-nums">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th style={style} className="border-b border-white/15 py-1.5 pr-5 text-xs font-medium text-muted-foreground last:pr-0">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={style} className="border-b border-white/[0.07] py-1.5 pr-5 align-top last:pr-0">
      {children}
    </td>
  ),
  blockquote: ({ children }) => <blockquote className="border-l-2 border-white/15 pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ children }) => <code className="bg-white/5 px-1 font-mono text-[0.9em] break-words">{children}</code>,
  pre: ({ children }) => <pre className="max-w-full overflow-x-auto bg-white/5 p-3 text-xs">{children}</pre>,
  hr: () => <hr className="border-white/[0.07]" />,
}

export const Markdown = () => (
  <MarkdownTextPrimitive skipHtml remarkPlugins={PLUGINS} urlTransform={keepUrl} components={COMPONENTS} className="flex min-w-0 flex-col gap-3 leading-relaxed break-words text-pretty" />
)
