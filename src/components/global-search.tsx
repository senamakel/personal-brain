import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Hash, Search } from 'lucide-react'
import { EVENT, eventIcon, eventName, when } from '@/components/events'
import { SourceIcon } from '@/components/source-icon'
import { Input } from '@/components/ui/input'
import type { BrainEvent, DocumentHit, Group, MessageHit, NameCount, Person } from '@/lib/api'
import { toFilter } from '@/lib/filter'
import { ago, jobOf, plural } from '@/lib/format'
import { useQuery, useSettled } from '@/lib/query'
import { hrefTo, openGroup, openPerson } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Found = { peoplePage: { total: number; people: Person[] }; searchMessages?: MessageHit[]; groups?: { groups: Group[] }; tags?: NameCount[]; events?: BrainEvent[] }
const QUERY = `query ($search: String! = "", $tag: String, $scope: String, $messages: Boolean!) {
  peoplePage(search: $search, tag: $tag, scope: $scope, limit: 6) { total people { id name: displayName role company source } }
  searchMessages(query: $search, scope: $scope, limit: 20) @include(if: $messages) { id channel fromMe body sentAt person { id name: displayName isMe } group { id name } }
  groups(search: $search, scope: $scope, limit: 4) @include(if: $messages) { groups { id name source memberCount } }
  events(search: $search, scope: $scope, limit: 4) @include(if: $messages) { ${EVENT} }
  tags(scope: $scope) @skip(if: $messages) { name count }
}`

/** Slower, and each one can go to the embedding model, so it is asked for on its own and only after a pause. */
const MEANING = `query ($search: String!, $scope: String) {
  search(query: $search, scope: $scope, limit: 12) { id kind scope noteId title snippet byMeaning lastAt messageIds person { id name: displayName source } group { id name source } }
}`
const PAUSE_MS = 400
const MAX_RELATED = 6

/** Those from other apps aren't in My world. */
const pageOf = (d: DocumentHit) => (d.kind !== 'NOTE' ? hrefTo('insights') : d.scope === 'world' ? hrefTo('world') : hrefTo('notes', { note: d.noteId }))

type Option = { key: string; group: string; run: () => void; content: ReactNode }

