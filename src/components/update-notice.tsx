import { useState } from 'react'
import { ArrowUpCircle, ExternalLink, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { CopyCommand } from '@/components/copy-command'
import { Button } from '@/components/ui/button'
import { useQuery } from '@/lib/query'

const UPDATE = '{ version update { version url } mcp { docker } }'
const EVERY_MS = 3 * 3_600_000
const SEEN = 'update-dismissed'

/** In the sidebar when there is a newer release. Dismissed, it stays away until the next one. */
export function UpdateNotice() {
  // Alone, because the answer can take as long as GitHub does.
  const { data } = useQuery<{ version: string; update: { version: string; url: string } | null; mcp: { docker: boolean } }>(UPDATE, {}, EVERY_MS, true)
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(SEEN))
  if (!data?.update || data.update.version === dismissed) return null
  const { version, url } = data.update
  const dismiss = () => {
    localStorage.setItem(SEEN, version)
    setDismissed(version)
  }
  return (
    <Dialog.Root>
      <div className="flex items-stretch overflow-hidden rounded-md border border-confirm/40 bg-confirm/[0.07]">
        <Dialog.Trigger className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-sm font-medium hover:bg-star/[0.05] focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowUpCircle aria-hidden className="size-[18px] shrink-0 text-confirm" />
          <span className="whitespace-nowrap">{version} is out</span>
        </Dialog.Trigger>
        <Button variant="ghost" size="icon-xs" aria-label={`Hide the update to ${version}`} className="h-auto self-stretch" onClick={dismiss}>
          <X />
        </Button>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/60" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-[70] flex max-h-[90dvh] w-[min(30rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-sm">
          <Dialog.Title className="pr-8 text-base font-medium">Superbrain {version} is out</Dialog.Title>
          <Dialog.Description className="text-muted-foreground">You have {data.version}. Run this in the folder of Superbrain. Your data stays where it is.</Dialog.Description>
          <CopyCommand label="the commands to update" command={`git pull\npnpm install\n${data.mcp.docker ? 'pnpm stack' : 'pnpm dev'}`} />
          {!data.mcp.docker && <p className="text-muted-foreground">Stop the one that is running first, with Ctrl+C.</p>}
          <a href={url} target="_blank" rel="noopener noreferrer" className="flex w-fit items-center gap-1.5 underline underline-offset-4">
            What is new<ExternalLink aria-hidden className="size-3.5 text-edit" /><span className="sr-only"> (opens in a new tab)</span>
          </a>
          <Dialog.Close asChild>
            <Button variant="ghost" size="icon" aria-label="Close" className="absolute top-2 right-2"><X /></Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
