import { useEffect, useMemo } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { FilterInput } from '@/components/filters'
import { Markdown, type Own } from '@/components/markdown'
import { LINK, Note } from '@/components/panel'
import { anchorOf, chapters, contents, find, FRONT, inOrder, pictureOf, targetOf, type Chapter } from '@/lib/docs'
import { hrefTo, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'

const HEADING = ['text-3xl font-medium tracking-tight', 'mt-6 text-xl font-medium tracking-tight', 'mt-2 text-lg font-medium']
const looks = (chapter: Chapter): Own => ({
  heading: (level, text, key) => {
    const Name = `h${Math.min(level, 3)}` as 'h1' | 'h2' | 'h3'
    return <Name key={key} id={anchorOf(text)} tabIndex={-1} className={cn('scroll-mt-4 outline-none', HEADING[Math.min(level, 3) - 1])}>{text}</Name>
  },
  link: (href, text, key) => {
    const target = targetOf(chapter, href)
    const look = cn(LINK, 'font-medium underline decoration-star/40')
    if ('page' in target) return <a key={key} href={hrefTo('docs', { chapter: target.page, at: target.at })} className={look}>{text}</a>
    return <a key={key} href={target.url} target="_blank" rel="noopener noreferrer" className={look}>{text}<ExternalLink aria-hidden className="ml-1 inline size-3.5 align-baseline" /><span className="sr-only"> (opens in a new tab)</span></a>
  },
  image: (src, alt, key) => <img key={key} src={pictureOf(chapter, src)} alt={alt} width={2040} height={1200} className="h-auto w-full rounded-xl border border-border" />,
  code: (text, key) => <CopyCommand key={key} command={text} label="this text" />,
})

/** The docs of the whole app, from the files in docs/app. */
export default function Docs() {
  const { params } = useRoute()
  const query = params.get('q') ?? ''
  const at = params.get('at')
  const asked = params.get('chapter')
  const chapter = asked && asked !== 'README' ? chapters.get(asked) : FRONT
  const own = useMemo(() => chapter && looks(chapter), [chapter])
  useEffect(() => {
    if (query) return
    const heading = at && document.getElementById(at)
    if (heading) return void (heading.scrollIntoView({ block: 'start' }), heading.focus({ preventScroll: true }))
    document.querySelector('main')?.scrollTo?.({ top: 0 })
  }, [chapter, at, query])

  const front = chapter === FRONT
  const index = chapter ? inOrder.indexOf(chapter) : -1
  const [before, after] = [inOrder[index - 1], index >= 0 ? inOrder[index + 1] : undefined]
  return (
    <div className="flex gap-10">
      <aside className="sticky top-0 hidden max-h-[calc(100dvh-5rem)] w-56 shrink-0 self-start overflow-y-auto pb-6 [scrollbar-width:thin] lg:block">
        <nav aria-label="Chapters" className="flex flex-col gap-5">
          {contents.map((part) => (
            <div key={part.name} className="flex flex-col gap-1">
              <h2 className="px-2 text-sm text-muted-foreground">{part.name}</h2>
              <ul>
                {part.chapters.map((c) => (
                  <li key={c.id}>
                    <a href={hrefTo('docs', { chapter: c.id })} aria-current={c === chapter ? 'page' : undefined} className={cn('block rounded-md px-2 py-1.5 text-sm hover:bg-star/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring', c === chapter && 'bg-star/15 font-medium')}>{c.title}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 max-w-2xl flex-1 flex-col gap-6">
        <div className="flex items-center gap-3">
          {!front && <a href={hrefTo('docs')} className={cn(LINK, 'shrink-0 text-sm text-muted-foreground lg:hidden')}>All chapters</a>}
          <FilterInput label="Search the docs" />
        </div>
        {query.trim() ? <Results query={query} /> : !chapter || !own ? (
          <Note>There is no such chapter. <a href={hrefTo('docs')} className={cn(LINK, 'underline')}>See all chapters</a></Note>
        ) : (
          <article aria-label={chapter.title}><Markdown own={own}>{chapter.text}</Markdown></article>
        )}
        {!query.trim() && (before || after) && (
          <nav aria-label="Next and previous chapter" className="flex justify-between gap-4 border-t border-border pt-4 text-sm font-medium">
            {before ? <a href={hrefTo('docs', { chapter: before.id })} className={cn(LINK, 'flex items-center gap-2')}><ArrowLeft aria-hidden className="size-4 shrink-0" />{before.title}</a> : <span />}
            {after && <a href={hrefTo('docs', { chapter: after.id })} className={cn(LINK, 'flex items-center gap-2 text-right')}>{after.title}<ArrowRight aria-hidden className="size-4 shrink-0" /></a>}
          </nav>
        )}
      </div>
    </div>
  )
}

function Results({ query }: { query: string }) {
  const hits = find(query)
  if (hits.length === 0) return <div role="status"><Note>Nothing in the docs has all of these words. Try fewer, or simpler ones.</Note></div>
  return (
    <ul aria-label="Found in the docs" className="flex flex-col gap-1">
      {hits.map(({ chapter, heading, snippet }) => (
        <li key={`${chapter.id} ${heading}`}>
          <a href={hrefTo('docs', { chapter: chapter.id, at: heading && anchorOf(heading) })} className="flex flex-col gap-1 rounded-md px-3 py-2.5 hover:bg-star/5 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="font-medium">{chapter.title}{heading && <span className="text-muted-foreground">, {heading}</span>}</span>
            <span className="text-sm text-pretty text-muted-foreground">{snippet}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
