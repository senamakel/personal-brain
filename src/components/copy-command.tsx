import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useBrain } from '@/store'

/** `label` names it for a screen reader where the text itself is long, or secret. Line breaks stay. */
export function CopyCommand({ command, label = command }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      useBrain.setState({ error: "Couldn't copy. Select the command and copy it by hand." })
    }
  }
  return (
    <span className="flex w-fit max-w-full items-center gap-1 rounded-md bg-star/10 py-1 pr-1 pl-3">
      <code className="min-w-0 font-mono text-xs break-words whitespace-pre-wrap">{command}</code>
      <Button variant="ghost" size="icon-xs" aria-label={copied ? 'Copied' : `Copy ${label}`} onClick={() => void copy()}>
        {copied ? <Check className="text-confirm" /> : <Copy className="text-edit" />}
      </Button>
    </span>
  )
}
