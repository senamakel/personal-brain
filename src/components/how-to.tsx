import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { More } from '@/components/more'
import { Note } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { useBrain } from '@/store'

/** How to get something done that this page can't do: by asking the coding agent that set Superbrain up, or with a command. */
export function HowTo({ say, command, hint }: { say: string; command?: string | null; hint?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(say)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      useBrain.setState({ error: "Couldn't copy. Select the text and copy it by hand." })
    }
  }
  return (
    <div className="flex w-full min-w-0 flex-col gap-2 text-sm">
      <Note>Paste this into Claude Code, or the coding agent that set up Superbrain:</Note>
      <div className="flex w-full max-w-xl items-start gap-3 rounded-lg bg-star/10 p-3">
        <p className="min-w-0 flex-1 text-pretty break-words">{say}</p>
        <Button size="sm" onClick={() => void copy()}>{copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}</Button>
      </div>
      {hint && <Note>{hint}</Note>}
      {command && (
        <More title="Or do it yourself, in a terminal">
          <Note>Open a terminal in the folder of Superbrain, paste this and press Enter:</Note>
          <CopyCommand command={command} />
        </More>
      )}
    </div>
  )
}
