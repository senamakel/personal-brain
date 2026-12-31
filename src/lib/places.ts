import { BookOpen, CircleDot, Database, Handshake, MessageCircle, Orbit, Settings, Target, Users, type LucideIcon } from 'lucide-react'

export type Tab = { path: string; name: string }
export type Place = { name: string; icon: LucideIcon; /** The first one opens */ tabs: Tab[]; /** Keeps it running, and is not what you came for */ below?: boolean; /** Not in the bar at the bottom of a phone, which has room for five */ menuOnly?: boolean }

/** The menu. Why it is arranged this way is in docs/design.md. */
export const PLACES: Place[] = [
  { name: 'Today', icon: CircleDot, tabs: [{ path: '', name: 'Today' }] },
  { name: 'Ask', icon: MessageCircle, tabs: [{ path: 'chat', name: 'Ask' }] },
  { name: 'People', icon: Users, tabs: [{ path: 'people', name: 'Everyone' }, { path: 'groups', name: 'Groups' }] },
  { name: 'Opportunities', icon: Handshake, tabs: [{ path: 'insights', name: 'For you' }, { path: 'signals', name: 'Needs and offers' }] },
  { name: 'My world', icon: Target, tabs: [{ path: 'world', name: 'Goals and tasks' }, { path: 'notes', name: 'Notes from apps' }] },
  { name: 'Map', icon: Orbit, menuOnly: true, tabs: [{ path: 'map', name: 'Map' }] },
  { name: 'Your data', icon: Database, below: true, tabs: [{ path: 'sources', name: 'Sources' }, { path: 'pipelines', name: 'Progress' }, { path: 'usage', name: 'Usage' }] },
  { name: 'Settings', icon: Settings, below: true, tabs: [{ path: 'settings', name: 'Your AI' }, { path: 'appearance', name: 'Appearance' }, { path: 'mcp', name: 'Assistants' }] },
  { name: 'Docs', icon: BookOpen, below: true, tabs: [{ path: 'docs', name: 'Docs' }] },
]
export const EVERY_TAB = PLACES.flatMap((p) => p.tabs)

/** An address that isn't a page shows Today. */
export function placeOf(path: string): { place: Place; tab: Tab } {
  for (const place of PLACES) {
    const tab = place.tabs.find((t) => t.path === path)
    if (tab) return { place, tab }
  }
  return { place: PLACES[0], tab: PLACES[0].tabs[0] }
}

/** For the browser's tab: "Groups, People" */
export const titleOf = (path: string) => {
  const { place, tab } = placeOf(path)
  if (!tab.path) return 'Superbrain'
  return `${place.tabs.length > 1 ? `${tab.name}, ${place.name}` : place.name} | Superbrain`
}
