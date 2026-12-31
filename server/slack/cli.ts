import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { bookOf, chatList, choicesPath, groupsOf, howToImport, leftOut, maybeSameJson, report, toJsonl } from '../device/cli.ts'
import { DeviceError, deviceDir, writePrivate } from '../device/snapshot.ts'
import type { Groups } from '../device/types.ts'
import { checkToken, slackApi, type ApiOptions } from './api.ts'
import { estimate, toSlackBatch } from './batch.ts'
import { readWorkspace, type Workspace } from './read.ts'
import { openStore } from './store.ts'
import { applySettings, SettingsError } from '../settings.ts'

const USAGE = `Usage: pnpm ingest:slack [options]

Reads your own Slack through a read-only Slack app that you make yourself (see docs/slack.md), and writes
data/device/slack.jsonl, which "pnpm ingest" then imports. It doesn't open your database, and talks to slack.com only.

  --manifest      Show how to make the Slack app. Asks Slack nothing
  --check         Only see whether the tokens in .env work
  --dry-run       Read, but only count. What was read is kept for the real run
  --since <date>  Leave out anything before this day, such as 2025-01-01
  --groups <who>  Whose messages in channels and group chats: "known" (the default) is people you have a chat with or in
                  your contacts, with your own in between, and only where you wrote something. "all" makes everybody in
                  every channel you are in a person, a number such as 15 everybody in those with up to that many
                  members, "none" leaves channels and group chats out
  --choose        Write a list of your chats and channels, to mark the ones you want to leave out
  --fresh         Read everything again, also what was read before

Delete the exported file and what was kept with "pnpm ingest:device --clean".`

const n = (value: number) => value.toLocaleString('en')

/** SLACK_TOKEN, or SLACK_TOKEN_ and any word for each workspace. */
export function tokensOf(env: NodeJS.ProcessEnv) {
  const tokens = Object.entries(env).filter(([key, value]) => /^SLACK_TOKEN(?:_\w+)?$/.test(key) && value?.trim()).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value!.trim())
  if (!tokens.length) throw new DeviceError('There is no Slack token yet, under Sources in the dashboard or in .env. "pnpm ingest:slack --manifest" says how to get one.')
  for (const [i, token] of tokens.entries()) {
    const problem = checkToken(token)
    if (problem) throw new DeviceError(`Slack token ${i + 1} of ${tokens.length} can't be used: ${problem}.`)
  }
  return [...new Set(tokens)]
}

const manifest = () => JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'))
function howToConnect() {
  const link = `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest()))}`
  console.log(`For each workspace, make a small app that can only read, for yourself:

1. Open this link, choose the workspace and press Create:

${link}

2. Press "Install to Workspace" and allow it. If Slack says that an admin has to approve it, that is up to them.
3. Under "OAuth & Permissions", copy the "User OAuth Token". It starts with xoxp-
4. Put it into .env yourself, with any word after SLACK_TOKEN_ for each workspace:

SLACK_TOKEN_WORK=xoxp-...

5. pnpm ingest:slack --check`)
}

