import { create } from 'zustand'

/** What pages need to know about the chat without loading it. */
type PanelState = {
  open: boolean
  /** People in the latest answer, while the panel is open. The galaxy lights them up. */
  mentioned: string[]
}
export const useChatPanel = create<PanelState>()(() => ({ open: false, mentioned: [] }))
export const toggleChat = () => useChatPanel.setState((s) => ({ open: !s.open }))
