import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { Plus, X } from 'lucide-react'
import { create } from 'zustand'
import { CARD, LINK, Note, PageHeader, Scroll, Panel, ROW } from '@/components/panel'
import { PropsEditor } from '@/components/props-editor'
import { SourceLabel } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { NameCount, Note as NoteType } from '@/lib/api'
import { useQuery } from '@/lib/query'
import { hrefTo } from '@/lib/router'
import { stack, useColumns } from '@/lib/stack'
import { splitTags, tagsOf } from '@/lib/tags'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const KINDS = [
  { kind: 'job', name: 'Job', group: 'Job', hint: 'What you do, and what you are responsible for.' },
  { kind: 'goal', name: 'Goal', group: 'Goals', hint: 'What you want to be true in a few months.' },
  { kind: 'task', name: 'Task', group: 'Tasks', hint: 'What you have to get done now.' },
]
const isMainKind = (kind: string) => KINDS.some((k) => k.kind === kind)

/**
 * The notes being edited, by id, with what is typed and not saved yet. A field nobody touched isn't in here and shows what is
 * stored. Not in the editor itself, which is made anew whenever its panel moves to another column, such as when a phone is turned.
 */
type Draft = { title?: string; body?: string; /** Where the keyboard is */ field: 'title' | 'body' }
const useDrafts = create<Record<string, Draft>>()(() => ({}))
const edit = (id: string, change: Partial<Draft>) => useDrafts.setState((s) => ({ [id]: { ...(s[id] ?? { field: 'title' }), ...change } }))
const close = (id: string) => useDrafts.setState(({ [id]: _, ...others }) => others, true)

/** Saves only what was changed, or it would undo what was written elsewhere since. True if nothing is left to save. */
async function save(id: string) {
  const { notes, updateNote } = useBrain.getState()
  const [draft, note] = [useDrafts.getState()[id], notes.find((n) => n.id === id)]
  if (!draft || !note) return true
  const { title, body } = draft
  const split = !title?.trim() || title === note.title ? { title: note.title, tags: [] } : splitTags(title)
  const input = { ...(split.title !== note.title && { title: split.title }), ...(body !== undefined && body !== note.body && { body }) }
  // Without its tags at once, so that they aren't added twice.
  if (title !== undefined) edit(id, { title: split.title })
  const saved = (!Object.keys(input).length && !split.tags.length) || (await updateNote(id, input, split.tags))
  const now = useDrafts.getState()[id]
  // Whatever was typed meanwhile stays as it is.
  if (now) edit(id, { ...(now.title === split.title && { title: saved ? undefined : title }), ...(saved && now.body === body && { body: undefined }) })
  return saved
}

/** About how many notes fit in the height of a panel's title and edges */
const HEADER_ROWS = 2

/** What you are working on now. */
export function World() {
  const notes = useBrain((s) => s.notes)
  const load = useBrain((s) => s.load)
  // The agents and other tabs can write here too.
  useEffect(() => void load(), [load])
  // Leaving with the Back button takes the focus out of no field. What can't be saved is still there when you come back.
  useEffect(() => () => Object.keys(useDrafts.getState()).forEach((id) => void save(id).then((saved) => saved && close(id))), [])
  const [kind, setKind] = useState('task')
  const field = useRef<HTMLInputElement>(null)
  const open = notes.filter((n) => !n.done)
  const others = open.filter((n) => !isMainKind(n.kind))
  const done = notes.filter((n) => n.done)
  const columns = useColumns()
  const panels: { title: string; notes: NoteType[]; add?: string; hint?: string }[] = [
    ...KINDS.map((k) => ({ title: k.group, notes: open.filter((n) => n.kind === k.kind), add: k.kind, hint: k.hint })),
    ...(others.length > 0 ? [{ title: 'Other notes', notes: others }] : []),
    ...(done.length > 0 ? [{ title: 'Finished', notes: done }] : []),
  ]
  const start = (kind: string) => {
    setKind(kind)
    field.current?.focus()
  }

  return (
    <>
      <PageHeader title="Goals and tasks">
        Say what you are working on, and Superbrain knows which people matter for it. Add #private to a note and no AI ever reads it.
      </PageHeader>
      <AddNote kind={kind} setKind={setKind} field={field} />
      <FromOtherApps />
      <Scroll>
        <div className="flex items-start gap-2">
          {stack(panels.map((p) => HEADER_ROWS + Math.max(p.notes.length, 1)), columns).map((items, column) => (
            <div key={column} className="flex min-w-0 flex-1 flex-col gap-2">
              {items.map((i) => {
                const { title, notes, add, hint } = panels[i]
                return (
                  <Panel
                    key={title}
                    title={title}
                    action={
                      add && (
                        <Button variant="ghost" size="icon-sm" aria-label={`Add a ${add}`} onClick={() => start(add)}>
                          <Plus className="text-confirm" />
                        </Button>
                      )
                    }
                  >
                    <NoteList notes={notes} hint={hint} />
                  </Panel>
                )
              })}
            </div>
          ))}
        </div>
      </Scroll>
    </>
  )
}

/** One line, so that hundreds of old notes don't bury what matters now. */
function FromOtherApps() {
  const { data } = useQuery<{ importedNotes: { sources: NameCount[] } }>('{ importedNotes(limit: 0) { sources { name count } } }')
  const sources = data?.importedNotes.sources ?? []
  if (sources.length === 0) return null
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-sm text-muted-foreground">
      <span>From other apps:</span>
      {sources.map((s) => (
        <a key={s.name} href={hrefTo('notes', { source: s.name })} className={cn(LINK, 'underline decoration-star/25 hover:text-foreground')}>
          <SourceLabel source={s.name} /> ({s.count.toLocaleString('en')})
        </a>
      ))}
    </p>
  )
}

