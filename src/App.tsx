import { useEffect } from 'react'
import { ChatPage } from '@/chat/panel'
import { PersonDrawer } from '@/components/person-drawer'
import { PAGES, Shell } from '@/components/shell'
import { useRoute } from '@/lib/router'
import { Insights } from '@/pages/insights'
import { Notes } from '@/pages/notes'
import { Overview } from '@/pages/overview'
import { People } from '@/pages/people'
import { Pipelines } from '@/pages/pipelines'
import { Signals } from '@/pages/signals'
import { Sources } from '@/pages/sources'
import { Usage } from '@/pages/usage'
import { World } from '@/pages/world'
import { useBrain } from '@/store'

const VIEWS: Record<string, () => React.ReactNode> = { chat: ChatPage, insights: Insights, people: People, signals: Signals, world: World, sources: Sources, pipelines: Pipelines, usage: Usage }

/** Pages that other pages link to, but that aren't in the menu. */
const UNLISTED = [{ path: 'notes', name: 'Notes from other apps', view: Notes }]

export default function App() {
  const load = useBrain((s) => s.load)
  const { path, params } = useRoute()
  // An address that isn't a page shows the overview.
  const unlisted = UNLISTED.find((p) => p.path === path)
  const page = unlisted ?? PAGES.find((p) => p.path === path) ?? PAGES[0]
  const View = unlisted?.view ?? VIEWS[page.path] ?? Overview

  useEffect(() => void load(), [load])
  useEffect(() => void (document.title = page.path ? `${page.name} · Personal Brain` : 'Personal Brain'), [page])

  return (
    <>
      <Shell current={page.path}>
        <View />
      </Shell>
      <PersonDrawer id={params.get('person')} />
    </>
  )
}
