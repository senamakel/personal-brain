import { useEffect, useState, type ReactNode } from 'react'
import { Database, Gauge, Lightbulb, Menu, MessageCircle, Orbit, PanelLeftClose, PanelLeftOpen, Radio, Target, Users, UsersRound, Workflow, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { ChatButton, ChatPanel } from '@/chat/panel'
import { useChatCovers } from '@/chat/state'
import { GlobalSearch } from '@/components/global-search'
import { LangfuseStatus } from '@/components/langfuse-status'
import { ScopeSwitcher } from '@/components/scope-switcher'
import { Button } from '@/components/ui/button'
import { hrefTo } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

export const PAGES = [
  { path: '', name: 'Overview', icon: Orbit },
  { path: 'chat', name: 'Chat', icon: MessageCircle },
  { path: 'insights', name: 'Insights', icon: Lightbulb },
  { path: 'people', name: 'People', icon: Users },
  { path: 'groups', name: 'Groups', icon: UsersRound },
  { path: 'signals', name: 'Signals', icon: Radio },
  { path: 'world', name: 'My world', icon: Target },
  { path: 'sources', name: 'Sources', icon: Database },
  { path: 'pipelines', name: 'Pipelines', icon: Workflow },
  { path: 'usage', name: 'Usage', icon: Gauge },
]

function Nav({ current, compact }: { current: string; compact?: boolean }) {
  return (
    <nav aria-label="Pages" className="flex flex-col gap-1">
      {PAGES.map(({ path, name, icon: Icon }) => (
        <a
          key={path}
          href={hrefTo(path)}
          aria-current={path === current ? 'page' : undefined}
          title={compact ? name : undefined}
          className={cn(
            'flex h-9 items-center gap-3 px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
            path === current && 'bg-white/[0.08] text-foreground',
          )}
        >
          <Icon className={cn('size-[18px] shrink-0', path === current && 'text-foreground')} />
          <span className={cn(compact && 'sr-only')}>{name}</span>
        </a>
      ))}
    </nav>
  )
}

const Brand = () => (
  <span className="flex items-center gap-2.5 text-sm font-semibold whitespace-nowrap">
    <span aria-hidden className="size-2 bg-foreground" />
    Personal Brain
  </span>
)

function PhoneMenu({ current }: { current: string }) {
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [current])
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="ghost" size="icon-lg" className="md:hidden" aria-label="Menu">
          <Menu />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content
          aria-describedby={undefined}
          // Also when it is the current page's link, which changes nothing else.
          onClick={(e) => (e.target as Element).closest('a') && setOpen(false)}
          className="fixed inset-y-0 left-0 z-50 flex w-64 flex-col gap-5 border-r border-white/10 bg-popover p-3 motion-safe:animate-in motion-safe:slide-in-from-left"
        >
          <div className="flex h-10 items-center justify-between pl-3">
            <Dialog.Title asChild>
              <div>
                <Brand />
              </div>
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close menu">
                <X />
              </Button>
            </Dialog.Close>
          </div>
          <Nav current={current} />
          <div className="mt-auto">
            <LangfuseStatus />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Shell({ current, children }: { current: string; children: ReactNode }) {
  const wide = useBrain((s) => s.sidebarOpen)
  const error = useBrain((s) => s.error)
  // On its own page the chat needs no panel.
  const fullPage = current === 'chat'
  const covered = useChatCovers() && !fullPage
  return (
    <div className="flex h-dvh">
      <aside className={cn('hidden shrink-0 flex-col gap-5 border-r border-white/[0.07] bg-background p-3 transition-[width] md:flex', wide ? 'w-52' : 'w-[59px]')}>
        <div className="flex h-10 items-center overflow-hidden pl-3.5">
          {wide ? <Brand /> : <span aria-hidden className="size-2 bg-foreground" />}
        </div>
        <Nav current={current} compact={!wide} />
        <div className="mt-auto">
          <LangfuseStatus compact={!wide} />
        </div>
        <Button
          variant="ghost"
          size="icon-lg"
          className="text-muted-foreground"
          aria-label={wide ? 'Collapse sidebar' : 'Expand sidebar'}
          onClick={() => useBrain.setState({ sidebarOpen: !wide })}
        >
          {wide ? <PanelLeftClose /> : <PanelLeftOpen />}
        </Button>
      </aside>
      <div inert={covered} className="flex min-w-0 flex-1 flex-col">
        <div className="relative z-30 flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.07] bg-background px-3 md:justify-between md:px-3">
          <PhoneMenu current={current} />
          <GlobalSearch />
          <div className="flex items-center gap-2">
            {!fullPage && <ChatButton />}
            <ScopeSwitcher />
          </div>
        </div>
        {/* A page starts at its top, so each gets its own scroll container. */}
        <main key={current} className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
          {fullPage ? children : <div className="mx-auto flex max-w-[1500px] flex-col gap-2 p-2 pb-10 md:p-3">{children}</div>}
        </main>
      </div>
      {!fullPage && <ChatPanel />}
      {/* Above everything, because the drawer covers most of a phone. */}
      {error && (
        <div role="alert" className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-lg items-center gap-3 border border-destructive/40 bg-[#2a1418] py-2 pr-2 pl-4 text-sm shadow-2xl shadow-black/60">
          <p className="min-w-0 flex-1 break-words">{error}</p>
          <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => useBrain.setState({ error: null })}>
            <X />
          </Button>
        </div>
      )}
    </div>
  )
}