const NoteList = ({ notes, hint }: { notes: NoteType[]; hint?: string }) =>
  notes.length === 0 ? (
    <Note>{hint}</Note>
  ) : (
    <ul className="-mx-2">
      {notes.map((note) => (
        <NoteRow key={note.id} note={note} />
      ))}
    </ul>
  )

type AddProps = { kind: string; setKind: (kind: string) => void; field: RefObject<HTMLInputElement | null> }

function AddNote({ kind, setKind, field }: AddProps) {
  const addNote = useBrain((s) => s.addNote)
  const [text, setText] = useState('')

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    const { title, tags } = splitTags(text)
    // Keep anything typed while it was saving.
    if (await addNote(kind, title, tags)) setText((now) => (now === text ? '' : now))
  }

  return (
    <form className={cn(CARD, 'flex max-w-3xl gap-2 p-2')} onSubmit={(e) => void add(e)}>
      <select
        aria-label="Kind of note"
        value={kind}
        onChange={(e) => setKind(e.target.value)}
        className="h-10 shrink-0 border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring"
      >
        {[...KINDS, { kind: 'note', name: 'Note' }].map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.name}
          </option>
        ))}
      </select>
      <Input
        ref={field}
        aria-label="New note"
        placeholder="What are you working on? #tags work here"
        enterKeyHint="done"
        className="h-10"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" size="lg" className="h-10 px-3" aria-label="Add note">
        <Plus className="text-confirm" /> <span className="hidden sm:block">Add</span>
      </Button>
    </form>
  )
}

function NoteRow({ note }: { note: NoteType }) {
  const updateNote = useBrain((s) => s.updateNote)
  const editing = useDrafts((s) => note.id in s)
  const row = useRef<HTMLLIElement>(null)
  const tags = tagsOf(note.props)

  const onClose = () => {
    close(note.id)
    // Closing removes the focused field, so hand the keyboard back to the row.
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[data-open]')?.focus())
  }

  return (
    <li
      ref={row}
      className={cn('flex items-start gap-2.5 px-2', editing && 'my-1 bg-star/5 py-2', note.done && !editing && 'opacity-50')}
    >
      <input
        type="checkbox"
        aria-label={`Finished: ${note.title}`}
        checked={note.done}
        onChange={(e) => void updateNote(note.id, { done: e.target.checked })}
        className={cn('mt-2.5 size-4 shrink-0 accent-foreground focus-visible:outline-2 focus-visible:outline-ring', editing && 'mt-2')}
      />
      {editing ? (
        <NoteEditor note={note} onClose={onClose} />
      ) : (
        <button data-open type="button" aria-expanded={false} className={cn(ROW, 'min-w-0 flex-1 px-1.5 py-2 text-left text-sm')} onClick={() => edit(note.id, {})}>
          <span className={cn('block break-words', note.done && 'line-through')}>{note.title}</span>
          {note.body && <span className="line-clamp-2 break-words whitespace-pre-line text-muted-foreground">{note.body}</span>}
          {(tags.length > 0 || !(isMainKind(note.kind) || note.kind === 'note')) && (
            <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs break-all text-muted-foreground">
              {!isMainKind(note.kind) && note.kind !== 'note' && <span>{note.kind}</span>}
              {tags.map((tag) => (
                <span key={tag}>#{tag}</span>
              ))}
            </span>
          )}
        </button>
      )}
    </li>
  )
}

/** Saves when you leave a field, so closing or switching away never loses text. */
function NoteEditor({ note, onClose }: { note: NoteType; onClose: () => void }) {
  const { id } = note
  const deleteNote = useBrain((s) => s.deleteNote)
  const draft = useDrafts((s) => s[id])
  const [sure, setSure] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const field = box.current!.querySelector<HTMLInputElement | HTMLTextAreaElement>(draft?.field === 'body' ? 'textarea' : 'input')!
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])

  const saveAndClose = async () => {
    if (await save(id)) onClose()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') void saveAndClose()
  }

  return (
    <div ref={box} role="group" aria-label={`Edit ${note.title}`} className="flex min-w-0 flex-1 flex-col gap-2" onKeyDown={onKeyDown}>
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          void saveAndClose()
        }}
      >
        <Input aria-label="Title" value={draft?.title ?? note.title} onFocus={() => edit(id, { field: 'title' })} onChange={(e) => edit(id, { title: e.target.value })} onBlur={() => void save(id)} />
        <Button type="submit" variant="ghost" size="icon" aria-label="Save and close">
          <X />
        </Button>
      </form>
      <textarea
        aria-label="Details"
        placeholder="Details"
        rows={3}
        value={draft?.body ?? note.body}
        onFocus={() => edit(id, { field: 'body' })}
        onChange={(e) => edit(id, { body: e.target.value })}
        onBlur={() => void save(id)}
        className="field-sizing-content max-h-60 min-h-16 w-full border border-input bg-input/30 px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
      />
      <PropsEditor on="NOTE" id={note.id} props={note.props} name={note.title} />
      <Button
        variant={sure ? 'destructive' : 'ghost'}
        size="sm"
        className="self-start"
        onBlur={() => setSure(false)}
        onClick={async () => {
          if (!sure) return setSure(true)
          if (await deleteNote(id)) close(id)
        }}
      >
        {sure ? 'Delete for good?' : 'Delete'}
      </Button>
    </div>
  )
}
