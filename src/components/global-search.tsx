import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Hash, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import type { MessageHit, NameCount, Person } from '@/lib/api'
import { toFilter } from '@/lib/filter'
import { ago, jobOf, plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo, openPerson } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Found = { peoplePage: { total: number; people: Person[] }; searchMessages?: MessageHit[]; tags?: NameCount[] }
const QUERY = `query ($search: String! = "", $tag: String, $scope: String, $messages: Boolean!) {
  peoplePage(search: $search, tag: $tag, scope: $scope, limit: 6) { total people { id name role company } }
  searchMessages(query: $search, scope: $scope, limit: 20) @include(if: $messages) { id channel fromMe body sentAt person { id name } }
  tags(scope: $scope) @skip(if: $messages) { name count }
}`

type Option = { key: string; group: string; run: () => void; content: ReactNode }

/** Finds people, messages and #tags from any page. On the overview, the brain lights up what it finds. */
export function GlobalSearch() {
  const search = useBrain((s) => s.search)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey)) return
      e.preventDefault()
      input.current?.focus()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const setSearch = (search: string) => {
    useBrain.setState(search.trim() ? { search } : { search, hits: [] })
    setOpen(true)
  }
  const shared = { search, open, setOpen, setSearch, input }
  return search.trim() ? <WithResults {...shared} /> : <Box {...shared} options={[]} active={-1} />
}

type BoxProps = {
  search: string
  open: boolean
  setOpen: (open: boolean) => void
  setSearch: (search: string) => void
  input: React.RefObject<HTMLInputElement | null>
}

function WithResults(props: BoxProps) {
  const { search, setOpen, setSearch } = props
  const scope = useBrain((s) => s.scope)
  const filter = toFilter(search)
  const byTag = filter.tag !== undefined
  const { data, stale, error } = useQuery<Found>(QUERY, { ...filter, scope, messages: !byTag })
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (!stale) useBrain.setState({ hits: data?.searchMessages ?? [] })
  }, [data, stale])
  useEffect(() => setActive(0), [search, scope])

  const finish = (run: () => void) => () => {
    setSearch('')
    setOpen(false)
    run()
  }
  const person = (id: string) => finish(() => openPerson(id))
  // A lone "#" is asking which tags there are, not for everybody.
  const page = byTag && !filter.tag ? null : data?.peoplePage
  const options: Option[] = [
    ...(byTag ? (data?.tags ?? []) : [])
      .filter((t) => t.name.startsWith(filter.tag!) && t.name !== filter.tag)
      .slice(0, 6)
      .map((t) => ({
        key: `#${t.name}`,
        group: 'Tags',
        run: () => setSearch(`#${t.name}`),
        content: (
          <span className="flex items-center gap-2">
            <Hash className="size-3.5 text-muted-foreground" />
            <span className="min-w-0 truncate">{t.name}</span>
            <span className="ml-auto text-xs text-muted-foreground">{plural(t.count, 'person', 'people')}</span>
          </span>
        ),
      })),
    ...(page?.people ?? []).map((p) => ({
      key: `p${p.id}`,
      group: 'People',
      run: person(p.id),
      content: (
        <>
          <span className="block truncate font-medium">{p.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{jobOf(p)}</span>
        </>
      ),
    })),
    ...(page && page.total > page.people.length
      ? [
          {
            key: 'all',
            group: 'People',
            run: finish(() => void (location.hash = hrefTo('people', byTag ? { tag: filter.tag! } : { q: search.trim() }))),
            content: <span className="text-[#8cc4ff]">See all {page.total.toLocaleString('en')} people</span>,
          },
        ]
      : []),
    ...(data?.searchMessages ?? []).slice(0, 8).map((m) => ({
      key: `m${m.id}`,
      group: 'Messages',
      run: person(m.person.id),
      content: (
        <>
          <span className="flex justify-between gap-3">
            <span className="truncate font-medium">{m.person.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{ago(m.sentAt)}</span>
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{m.body}</span>
        </>
      ),
    })),
  ]
  const nothing = error ?? (data ? (byTag ? 'Nobody has this tag.' : 'No people or messages match.') : 'Searching')
  return <Box {...props} options={options} active={Math.min(active, options.length - 1)} setActive={setActive} nothing={nothing} />
}

function Box({
  search, open, setOpen, setSearch, input, options, active, setActive, nothing,
}: BoxProps & { options: Option[]; active: number; setActive?: (i: number) => void; nothing?: string }) {
  const showing = open && Boolean(search.trim())
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (showing) setOpen(false)
      else setSearch('')
    } else if (e.key === 'Enter' && showing) options[active]?.run()
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      if (options.length) setActive?.((active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
    }
  }
  return (
    <div className="relative min-w-0 flex-1 md:max-w-lg" onBlur={() => setOpen(false)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={input}
        // Not type="search": its clear button would steal Escape.
        role="combobox"
        aria-label="Search people, messages and tags"
        aria-expanded={showing}
        aria-controls="search-results"
        aria-activedescendant={showing && active >= 0 ? `search-${active}` : undefined}
        autoComplete="off"
        placeholder="Search people, messages, #tags"
        className="h-10 rounded-xl pl-9"
        value={search}
        onFocus={() => setOpen(true)}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 font-sans text-xs text-muted-foreground lg:block">
        {search ? '' : navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl K'}
      </kbd>
      <div
        id="search-results"
        role="listbox"
        aria-label="Search results"
        hidden={!showing}
        // Keeps the focus in the field, so a click isn't lost to its blur.
        onMouseDown={(e) => e.preventDefault()}
        className="absolute top-full right-0 left-0 z-40 mt-1.5 max-h-[min(28rem,60dvh)] overflow-y-auto rounded-xl border border-white/10 bg-popover p-1.5 text-sm shadow-2xl shadow-black/60 max-sm:fixed max-sm:inset-x-3 max-sm:top-16"
      >
        {options.length === 0 && <p className="px-2.5 py-2 text-muted-foreground">{nothing}</p>}
        {options.map((o, i) => (
          <div key={o.key} role="presentation">
            {o.group !== options[i - 1]?.group && (
              <p role="presentation" className="px-2.5 pt-2 pb-1 text-xs text-muted-foreground">
                {o.group}
              </p>
            )}
            <div
              id={`search-${i}`}
              role="option"
              aria-selected={i === active}
              ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onClick={o.run}
              onMouseMove={() => i !== active && setActive?.(i)}
              className={cn('cursor-default rounded-lg px-2.5 py-1.5', i === active && 'bg-white/10')}
            >
              {o.content}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
