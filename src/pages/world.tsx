import { useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { Plus, X } from 'lucide-react'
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

/** About how many notes fit in the height of a panel's title and edges */
const HEADER_ROWS = 2

/** What you are working on now. */
export function World() {
  const notes = useBrain((s) => s.notes)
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
      <PageHeader title="My world">
        The agents read these notes to judge what matters to you. A note tagged #private is never sent to a model.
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
        <a key={s.name} href={hrefTo('notes', { source: s.name })} className={cn(LINK, 'underline decoration-white/25 hover:text-foreground')}>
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
  const [editing, setEditing] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  const tags = tagsOf(note.props)

  const close = () => {
    setEditing(false)
    // Closing removes the focused field, so hand the keyboard back to the row.
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[data-open]')?.focus())
  }

  return (
    <li
      ref={row}
      className={cn('flex items-start gap-2.5 px-2', editing && 'my-1 bg-white/5 py-2', note.done && !editing && 'opacity-50')}
    >
      <input
        type="checkbox"
        aria-label={`Finished: ${note.title}`}
        checked={note.done}
        onChange={(e) => void updateNote(note.id, { done: e.target.checked })}
        className={cn('mt-2.5 size-4 shrink-0 accent-foreground focus-visible:outline-2 focus-visible:outline-ring', editing && 'mt-2')}
      />
      {editing ? (
        <NoteEditor note={note} onClose={close} />
      ) : (
        <button data-open type="button" aria-expanded={false} className={cn(ROW, 'min-w-0 flex-1 px-1.5 py-2 text-left text-sm')} onClick={() => setEditing(true)}>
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
  const updateNote = useBrain((s) => s.updateNote)
  const deleteNote = useBrain((s) => s.deleteNote)
  const [title, setTitle] = useState(note.title)
  const [body, setBody] = useState(note.body)
  const [sure, setSure] = useState(false)

  const save = async () => {
    const split = title === note.title || !title.trim() ? { title: note.title, tags: [] } : splitTags(title)
    setTitle(split.title)
    if (split.title === note.title && body === note.body && !split.tags.length) return true
    const saved = await updateNote(note.id, { title: split.title, body }, split.tags)
    if (!saved) setTitle(title)
    return saved
  }
  const saveAndClose = async () => {
    if (await save()) onClose()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') void saveAndClose()
  }

  return (
    <div role="group" aria-label={`Edit ${note.title}`} className="flex min-w-0 flex-1 flex-col gap-2" onKeyDown={onKeyDown}>
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          void saveAndClose()
        }}
      >
        <Input autoFocus aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => void save()} />
        <Button type="submit" variant="ghost" size="icon" aria-label="Save and close">
          <X className="text-remove" />
        </Button>
      </form>
      <textarea
        aria-label="Details"
        placeholder="Details"
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onBlur={() => void save()}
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
          await deleteNote(note.id)
        }}
      >
        {sure ? 'Delete for good?' : 'Delete'}
      </Button>
    </div>
  )
}
