import { useState, type FormEvent, type ReactNode } from 'react'
import { KeyRound, Trash2 } from 'lucide-react'
import { Note } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { SettingKey } from '@/lib/settings'
import { useBrain } from '@/store'

export const useSave = () => {
  const change = useBrain((s) => s.change)
  return (changes: Record<string, string | null>) => change('mutation ($changes: Props!) { saveSettings(changes: $changes) }', { changes })
}

/** A key goes in and never comes out: only its last characters are shown. */
export function KeyField({ setting, label, hint }: { setting: SettingKey; label: string; hint?: ReactNode }) {
  const save = useSave()
  const [value, setValue] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (value.trim() && (await save({ [setting.name]: value.trim() }))) setValue('')
  }
  const { from, ending, name } = setting
  return (
    <form className="flex w-full max-w-xl flex-col gap-1.5" onSubmit={(e) => void submit(e)}>
      <label htmlFor={name} className="text-sm font-medium">{label}</label>
      <div className="flex gap-2">
        <Input id={name} type="password" autoComplete="off" spellCheck={false} placeholder={from ? `Saved${ending ? `, ends in ${ending}` : ''}. Paste a new one to replace it` : 'Paste it here'} value={value} onChange={(e) => setValue(e.target.value)} />
        {(value.trim() || from !== 'FILE') && <Button type="submit" disabled={!value.trim()}><KeyRound /> Save</Button>}
        {from === 'FILE' && !value.trim() && <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${label}`} title="Remove" onClick={() => void save({ [name]: null })}><Trash2 className="text-remove" /></Button>}
      </div>
      {(hint || from === 'ENV') && <Note>{from === 'ENV' && 'It comes from .env or your shell. One saved here is used instead. '}{hint}</Note>}
    </form>
  )
}
