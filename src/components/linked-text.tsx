import type { ReactNode } from 'react'
import { splitLinks } from '@/lib/links'

/** Opens in a new tab, and doesn't tell the other website where you came from. */
export const WebLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="relative z-10 break-all underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-ring">
    {children}
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
)

/** Text from a message or a note, with its web addresses as links. They are shown in full, so you see where they go. */
export const LinkedText = ({ children }: { children: string }) => (
  <>{splitLinks(children).map((p, i) => (p.href ? <WebLink key={i} href={p.href}>{p.text}</WebLink> : p.text))}</>
)
