import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useChatPanel } from '@/chat/state'
import { Boundary, Broken } from '@/components/boundary'
import { Button } from '@/components/ui/button'
import { useRoute } from '@/lib/router'
import { cn } from '@/lib/utils'

/** Where the keyboard goes when the last drawer closes. Shared, because one drawer can open from another. */
let opener: HTMLElement | null = null
const FIELD = 'input:not([type=checkbox], [type=radio]), textarea, select, [contenteditable=true]'

/** One person or group, over whatever page they were opened from. The page behind stays usable. */
export function Drawer({ id, onClose, children }: { id: string | null; onClose: () => void; children: (id: string) => ReactNode }) {
  const { path } = useRoute()
  const beside = useChatPanel((s) => s.open) && path !== 'chat'
  return (
    <Dialog.Root modal={false} open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          data-drawer
          onOpenAutoFocus={() => {
            const from = document.activeElement
            if (from instanceof HTMLElement && from !== document.body && !from.closest('[data-drawer]')) opener = from
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // Another one took its place, and has the focus already.
            if (document.querySelector('[data-drawer]')) return
            if (opener?.isConnected) opener.focus({ preventScroll: true })
            opener = null
          }}
          // In a field Escape is about the field. In one of the drawer, the next Escape closes it.
          onEscapeKeyDown={(e) => {
            const field = e.target instanceof Element && e.target.closest(FIELD)
            if (!field) return
            e.preventDefault()
            field.closest<HTMLElement>('[data-drawer]')?.focus({ preventScroll: true })
          }}
          // Clicking someone else on the page switches to them instead of closing.
          onInteractOutside={(e) => e.preventDefault()}
          className={cn(
            'fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-white/10 bg-popover shadow-2xl shadow-black/60 outline-none motion-safe:animate-in motion-safe:duration-200 motion-safe:slide-in-from-right-8 motion-safe:fade-in md:w-[460px]',
            // Next to the chat, so that you can go through the people of an answer.
            beside && 'lg:right-[400px]',
          )}
        >
          {id !== null && (
            <Boundary
              key={id}
              fallback={(again, error) => (
                <>
                  <DrawerHeader icon={null} title="Not shown" />
                  <div className="p-4 md:p-5"><Broken what="This" again={again} error={error} /></div>
                </>
              )}
            >
              {children(id)}
            </Boundary>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export const Title = ({ children }: { children: string }) => <h3 className="mb-2 text-xs font-medium text-muted-foreground">{children}</h3>

export function DrawerHeader({ icon, title, action, children }: { icon: ReactNode; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex items-start gap-3 border-b border-white/[0.07] p-4 md:p-5">
      {icon}
      <div className="min-w-0 flex-1">
        <Dialog.Title className="text-xl leading-tight font-semibold tracking-tight break-words">{title}</Dialog.Title>
        {children && <p className="mt-0.5 text-sm break-words text-muted-foreground">{children}</p>}
      </div>
      {action}
      <Dialog.Close asChild>
        <Button variant="ghost" size="icon" aria-label="Close">
          <X />
        </Button>
      </Dialog.Close>
    </header>
  )
}
