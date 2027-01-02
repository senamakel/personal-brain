import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { deviceDir } from '../device/snapshot.ts'
import { chosen, daily, LABEL, plist, timeOf, type Run } from './plan.ts'

const USAGE = `Usage: pnpm daily [options]

Brings in what is new from the apps on this Mac (and Slack) that you imported before, and deletes the exported files again.
Superbrain has to be running. Prints only totals.

  --install     Do it every day, with the other options you give. Replaces an earlier one
  --at <time>   When, such as 09:30. Default 09:00. If the Mac sleeps then, it happens when it wakes up
  --uninstall   Stop doing it every day
  --status      Whether it is set up, and how the last run ended
  --wide        Mail: also shared addresses such as support@. Give it if you imported mail that way
  --ai          Then let your AI read what is new and make it easy to find. COSTS MONEY and sends texts to your AI service,
                but only from sources you switched on. Without it, nothing leaves this computer`

const root = fileURLToPath(new URL('../..', import.meta.url))
const agent = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)
const log = join(root, 'data', 'daily.log')
const domain = `gui/${userInfo().uid}`
const launchctl = (...args: string[]) => spawnSync('launchctl', args, { encoding: 'utf8' })

function install(at: string, args: string[]) {
  if (process.platform !== 'darwin') throw new Error('This works on a Mac only. Elsewhere, let cron run "pnpm daily".')
  const time = timeOf(at)
  if (!time) throw new Error('Write --at as a time, such as 09:30')
  mkdirSync(dirname(agent), { recursive: true })
  // The folder of Node and the usual places of Docker: macOS starts it without the PATH of your shell.
  const path = [dirname(process.execPath), '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':')
  writeFileSync(agent, plist({ node: process.execPath, root, args, path, log, ...time }))
  launchctl('bootout', `${domain}/${LABEL}`)
  const { status, stderr } = launchctl('bootstrap', domain, agent)
  if (status !== 0) throw new Error(`macOS did not accept it: ${stderr.trim()}`)
  console.log(`Every day at ${at}. What it does is in data/daily.log.

One thing only you can do: System Settings > Privacy & Security > Full Disk Access > + and add this program
(press Cmd+Shift+G to paste the path):
  ${process.execPath}
Everything that runs with this Node can then read those apps. After installing another Node, run --install again.
To try it now: launchctl kickstart ${domain}/${LABEL}`)
}

function uninstall() {
  launchctl('bootout', `${domain}/${LABEL}`)
  const there = existsSync(agent)
  rmSync(agent, { force: true })
  console.log(there ? 'It no longer runs every day.' : 'It was not set up.')
}

function status() {
  const { status, stdout } = launchctl('print', `${domain}/${LABEL}`)
  if (status !== 0) return console.log('Not set up. "pnpm daily --install" does that.')
  const code = /last exit code = (.+)/.exec(stdout)?.[1]
  console.log(`Set up. Last run: ${code === '0' ? 'worked' : !code || code.includes('never') ? 'none yet' : 'had a problem, see data/daily.log'}.`)
}

/** The apps that are in the brain already. Asks the running API, because the database may be in use in Docker. */
async function active() {
  const url = `http://127.0.0.1:${process.env.API_PORT ?? 4000}/graphql`
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"query":"{ sources { source status } }"}', signal: AbortSignal.timeout(60_000) })
    const { data } = (await res.json()) as { data: { sources: { source: string; status: string }[] } }
    return data.sources.filter((s) => s.status === 'active').map((s) => s.source)
  } catch {
    throw new Error('Superbrain is not running, so nothing was imported. Start it with "pnpm stack" or "pnpm dev".')
  }
}

const call = (program: string, args: string[]) => spawnSync(program, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] }).status === 0

async function run(options: { wide?: boolean; ai?: boolean }) {
  console.log(`\n== ${new Date().toISOString()}`)
  const sources = chosen(await active())
  const docker = spawnSync('docker', ['compose', 'ps', '--quiet', '--status', 'running', 'api'], { cwd: root, encoding: 'utf8' }).stdout?.trim()
  const env = ['--env-file-if-exists=.env', '--env-file-if-exists=.env.langfuse.local']
  const programs: Run = (program, args) => {
    if (program === 'export') {
      const [source, ...rest] = args
      return source === 'slack' ? call(process.execPath, ['server/slack/cli.ts', ...rest]) : call(process.execPath, ['server/device/cli.ts', ...args])
    }
    const service = program === 'import' ? 'ingest' : 'embed'
    if (docker) return call('docker', ['compose', 'run', '--rm', '-T', service, ...args])
    return call(process.execPath, [...env, program === 'import' ? 'server/ingest/cli.ts' : 'server/documents/cli.ts', ...args])
  }
  const failed = daily(sources, options, programs, (source) => rmSync(join(deviceDir(), `${source}.jsonl`), { force: true }))
  if (failed.length) throw new Error(`Did not work: ${failed.join(', ')}. The others did. If macOS refused, allow Full Disk Access for ${process.execPath}`)
  console.log(`\nDone: ${sources.join(', ') || 'nothing to import yet'}.`)
}

async function main() {
  const { values } = parseArgs({
    options: {
      install: { type: 'boolean' }, uninstall: { type: 'boolean' }, status: { type: 'boolean' }, at: { type: 'string', default: '09:00' },
      wide: { type: 'boolean' }, ai: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(USAGE)
  if (values.uninstall) return uninstall()
  if (values.status) return status()
  if (values.install) return install(values.at, [...(values.wide ? ['--wide'] : []), ...(values.ai ? ['--ai'] : [])])
  try {
    await run(values)
  } catch (err) {
    // Nobody looks at a log that nobody knows of.
    if (process.platform === 'darwin' && !process.stdout.isTTY) spawnSync('osascript', ['-e', 'display notification "Not everything came in. See data/daily.log" with title "Superbrain"'])
    throw err
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
