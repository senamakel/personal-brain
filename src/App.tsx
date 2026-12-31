import { useEffect } from 'react'
import { ChatPage } from '@/chat/panel'
import { Boundary } from '@/components/boundary'
import { GroupDrawer } from '@/components/group-drawer'
import { PersonDrawer } from '@/components/person-drawer'
import { PAGES, Shell } from '@/components/shell'
import { useRoute } from '@/lib/router'
import { Groups } from '@/pages/groups'
import { Insights } from '@/pages/insights'
import { Mcp } from '@/pages/mcp'
import { Notes } from '@/pages/notes'
import { Overview } from '@/pages/overview'
import { People } from '@/pages/people'
import { Pipelines } from '@/pages/pipelines'
import { SettingsPage } from '@/pages/settings'
import { Signals } from '@/pages/signals'
import { Sources } from '@/pages/sources'
import { Usage } from '@/pages/usage'
import { World } from '@/pages/world'
import { loadAppearance } from '@/lib/appearance'
import { useBrain } from '@/store'

const VIEWS: Record<string, () => React.ReactNode> = { chat: ChatPage, insights: Insights, people: People, groups: Groups, signals: Signals, world: World, sources: Sources, pipelines: Pipelines, usage: Usage, mcp: Mcp, settings: SettingsPage }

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
  useEffect(() => void loadAppearance(), [])
  useEffect(() => void (document.title = page.path ? `${page.name} · Superbrain` : 'Superbrain'), [page])

  return (
    <>
      <Shell current={page.path}>
        <Boundary key={page.path}>
          <View />
        </Boundary>
      </Shell>
      <PersonDrawer id={params.get('person')} />
      <GroupDrawer id={params.has('person') ? null : params.get('group')} />
    </>
  )
}
