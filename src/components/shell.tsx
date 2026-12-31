import { useEffect, useState, type ReactNode } from 'react'
import { CircleHelp, Menu, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { ChatButton, ChatPanel } from '@/chat/panel'
import { useChatCovers } from '@/chat/state'
import { StarOnGitHub } from '@/components/star-on-github'
import { UpdateNotice } from '@/components/update-notice'
import { Brand } from '@/components/brand'
import { GlobalSearch } from '@/components/global-search'
import { ScopeSwitcher } from '@/components/scope-switcher'
import { Button } from '@/components/ui/button'
import { HELP } from '@/lib/help'
import { placeOf, PLACES, type Place } from '@/lib/places'
import { hrefTo } from '@/lib/router'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

function PlaceLink({ place, current, className }: { place: Place; current: string; className?: string }) {
  const here = placeOf(current).place === place
  const Icon = place.icon
  return (
    <a
      href={hrefTo(place.tabs[0].path)}
      // On one of its other tabs the place is current, but the page is not the one the link goes to.
      aria-current={here ? (current === place.tabs[0].path ? 'page' : true) : undefined}
      className={cn(
        'flex items-center gap-3 rounded-md font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
        here && 'text-foreground',
        className,
      )}
    >
      <Icon aria-hidden className={cn('size-5 shrink-0', here && 'text-star')} />
      {place.name}
    </a>
  )
}

function Nav({ current }: { current: string }) {
  const list = (below: boolean) => (
    <ul className="flex flex-col gap-1">
      {PLACES.filter((p) => Boolean(p.below) === below).map((p) => (
        <li key={p.name}>
          <PlaceLink place={p} current={current} className={cn('h-10 px-3 hover:bg-star/10', placeOf(current).place === p && 'bg-star/15')} />
        </li>
      ))}
    </ul>
  )
  return (
    <nav aria-label="Pages" className="flex min-h-0 flex-1 flex-col justify-between gap-6 overflow-y-auto">
      {list(false)}
      {list(true)}
    </nav>
  )
}

/** The pages of one place */
function Tabs({ current }: { current: string }) {
  const { place } = placeOf(current)
  if (place.tabs.length < 2) return null
  return (
    <nav aria-label={place.name} className="-mx-1 mb-2 flex shrink-0 gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
      {place.tabs.map((t) => (
        <a
          key={t.path}
          href={hrefTo(t.path)}
          aria-current={t.path === current ? 'page' : undefined}
          className={cn(
            'flex h-10 shrink-0 items-center border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            t.path === current && 'border-star text-foreground',
          )}
        >
          {t.name}
        </a>
      ))}
    </nav>
  )
}

/** Within reach of a thumb. The rest is in the menu. */
const PhoneTabs = ({ current }: { current: string }) => (
  <nav aria-label="Main pages" className="grid shrink-0 grid-cols-5 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
    {PLACES.filter((p) => !p.below && !p.menuOnly).map((p) => <PlaceLink key={p.name} place={p} current={current} className="h-14 flex-col justify-center gap-1 rounded-none text-[11px]" />)}
  </nav>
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
          className="fixed inset-y-0 left-0 z-50 flex w-64 flex-col gap-5 border-r border-border bg-popover p-3 motion-safe:animate-in motion-safe:slide-in-from-left"
        >
          <div className="relative">
            <Dialog.Title asChild>
              <div>
                <Brand />
              </div>
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close menu" className="absolute top-0 right-0">
                <X />
              </Button>
            </Dialog.Close>
          </div>
          <Nav current={current} />
          <div className="flex flex-col gap-2">
            <UpdateNotice />
            <StarOnGitHub />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Shell({ current, children }: { current: string; children: ReactNode }) {
  const error = useBrain((s) => s.error)
  // On its own page the chat needs no panel.
  const fullPage = current === 'chat'
  const covered = useChatCovers() && !fullPage
  return (
    <div className="flex h-dvh">
      <aside className="hidden w-56 shrink-0 flex-col gap-5 bg-background p-3 md:flex">
        <Brand />
        <Nav current={current} />
        <div className="flex flex-col gap-2">
          <UpdateNotice />
          <StarOnGitHub />
        </div>
      </aside>
      <div inert={covered} className="flex min-w-0 flex-1 flex-col">
        <div className="relative z-30 flex h-16 shrink-0 items-center gap-2 bg-background px-3 md:justify-between md:px-6">
          <PhoneMenu current={current} />
          <GlobalSearch />
          <div className="flex items-center gap-2">
            {!fullPage && <span className="max-md:hidden"><ChatButton /></span>}
            {current !== 'docs' && (
              <Button asChild variant="ghost" size="icon-lg" className="max-md:hidden">
                <a href={hrefTo('docs', HELP[current])} aria-label="Help with this page" title="Help with this page"><CircleHelp /></a>
              </Button>
            )}
            <ScopeSwitcher />
          </div>
        </div>
        {/* A page starts at its top, so each gets its own scroll container. With `fit:` its panes scroll, and this only when they don't fit, see FIT and Scroll in panel.tsx. */}
        <main key={current} className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
          {fullPage ? children : <div className="mx-auto flex max-w-[1400px] flex-col gap-3 px-4 pt-2 pb-10 md:px-6 fit:h-full fit:pb-4"><Tabs current={current} />{children}</div>}
        </main>
        <PhoneTabs current={current} />
      </div>
      {!fullPage && <ChatPanel />}
      {/* Above everything, because the drawer covers most of a phone. */}
      {error && (
        <div role="alert" className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-lg items-center gap-3 border border-destructive/40 rounded-lg bg-popover py-2 pr-2 pl-4 text-sm shadow-2xl shadow-black/60">
          <p className="min-w-0 flex-1 break-words">{error}</p>
          <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => useBrain.setState({ error: null })}>
            <X />
          </Button>
        </div>
      )}
    </div>
  )
}
