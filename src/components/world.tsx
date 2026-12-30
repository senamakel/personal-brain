import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { PropsEditor } from '@/components/props-editor'
import { ROW, SectionTitle } from '@/components/section'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Note } from '@/lib/api'
import { splitTags, tagsOf } from '@/lib/tags'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const KINDS = [
  { kind: 'job', name: 'Job', group: 'Job' },
  { kind: 'goal', name: 'Goal', group: 'Goals' },
  { kind: 'task', name: 'Task', group: 'Tasks' },
]
const isMainKind = (kind: string) => KINDS.some((k) => k.kind === kind)

/** What you are working on now. */
export function World() {
  const notes = useBrain((s) => s.notes)
  const open = notes.filter((n) => !n.done)
  const groups = [
    ...KINDS.map(({ kind, group }) => ({ title: group, notes: open.filter((n) => n.kind === kind) })),
    { title: 'Other notes', notes: open.filter((n) => !isMainKind(n.kind)) },
    { title: 'Finished', notes: notes.filter((n) => n.done) },
  ]
  return (
    <>
      <AddNote />
      <p className="mt-1 mb-2 text-xs text-muted-foreground">
        The agents read these notes to judge what matters to you. A note tagged #private is never sent to a model.
      </p>
      {groups
        .filter((g) => g.notes.length > 0)
        .map((g) => (
          <section key={g.title} className="mb-2">
            <SectionTitle>{g.title}</SectionTitle>
            <ul className="-mx-2">
              {g.notes.map((note) => (
                <NoteRow key={note.id} note={note} />
              ))}
            </ul>
          </section>
        ))}
    </>
  )
}

function AddNote() {
  const addNote = useBrain((s) => s.addNote)
  const [kind, setKind] = useState('task')
  const [text, setText] = useState('')

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    const { title, tags } = splitTags(text)
    // Keep anything typed while it was saving.
    if (await addNote(kind, title, tags)) setText((now) => (now === text ? '' : now))
  }

  return (
    <form className="flex gap-1.5 pt-0.5" onSubmit={(e) => void add(e)}>
      <select
        aria-label="Kind of note"
        value={kind}
        onChange={(e) => setKind(e.target.value)}
        className="h-9 shrink-0 rounded-lg border border-input bg-[#0f1a25] px-1.5 text-base focus-visible:outline-2 focus-visible:outline-ring md:text-sm"
      >
        {[...KINDS, { kind: 'note', name: 'Note' }].map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.name}
          </option>
        ))}
      </select>
      <Input
        id="new-note"
        aria-label="New note"
        placeholder="What's next? #tags work"
        enterKeyHint="done"
        className="h-9"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" variant="secondary" size="icon-lg" aria-label="Add note">
        <Plus />
      </Button>
    </form>
  )
}

function NoteRow({ note }: { note: Note }) {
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
      className={cn('flex items-start gap-2.5 rounded-xl px-2', editing && 'my-1 bg-white/5 py-2', note.done && !editing && 'opacity-50')}
    >
      <input
        type="checkbox"
        aria-label={`Finished: ${note.title}`}
        checked={note.done}
        onChange={(e) => void updateNote(note.id, { done: e.target.checked })}
        className={cn('mt-2.5 size-4 shrink-0 accent-[#3ee6b5] focus-visible:outline-2 focus-visible:outline-ring', editing && 'mt-2')}
      />
      {editing ? (
        <NoteEditor note={note} onClose={close} />
      ) : (
        <button data-open type="button" aria-expanded={false} className={cn(ROW, 'min-w-0 flex-1 px-1.5 py-2')} onClick={() => setEditing(true)}>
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
function NoteEditor({ note, onClose }: { note: Note; onClose: () => void }) {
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
          <X />
        </Button>
      </form>
      <textarea
        aria-label="Details"
        placeholder="Details"
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onBlur={() => void save()}
        className="field-sizing-content max-h-60 min-h-16 w-full rounded-lg border border-input bg-input/30 px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
      />
      <PropsEditor on="NOTE" id={note.id} props={note.props} name={note.title} />
      <Button
        variant={sure ? 'destructive' : 'ghost'}
        size="sm"
        className="self-start"
        onBlur={() => setSure(false)}
        onClick={async () => {
          if (!sure) return setSure(true)
          if (await deleteNote(note.id)) document.getElementById('new-note')?.focus()
        }}
      >
        {sure ? 'Delete for good?' : 'Delete'}
      </Button>
    </div>
  )
}
