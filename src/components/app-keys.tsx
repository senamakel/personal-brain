import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { SELECT } from '@/components/filters'
import { KeyField, useSave } from '@/components/key-field'
import { LINK, Note } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { SettingKey } from '@/lib/settings'
import { cn } from '@/lib/utils'

const APPS = [{ prefix: 'NOTION_TOKEN', name: 'Notion', guide: 'notion', looks: 'ntn_' }, { prefix: 'SLACK_TOKEN', name: 'Slack', guide: 'slack', looks: 'xoxp-' }]
/** "SLACK_TOKEN_MY_TEAM" is "Slack, my team" */
const tokenLabel = (key: string) => {
  const app = APPS.find((a) => key.startsWith(a.prefix))!
  const workspace = key.slice(app.prefix.length + 1).replaceAll('_', ' ').toLowerCase()
  return workspace ? `${app.name}, ${workspace}` : app.name
}

/** Notion and Slack only let Superbrain read with a key that the user makes there. */
export function AppKeys({ keys }: { keys: SettingKey[] }) {
  const save = useSave()
  const [prefix, setPrefix] = useState(APPS[0].prefix)
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const app = APPS.find((a) => a.prefix === prefix)!
  const word = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')
  const key = word ? `${prefix}_${word}` : prefix
  const taken = keys.some((k) => k.name === key)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (token.trim() && !taken && (await save({ [key]: token.trim() }))) (setName(''), setToken(''))
  }
  return (
    <div className="flex flex-col gap-3">
      <Note>Notion and Slack only open up with a key that you make there. They call it a token. It stays on this computer and is only sent to the app it is for.</Note>
      {keys.map((k) => <KeyField key={k.name} setting={k} label={tokenLabel(k.name)} />)}
      <form className="flex flex-col gap-1.5" onSubmit={(e) => void add(e)}>
        <p className="text-sm font-medium">Add a key</p>
        <div className="flex flex-wrap gap-2">
          <select aria-label="App" className={cn(SELECT, 'h-9')} value={prefix} onChange={(e) => setPrefix(e.target.value)}>
            {APPS.map((a) => <option key={a.prefix} value={a.prefix}>{a.name}</option>)}
          </select>
          <Input aria-label="A name for the workspace" placeholder="Name, such as work" maxLength={30} className="w-40" value={name} onChange={(e) => setName(e.target.value)} />
          <Input aria-label="Key" type="password" autoComplete="off" spellCheck={false} placeholder={app.looks} className="min-w-40 flex-1" value={token} onChange={(e) => setToken(e.target.value)} />
          <Button type="submit" disabled={!token.trim() || taken}><Plus /> Add</Button>
        </div>
        <Note>{taken && 'There is one with this name already. Give this one another name. '}<a className={cn(LINK, 'underline')} href={`https://github.com/tinyhumansai/superbrain/blob/main/docs/${app.guide}.md`} target="_blank" rel="noopener noreferrer">How to get a key for {app.name}<span className="sr-only"> (opens in a new tab)</span></a></Note>
      </form>
    </div>
  )
}

