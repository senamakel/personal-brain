import { Check, ChevronDown, Layers } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { SourceIcon } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { sourceName } from '@/lib/format'
import { hrefTo } from '@/lib/router'
import { useBrain } from '@/store'

const ITEM = 'flex cursor-default items-center gap-3 px-2.5 py-2 text-sm outline-none data-highlighted:bg-star/10'

export function ScopeSwitcher() {
  const scopes = useBrain((s) => s.scopes)
  const scope = useBrain((s) => s.scope)
  const setScope = useBrain((s) => s.setScope)
  const name = scope ? sourceName(scope) : 'All apps'
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" className="h-10 max-w-44 px-3" aria-label={`Show only one app. Now: ${name}`}>
          {scope ? <SourceIcon source={scope} alone className="size-4" /> : <Layers className="text-agent" />}
          <span className="hidden truncate sm:block">{name}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 max-h-[70dvh] w-64 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-2xl shadow-black/60">
          <DropdownMenu.RadioGroup value={scope ?? ''} onValueChange={(value) => setScope(value || null)}>
            {[{ name: '', people: scopes.reduce((sum, s) => sum + s.people, 0) }, ...scopes].map((s) => (
              <DropdownMenu.RadioItem key={s.name} value={s.name} className={ITEM}>
                <span className="grid size-4 place-items-center">
                  <DropdownMenu.ItemIndicator>
                    <Check className="size-4 text-confirm" />
                  </DropdownMenu.ItemIndicator>
                </span>
                {s.name ? <SourceIcon source={s.name} className="size-4" /> : <Layers aria-hidden className="size-4 text-agent" />}
                <span className="min-w-0 flex-1 truncate">{s.name ? sourceName(s.name) : 'All apps'}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {s.people.toLocaleString('en')}
                  <span className="sr-only"> people</span>
                </span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1.5 h-px bg-star/10" />
          <DropdownMenu.Item asChild>
            <a href={hrefTo('world')} className={ITEM}>
              <span className="size-4" />
              My world
              <span className="ml-auto text-xs text-muted-foreground">your notes</span>
            </a>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
