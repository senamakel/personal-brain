import { useEffect, useId, useState } from 'react'
import { ArrowLeft, Check, Lock } from 'lucide-react'
import { FilterInput, PAGE_SIZE, Pager, usePage } from '@/components/filters'
import { Markdown } from '@/components/markdown'
import { Answer, CARD, Chip, FIT, LINK, Note, PageHeader, ROW, Scroll } from '@/components/panel'
import { WebLink } from '@/components/linked-text'
import { PersonLink } from '@/components/person'
import { SourceIcon, SourceLabel, sourceName } from '@/components/source-icon'
import { CANT_CALL_BACK } from '@/components/ai-access'
import { Switch } from '@/components/switch'
import { Button } from '@/components/ui/button'
import { setNotePrivate } from '@/lib/ai'
import type { ImportedNote, NameCount, NoteExcerpt } from '@/lib/api'
import { dayName, plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo, hrefWith, setParams, useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

type Data = { importedNotes: { total: number; sources: NameCount[]; notes: NoteExcerpt[] } }
const QUERY = `query ($search: String, $scope: String, $private: Boolean, $offset: Int, $limit: Int) {
  importedNotes(search: $search, scope: $scope, private: $private, offset: $offset, limit: $limit) {
    total sources { name count } notes { id scope kind title excerpt done createdAt copyId props aiReads privateBecause }
  }
}`
const ONE = 'query ($id: ID!) { note(id: $id) { id scope kind title body done createdAt copyId props aiReads privateBecause people { id name: displayName source } } }'

type OpenNote = ImportedNote & { people: { id: string; name: string; source: string }[] }
const text = (note: NoteExcerpt | ImportedNote, key: string) => (typeof note.props[key] === 'string' ? (note.props[key] as string) : null)
const dueOf = (note: NoteExcerpt | ImportedNote) => text(note, 'due')
const details = (note: NoteExcerpt | ImportedNote) => {
  const due = dueOf(note)
  return [note.done && 'finished', due ? `due ${dayName(due)}` : text(note, 'edited') ? `edited ${dayName(text(note, 'edited')!)}` : dayName(note.createdAt)].filter(Boolean).join(', ')
}
/** One line without the marks, which would only be noise there, and without the title, which many notes start with. */
const preview = ({ title, excerpt }: NoteExcerpt) => {
  const text = excerpt.replace(/!\[[^\]]*\]\([^)]*\)|(?<=\])\(https?:[^)]*\)?|\[[ xX]\]|\*\*|~~|`/g, '').replace(/^[\s>#*•-]+/gm, '').replace(/\*(\S[^*\n]*)\*/g, '$1').replace(/\s+/g, ' ').trim()
  return text.startsWith(title) ? text.slice(title.length).trim() : text
}

/** What you wrote in other apps. Not in the menu: it opens from My world and from Sources. */
export function Notes() {
  const { params } = useRoute()
  const page = usePage()
  const search = params.get('q') ?? ''
  const source = params.get('source')
  const open = params.get('note')
  const kept = params.get('private') === '1'
  const query = useQuery<Data>(QUERY, { search, scope: source, private: kept || null, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE })
  const sources = query.data?.importedNotes.sources ?? []
  const nothing = query.data && sources.length === 0

  return (
    <>
      {/* On a phone an open note has the page to itself. */}
      <div className={cn('flex flex-col gap-2', open && 'max-lg:hidden')}>
        <PageHeader title="Notes from other apps">
          What you wrote elsewhere, to look things up. AI reads it only from apps you switched on under{' '}
          <a href={hrefTo('sources')} className={cn(LINK, 'underline decoration-white/25')}>Sources</a>, and never a note with a <Lock aria-label="lock" className="inline size-3 align-baseline" />. Copy what matters now to{' '}
          <a href={hrefTo('world')} className={cn(LINK, 'underline decoration-white/25')}>My world</a>.
        </PageHeader>
        {!nothing && (
          <div className="flex flex-wrap items-center gap-2">
            <FilterInput label="Search titles and text" />
            {sources.length > 1 && (
              <>
                <Chip on={!source} onClick={() => setParams({ source: null, page: null, note: null })}>All</Chip>
                {sources.map((s) => (
                  <Chip key={s.name} on={source === s.name} onClick={() => setParams({ source: s.name, page: null, note: null })}>
                    <span><SourceLabel source={s.name} /></span> <span className="tabular-nums">{s.count.toLocaleString('en')}</span>
                  </Chip>
                ))}
              </>
            )}
            <Chip on={kept} onClick={() => setParams({ private: kept ? null : '1', page: null, note: null })}><Lock aria-hidden className="size-3" /> Kept from AI</Chip>
            {query.data && <p role="status" className="ml-auto text-sm text-muted-foreground tabular-nums">{plural(query.data.importedNotes.total, 'note')}</p>}
          </div>
        )}
      </div>
      {nothing ? (
        <div className={cn(CARD, 'flex flex-col gap-1 p-5')}>
          <h2 className="text-sm font-semibold">No notes yet</h2>
          <Note>
            Notion, Apple Notes, Reminders, and Google Keep and Drive show up here once they are imported. Copy their commands from <a href={hrefTo('sources')} className={cn(LINK, 'text-foreground underline decoration-white/25')}>Sources</a>.
          </Note>
        </div>
      ) : (
        <div className="grid items-start gap-2 fit:min-h-60 fit:flex-1 fit:grid-rows-1 fit:items-stretch lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section aria-label="Notes" className={cn(CARD, FIT, 'min-w-0', open && 'max-lg:hidden')}>
            <Answer query={query} className={cn(FIT, 'fit:flex-1')}>
              {({ importedNotes: { total, notes } }) => (
                <>
                  <Scroll about={JSON.stringify([search, source, kept, page])} className="fit:flex-1">
                    {total === 0 && <div className="p-5"><Note>{search ? 'No note has all of these words.' : 'There are none.'}</Note></div>}
                    <ul>
                      {notes.map((n) => (
                        <li key={n.id} className="border-t border-white/[0.05] first:border-t-0">
                          <a href={hrefWith({ note: n.id })} aria-current={n.id === open || undefined} className={cn(ROW, 'flex gap-3 px-4 py-2.5 text-sm', n.id === open && 'bg-white/[0.08]')}>
                            <SourceIcon source={n.scope} alone className="mt-0.5 size-4" />
                            <span className="min-w-0 flex-1">
                              <span className={cn('block truncate font-medium', n.done && 'text-muted-foreground line-through')}>{n.title}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {[details(n), preview(n)].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                            {n.privateBecause && <Lock aria-label="Kept away from AI" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
                            {n.copyId && <Check aria-label="In My world" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </Scroll>
                  <Pager page={page} total={total} />
                </>
              )}
            </Answer>
          </section>
          {open ? <Reader key={open} id={open} /> : <div className={cn(CARD, 'p-5 max-lg:hidden')}><Note>Choose a note to read it here.</Note></div>}
        </div>
      )}
    </>
  )
}

function Reader({ id }: { id: string }) {
  const query = useQuery<{ note: OpenNote | null }>(ONE, { id })
  // On a phone the list can be scrolled far down, and is gone now. Elsewhere the note has its own scrolling.
  useEffect(() => void document.querySelector('main')?.scrollTo({ top: 0 }), [])
  return (
    <section aria-label="Note" className={cn(CARD, FIT, 'min-w-0')}>
      <Scroll className="p-4 fit:flex-1 md:p-5">
      <a href={hrefWith({ note: null })} className={cn(LINK, '-mt-1 mb-3 inline-flex h-9 items-center gap-2 text-sm text-muted-foreground lg:hidden')}>
        <ArrowLeft className="size-4" /> All notes
      </a>
      <Answer query={query}>
        {({ note }) => (note && note.scope !== 'world' ? <Open note={note} /> : <Note>This note isn't here any more.</Note>)}
      </Answer>
      </Scroll>
    </section>
  )
}

const Open = ({ note }: { note: OpenNote }) => (
  <article className="flex flex-col gap-4">
    <header className="flex flex-col gap-1.5">
      {text(note, 'path') && <p className="text-xs break-words text-muted-foreground">{text(note, 'path')}</p>}
      <h2 className="text-lg leading-snug font-semibold break-words">{note.title}</h2>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span><SourceLabel source={note.scope} /></span>
        <span className="first-letter:uppercase">{details(note)}</span>
        {text(note, 'url')?.startsWith('https://') && <WebLink href={text(note, 'url')!}>Open in {sourceName(note.scope)}</WebLink>}
      </p>
      {note.people.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          Mentions {note.people.map((p) => <PersonLink key={p.id} id={p.id} className="text-foreground hover:underline">{p.name}</PersonLink>)}
        </p>
      )}
      {note.props.partial === true && <Note>Some of this page is missing here, because it could not be read. The rest is in {sourceName(note.scope)}.</Note>}
    </header>
    {note.body ? <Markdown>{note.body}</Markdown> : <Note>There is nothing more in it than the title.</Note>}
    <NoteAccess note={note} />
    <CopyToWorld note={note} />
  </article>
)

const KEPT = {
  TAG: 'No model reads this note.',
  UNCHECKED: 'No model reads this note, because nobody can tell yet whether it is tagged #private in the app. The next import does. Switch this off to let AI read it before that.',
  APP: 'It is tagged #private in the app, so no model reads it. Take the tag off there and import again.',
  TEXT: 'It says #private in its text or title, or where it is, so no model reads it. Change that in the app and import again.',
}
/** The switch of one note, on top of the one its app has. */
function NoteAccess({ note }: { note: ImportedNote }) {
  const id = useId()
  const why = note.privateBecause
  return (
    <section className="flex items-start gap-3 border border-white/[0.07] p-3">
      <Switch id={id} checked={why !== null} disabled={why === 'APP' || why === 'TEXT'} onCheckedChange={(on) => void setNotePrivate(note.id, on)} className="mt-0.5" />
      <div className="flex min-w-0 flex-col gap-1.5 text-xs text-pretty text-muted-foreground">
        <label htmlFor={id} className="flex w-fit cursor-pointer items-center gap-1.5 text-sm font-medium text-foreground">
          {why && <Lock aria-hidden className="size-3" />} Keep away from AI
        </label>
        <p>
          {why ? KEPT[why] : note.aiReads ? <>AI may read this note. {CANT_CALL_BACK}</> : (
            <>No model reads it now, because <a href={hrefTo('sources')} className={cn(LINK, 'underline decoration-white/25')}>{sourceName(note.scope)}</a> is switched off. This keeps it private even if you turn that on.</>
          )}
        </p>
      </div>
    </section>
  )
}

/** Asks what the copy is for, because an open note in My world goes to the models with every job. */
function CopyToWorld({ note }: { note: ImportedNote }) {
  const copyNote = useBrain((s) => s.copyNote)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  if (note.copyId)
    return (
      <p className="flex items-center gap-2 border-t border-white/[0.07] pt-4 text-sm text-muted-foreground">
        <Check aria-hidden className="size-4" /> <span>There is a copy in <a href={hrefTo('world')} className={cn(LINK, 'text-foreground underline decoration-white/25')}>My world</a>.</span>
      </p>
    )
  const copy = async (shared: boolean) => {
    setBusy(true)
    if (await copyNote(note.id, shared)) setAsking(false)
    setBusy(false)
  }
  return (
    <div className="flex flex-col items-start gap-3 border-t border-white/[0.07] pt-4">
      {asking ? (
        <div role="group" aria-label="Copy to My world" className="flex flex-col gap-3">
          <Note>May the agents read the copy? If so, its whole text is sent to a model each time they look for something. Whether AI reads this note itself doesn't change.</Note>
          <div className="flex flex-wrap gap-2">
            <Button autoFocus size="sm" disabled={busy} onClick={() => void copy(false)}><Lock /> No, keep it private</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void copy(true)}>Yes, let them read it</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setAsking(true)}>Copy to My world</Button>
      )}
    </div>
  )
}
