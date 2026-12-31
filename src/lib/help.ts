/** Which chapter of the docs explains a page, by its address. */
export const HELP: Record<string, { chapter: string; at?: string }> = {
  '': { chapter: 'today' }, chat: { chapter: 'ask' }, people: { chapter: 'people' }, groups: { chapter: 'people', at: 'groups' }, map: { chapter: 'people', at: 'the-map' },
  insights: { chapter: 'opportunities' }, signals: { chapter: 'opportunities', at: 'needs-and-offers' }, world: { chapter: 'my-world' }, notes: { chapter: 'my-world', at: 'notes-from-apps' },
  sources: { chapter: 'your-apps' }, pipelines: { chapter: 'progress' }, usage: { chapter: 'usage' }, settings: { chapter: 'your-ai' }, appearance: { chapter: 'appearance' }, mcp: { chapter: 'assistants' },
}
