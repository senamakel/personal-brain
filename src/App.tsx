import { lazy, Suspense, useEffect } from 'react'
import { ChatPage } from '@/chat/panel'
import { Boundary } from '@/components/boundary'
import { GroupDrawer } from '@/components/group-drawer'
import { PersonDrawer } from '@/components/person-drawer'
import { Shell } from '@/components/shell'
import { placeOf, titleOf } from '@/lib/places'
import { useRoute } from '@/lib/router'
import { AppearancePage } from '@/pages/appearance'
import { Groups } from '@/pages/groups'
import { Insights } from '@/pages/insights'
import { MapPage } from '@/pages/map'
import { Mcp } from '@/pages/mcp'
import { Notes } from '@/pages/notes'
import { People } from '@/pages/people'
import { Pipelines } from '@/pages/pipelines'
import { SettingsPage } from '@/pages/settings'
import { Signals } from '@/pages/signals'
import { Sources } from '@/pages/sources'
import { Today } from '@/pages/today'
import { Usage } from '@/pages/usage'
import { World } from '@/pages/world'
import { loadAppearance } from '@/lib/appearance'
import { useBrain } from '@/store'

/** Its texts are only loaded by somebody who reads them. */
const Docs = lazy(() => import('@/pages/docs'))

/** One for each tab in places.ts */
export const VIEWS: Record<string, () => React.ReactNode> = {
  '': Today, chat: ChatPage, people: People, groups: Groups, map: MapPage, insights: Insights, signals: Signals, world: World, notes: Notes,
  sources: Sources, pipelines: Pipelines, usage: Usage, settings: SettingsPage, appearance: AppearancePage, mcp: Mcp,
  docs: () => <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading</p>}><Docs /></Suspense>,
}

export default function App() {
  const load = useBrain((s) => s.load)
  const { path: asked, params } = useRoute()
  const { path } = placeOf(asked).tab
  const View = VIEWS[path]

  useEffect(() => void load(), [load])
  useEffect(() => void loadAppearance(), [])
  useEffect(() => void (document.title = titleOf(path)), [path])

  return (
    <>
      <Shell current={path}>
        <Boundary key={path}>
          <View />
        </Boundary>
      </Shell>
      <PersonDrawer id={params.get('person')} />
      <GroupDrawer id={params.has('person') ? null : params.get('group')} />
    </>
  )
}