/** Finds people, messages and #tags from any page. On the overview, the galaxy lights up what it finds. */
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
    setEntered(false)
  }

  const scope = useBrain((s) => s.scope)
  const filter = toFilter(search)
  const byTag = filter.tag !== undefined
  const { data, stale, error } = useQuery<Found>(search.trim() ? QUERY : null, { ...filter, scope, messages: !byTag })
  const text = search.trim()
  const settled = useSettled(text, PAUSE_MS)
  const worthAsking = !byTag && text.length >= 3
  const meaning = useQuery<{ search: DocumentHit[] }>(worthAsking && settled === text ? MEANING : null, { search: text, scope }, undefined, true)
  const [active, setActive] = useState(0)
  /** Enter was pressed before the answer was there. */
  const [entered, setEntered] = useState(false)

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
  const group = (id: string) => finish(() => openGroup(id))
  // A lone "#" is asking which tags there are, not for everybody.
  const page = byTag && !filter.tag ? null : data?.peoplePage
  const messages = (data?.searchMessages ?? []).slice(0, 8)
  const shown = new Set(messages.map((m) => m.id))
  // Not what the words found already.
  const related = (meaning.stale ? [] : (meaning.data?.search ?? []))
    .filter((d) => d.byMeaning && !d.messageIds.some((id) => shown.has(id)) && !(d.kind === 'PROFILE' && page?.people.some((p) => p.id === d.person?.id)))
    .slice(0, MAX_RELATED)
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
          <span className="block truncate font-medium">{p.name} <SourceIcon source={p.source} alone className="ml-1" /></span>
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
            content: <span className="text-foreground">See all {page.total.toLocaleString('en')} people</span>,
          },
        ]
      : []),
    ...(data?.groups?.groups ?? []).map((g) => ({
      key: `g${g.id}`,
      group: 'Groups',
      run: group(g.id),
      content: (
        <>
          <span className="block truncate font-medium">{g.name} <SourceIcon source={g.source} alone className="ml-1" /></span>
          {g.memberCount !== null && <span className="block truncate text-xs text-muted-foreground">{plural(g.memberCount, 'member')}</span>}
        </>
      ),
    })),
    ...messages.map((m) => ({
      key: `m${m.id}`,
      group: 'Messages',
      run: m.group ? group(m.group.id) : person(m.person.id),
      content: (
        <>
          <span className="flex justify-between gap-3">
            <span className="truncate font-medium">{m.person.name}{m.group && <span className="font-normal text-muted-foreground"> in {m.group.name}</span>} <SourceIcon source={m.channel} alone className="ml-1" /></span>
            <span className="shrink-0 text-xs text-muted-foreground">{ago(m.sentAt)}</span>
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{m.body}</span>
        </>
      ),
    })),
    // Those with somebody to open. A title says little about the rest.
    ...(data?.events ?? []).filter((e) => e.people.length).map((e) => {
      const Icon = eventIcon(e)
      return {
        key: `e${e.id}`,
        group: 'Meetings',
        run: person(e.people[0].id),
        content: (
          <>
            <span className="flex items-center gap-2"><Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate font-medium">{eventName(e)}</span></span>
            <span className="block truncate text-xs text-muted-foreground">{when(e)}, {[...new Set(e.people.map((p) => p.name))].join(', ')}</span>
          </>
        ),
      }
    }),
    // Last, so that nothing moves when they arrive.
    ...related.map((d) => ({
      key: `d${d.id}`,
      group: 'Similar in meaning',
      run: d.group ? group(d.group.id) : d.person ? person(d.person.id) : finish(() => void (location.hash = pageOf(d))),
      content: (
        <>
          <span className="flex justify-between gap-3">
            <span className="truncate font-medium">{d.person && d.kind !== 'INSIGHT' ? d.person.name : (d.group?.name ?? d.title)} {(d.person ?? d.group) && <SourceIcon source={(d.person ?? d.group)!.source} alone className="ml-1" />}</span>
            {d.lastAt && <span className="shrink-0 text-xs text-muted-foreground">{ago(d.lastAt)}</span>}
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{d.snippet}</span>
        </>
      ),
    })),
  ]
  const nothing = error ?? (data && !(worthAsking && (settled !== text || (meaning.stale && !meaning.error))) ? (byTag ? 'Nobody has this tag.' : 'No people, groups or messages match.') : 'Searching')
  const current = Math.min(active, options.length - 1)
  const showing = open && Boolean(search.trim())
  // What is listed until then is about something else that was typed before.
  useEffect(() => {
    if (!entered || stale) return
    setEntered(false)
    if (showing) options[current]?.run()
  }, [entered, stale])
  const onKeyDown = (e: KeyboardEvent) => {
    // This Enter only ends a word in a script that is composed, such as Japanese.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      setEntered(false)
      if (showing) setOpen(false)
      else setSearch('')
    } else if (e.key === 'Enter' && showing) stale ? setEntered(true) : options[current]?.run()
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      if (options.length) setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
    }
  }
  return (
    <div className="relative min-w-0 flex-1 md:max-w-lg" onBlur={() => (setOpen(false), setEntered(false))}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={input}
        // Not type="search": its clear button would steal Escape.
        role="combobox"
        aria-label="Search people, groups, messages and tags"
        aria-expanded={showing}
        aria-controls="search-results"
        aria-activedescendant={showing && current >= 0 ? `search-${current}` : undefined}
        autoComplete="off"
        placeholder="Search people, messages, #tags"
        className="h-10 pl-9"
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
        aria-busy={stale}
        hidden={!showing}
        // Keeps the focus in the field, so a click isn't lost to its blur.
        onMouseDown={(e) => e.preventDefault()}
        className="absolute top-full right-0 left-0 z-40 mt-1.5 max-h-[min(28rem,60dvh)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-sm shadow-2xl shadow-black/60 max-sm:fixed max-sm:inset-x-3 max-sm:top-16"
      >
        {options.length === 0 && <p className="px-2.5 py-2 text-muted-foreground">{nothing}</p>}
        {options.map((o, i) => (
          <div key={o.key} role="presentation" className={cn('transition-opacity', stale && 'opacity-50 delay-200')}>
            {o.group !== options[i - 1]?.group && (
              <p role="presentation" className="px-2.5 pt-2 pb-1 text-xs text-muted-foreground">
                {o.group}
              </p>
            )}
            <div
              id={`search-${i}`}
              role="option"
              aria-selected={i === current}
              ref={i === current ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onClick={o.run}
              onMouseMove={() => i !== current && setActive(i)}
              className={cn('cursor-default px-2.5 py-1.5', i === current && 'bg-star/10')}
            >
              {o.content}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
