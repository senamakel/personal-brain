import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { howToImport, report, toJsonl } from '../device/cli.ts'
import { DeviceError, deviceDir, writePrivate } from '../device/snapshot.ts'
import { fetchPages, type Options } from './api.ts'
import { FILE, readApp } from './app.ts'
import { isEmail, toBatch } from './pages.ts'

const USAGE = `Usage: pnpm ingest:notion [options]

Reads your pages from the Notion app on this Mac, downloads what is missing there from Notion's API with the token in
NOTION_TOKEN, and writes data/device/notion.jsonl, which "pnpm ingest" then imports. It only reads. It sees the pages
you share with your integration, see docs/notion.md. "pnpm ingest:device notion" does the same without the API.

  --dry-run       Only count: writes no file. Downloads the same, because otherwise there is nothing to count
  --since <date>  Leave out pages that were not edited since this day, such as 2025-01-01
  --shared        Also pages that only others wrote in
  --people        Also add people from databases that are lists of contacts
  --me <email>    Your address in Notion. Only needed if its app is not on this Mac`

export async function main(args: string[], env = process.env, home = homedir(), dir = deviceDir(), api: Partial<Options> = {}) {
  const { values } = parseArgs({
    args,
    options: { 'dry-run': { type: 'boolean' }, since: { type: 'string' }, shared: { type: 'boolean' }, people: { type: 'boolean' }, me: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  })
  if (values.help) return console.log(USAGE)
  const { since, shared, me } = values
  if (since && !(/^\d{4}-\d\d-\d\d$/.test(since) && !Number.isNaN(Date.parse(since)))) throw new DeviceError('Write --since as a date, such as 2025-01-01')
  if (me && !isEmail(me)) throw new DeviceError('Write --me as an email address')
  const token = env.NOTION_TOKEN?.trim()
  if (!token) throw new DeviceError('Put the token of your Notion integration into .env as NOTION_TOKEN first. How to get one: docs/notion.md')

  const app = existsSync(join(home, FILE)) ? readApp({ home, dir }) : undefined
  const found = await fetchPages(
    { token, onProgress: (done, total) => void (process.stderr.isTTY && process.stderr.write(`\rNotion: ${done}/${total}${done === total ? '\n' : ''}`)), ...api },
    { ids: app?.me, email: me, shared, since }, app,
  )
  const skipped = { ...app?.skipped }
  for (const [why, n] of Object.entries(found.skipped)) skipped[why] = (skipped[why] ?? 0) + n
  const batch = toBatch(found.pages, { since, shared, contacts: values.people }, new Set([...(app?.own ?? []), ...found.own]), skipped, new Map([...(app?.workspaces ?? []), ...found.workspaces]))
  report({ label: 'Notion' }, batch)
  console.log(`  ${found.requests.toLocaleString('en')} requests to Notion. ${found.reused.toLocaleString('en')} pages were already complete on this Mac`)
  if (values['dry-run']) return
  writePrivate(join(dir, 'notion.jsonl'), toJsonl(batch))
  howToImport(['data/device/notion.jsonl'])
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    // A stack trace or a value from a page could show something private.
    console.error(err instanceof DeviceError || (err as NodeJS.ErrnoException)?.code?.startsWith('ERR_PARSE_ARGS') ? err.message : `Something went wrong that this command doesn't know (${err instanceof Error ? err.name : 'error'}).`)
    process.exitCode = 1
  })
}
