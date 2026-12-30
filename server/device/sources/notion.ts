import { FILE, readApp, surveyApp } from '../../notion/app.ts'
import { toBatch } from '../../notion/pages.ts'
import { checkDates, type DeviceSource } from '../types.ts'

/** What Notion's app has on this Mac. "pnpm ingest:notion" adds what is missing, through Notion's API. */
export const notion: DeviceSource = {
  name: 'notion',
  label: 'Notion',
  paths: [FILE],
  survey: surveyApp,
  read(options) {
    const { pages, own, skipped, workspaces } = readApp(options)
    checkDates('Notion', pages.map((p) => ({ sentAt: new Date(p.editedAt).toISOString() })))
    return toBatch(pages, { since: options.since, shared: options.shared, contacts: options.contacts }, own, skipped, workspaces)
  },
}
