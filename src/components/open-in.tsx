import { ArrowUpRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { SourceIcon } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import type { OpenIn } from '@/lib/api'
import { cn } from '@/lib/utils'

/** A website gets a tab of its own. Another app opens by itself, and would leave an empty tab behind. */
const target = (url: string) => (url.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})

/** Goes to where you talk to them, such as their LinkedIn profile or your WhatsApp chat. */
export const OpenInButton = ({ to }: { to: OpenIn }) => (
  <Button asChild variant="outline" size="sm" className="w-fit">
    <a href={to.url} {...target(to.url)}>
      <SourceIcon source={to.app} /> {to.label} <ArrowUpRight className="text-muted-foreground" />
    </a>
  </Button>
)

/** The same as a small link. Without an address only what is inside is shown. */
export function OpenInLink({ to, name, className, children }: { to: OpenIn | null | undefined; name?: string; className?: string; children?: ReactNode }) {
  if (!to) return children
  const label = name ? `${to.label}: ${name}` : to.label
  return (
    <a href={to.url} {...target(to.url)} aria-label={label} title={label}
      className={cn('group/open relative z-10 inline-flex max-w-full items-center gap-0.5 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring', className)}>
      {children && <span className="truncate">{children}</span>}
      <ArrowUpRight aria-hidden className="size-3.5 shrink-0 opacity-60 group-hover/open:opacity-100" />
    </a>
  )
}