export async function main(args: string[], { home = homedir(), dir = deviceDir(), env = process.env, api: apiOptions = {} as ApiOptions } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      manifest: { type: 'boolean' }, check: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, choose: { type: 'boolean' }, fresh: { type: 'boolean' },
      since: { type: 'string' }, groups: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(USAGE)
  if (values.manifest) return howToConnect()
  const { since } = values
  if (since && !(/^\d{4}-\d\d-\d\d$/.test(since) && !Number.isNaN(Date.parse(since)))) throw new DeviceError('Write --since as a date, such as 2025-01-01')
  const groups: Groups = groupsOf(values.groups) ?? 'known'

  const asked: string[] = manifest().oauth_config.scopes.user
  const connected = []
  const teams = new Set<string>()
  const tokens = tokensOf(env)
  for (const [i, token] of tokens.entries()) {
    const api = slackApi(token, apiOptions)
    const hello = await api.call('auth.test').catch((err) => {
      throw err instanceof DeviceError ? new DeviceError(`Slack token ${i + 1} of ${tokens.length}: ${err.message}`) : err
    })
    if (teams.has(hello.team_id)) {
      console.log(`Slack token ${i + 1} of ${tokens.length} is left out: another one is for the same workspace, and only one user of each can be read.`)
      continue
    }
    teams.add(hello.team_id)
    connected.push({ api, hello })
    const scopes = (hello.scopes as string | undefined)?.split(',').map((s) => s.trim()).filter(Boolean)
    if (!scopes) continue
    const more = scopes.filter((s) => !asked.includes(s) && s !== 'identify').length
    const missing = asked.filter((s) => !scopes.includes(s))
    if (missing.length) console.log(`Workspace ${connected.length}: the app lacks ${missing.join(', ')}. Add it, install the app again and copy the new token.`)
    if (more) console.log(`Workspace ${connected.length}: the app may do ${more} things this command doesn't need. Better make one from the manifest.`)
  }
  if (values.check) return console.log(`${n(connected.length)} ${connected.length === 1 ? 'workspace' : 'workspaces'} connected. Next: pnpm ingest:slack --dry-run`)

  const without = leftOut(dir, 'slack')
  const workspaces: Workspace[] = []
  for (const { api, hello } of connected) {
    const progress = (done: number, total: number, messages: number) => {
      if (process.stderr.isTTY) process.stderr.write(`\r\x1b[KReading workspace ${workspaces.length + 1} of ${connected.length}: ${n(done)} of ${n(total)} conversations, ${n(messages)} messages`)
    }
    workspaces.push(await readWorkspace(api, (team) => openStore(dir, team), { groups, since, without, fresh: values.fresh, progress }, hello))
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K')
  }

  const options = { groups, since, without, book: bookOf({ home, dir })?.book }
  const batch = toSlackBatch(workspaces, options)
  if (values.choose) {
    // Also those that are not imported at the moment.
    for (const w of workspaces) for (const c of w.conversations) if (!c.wanted) batch.chats.push({ id: `${w.team}:${c.id}`, name: `${c.kind === 'channel' ? `#${c.name}` : 'Group chat'} (${w.name}), not imported with these options`, group: true, messages: c.messages.filter((m) => !m.out).length })
    if (!batch.chats.length) throw new DeviceError('There are no chats to choose from.')
    writePrivate(choicesPath(dir, 'slack'), chatList(batch.chats, without))
    return console.log(`Open ${relative(process.cwd(), choicesPath(dir, 'slack'))} and put a "-" in front of every chat you want to leave out.`)
  }

  report({ label: 'Slack' }, batch)
  const all = workspaces.flatMap((w) => w.conversations)
  const count = (kind: string, wanted = true) => all.filter((c) => c.kind === kind && c.wanted === wanted).length
  console.log(`  ${n(workspaces.length)} ${workspaces.length === 1 ? 'workspace' : 'workspaces'}: ${n(count('im'))} direct chats, ${n(count('mpim'))} group chats and ${n(count('channel'))} channels read`)
  const other = count('mpim', false) + count('channel', false)
  const hidden = all.filter((c) => c.wanted).flatMap((c) => c.messages).filter((m) => m.hidden).length
  if (hidden) console.log(`  passwords, keys or tokens cut out of ${n(hidden)} messages`)
  if (other) console.log(`  not imported: ${n(other)} channels and group chats you never wrote in. Only counts of them were kept`)
  const notRead: Record<string, number> = {}
  for (const w of workspaces) for (const [reason, k] of Object.entries(w.notRead)) notRead[reason] = (notRead[reason] ?? 0) + k
  for (const [reason, k] of Object.entries(notRead)) console.log(`  not read: ${n(k)} ${reason}`)
  if (groups !== 'none') {
    console.log('  Other choices, for people, messages and roughly the tokens of those messages:')
    for (const choice of (['none', 'known', 'all'] as const).filter((c) => c !== groups)) {
      const e = estimate(workspaces, choice, options)
      console.log(`    --groups ${choice}: ${n(e.people)} people, ${n(e.messages)} messages${e.replies ? ` and up to ${n(e.replies)} replies` : ''}, ${n(e.tokens)} tokens`)
    }
  }
  if (values['dry-run']) return
  const path = join(dir, 'slack.jsonl')
  writePrivate(path, toJsonl(batch))
  if (batch.maybeSame.length) writePrivate(join(dir, 'slack-maybe-same.json'), maybeSameJson(batch))
  howToImport(['data/device/slack.jsonl'])
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Here and not in main, so that a test never reads the settings of whoever runs it.
  Promise.resolve().then(() => applySettings({ tokens: true })).then(() => main(process.argv.slice(2))).catch((err) => {
    // A stack trace or a value from a message could show something private.
    console.error(err instanceof DeviceError || err instanceof SettingsError || (err as NodeJS.ErrnoException)?.code?.startsWith('ERR_PARSE_ARGS') ? err.message : `Something went wrong that this command doesn't know (${err instanceof Error ? err.name : 'error'}).`)
    process.exitCode = 1
  })
}
