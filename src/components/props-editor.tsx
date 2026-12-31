import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Props, Taggable } from '@/lib/api'
import { parseEntry, showValue, tagsOf } from '@/lib/tags'
import { useBrain } from '@/store'

/** Shows and edits the tags and properties of a person, an insight or a note. */
export function PropsEditor({ on, id, props, name }: { on: Taggable; id: string; props: Props; name: string }) {
  const editProps = useBrain((s) => s.editProps)
  const [entry, setEntry] = useState('')
  const [invalid, setInvalid] = useState(false)
  const tags = tagsOf(props)
  const rows = Object.entries(props).filter(([key]) => key !== 'tags')

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!entry.trim()) return
    const parsed = parseEntry(entry)
    setInvalid(!parsed)
    if (!parsed) return useBrain.setState({ error: 'Type a tag with a # in front, such as #investor. A detail works too, such as birthday: 3 May.' })
    const saved = await editProps(on, id, (now) =>
      'tags' in parsed ? { tags: [...tagsOf(now), ...parsed.tags] } : { [parsed.key]: parsed.value },
    )
    // Keep anything typed while it was saving.
    if (saved) setEntry((now) => (now === entry ? '' : now))
  }

  return (
    <div className="flex flex-col gap-2 text-sm">
      {tags.length > 0 && (
        <ul aria-label={`Tags of ${name}`} className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag} className="flex max-w-full items-center bg-star/10 pl-2.5 text-xs">
              <span className="truncate">#{tag}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                className=""
                aria-label={`Remove tag ${tag}`}
                onClick={() => void editProps(on, id, (now) => ({ tags: tagsOf(now).filter((t) => t !== tag) }))}
              >
                <X className="text-remove" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <ul aria-label={`Properties of ${name}`} className="flex flex-col">
          {rows.map(([key, value]) => (
            <li key={key} className="flex items-start gap-3">
              <span className="w-24 shrink-0 py-0.5 break-words text-muted-foreground">{key}</span>
              <span className="min-w-0 flex-1 py-0.5 break-words">{showValue(value)}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove property ${key}`}
                onClick={() => void editProps(on, id, () => ({ [key]: null }))}
              >
                <X className="text-remove" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)}>
        <Input
          aria-label={`Add a tag or property to ${name}`}
          aria-invalid={invalid}
          placeholder="Add a tag, such as #investor"
          enterKeyHint="done"
          autoCapitalize="none"
          value={entry}
          onChange={(e) => {
            setEntry(e.target.value)
            setInvalid(false)
          }}
        />
      </form>
    </div>
  )
}
