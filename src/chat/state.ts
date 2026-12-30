import { useSyncExternalStore } from 'react'
import { create } from 'zustand'

/** What pages need to know about the chat without loading it. */
type PanelState = {
  open: boolean
  /** People in the latest answer, while the panel is open. The galaxy lights them up. */
  mentioned: string[]
}
export const useChatPanel = create<PanelState>()(() => ({ open: false, mentioned: [] }))
export const toggleChat = () => useChatPanel.setState((s) => ({ open: !s.open }))

/** Whether the panel fits beside a page. Must match the "lg:" classes in panel.tsx. */
const wide = matchMedia('(min-width: 64rem)')
const onWide = (onChange: () => void) => {
  wide.addEventListener('change', onChange)
  return () => wide.removeEventListener('change', onChange)
}
/** True while the panel covers the page, which then can't be used. */
export function useChatCovers() {
  const open = useChatPanel((s) => s.open)
  return useSyncExternalStore(onWide, () => !wide.matches) && open
}
