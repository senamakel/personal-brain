// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { useRollbackJournal } from './db.ts'
import type { Side } from './db-lock.ts'

const LOCK = new URL('./db-lock.ts', import.meta.url).href
let dir: string
let path: string
let children: ChildProcess[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lock-'))
  path = join(dir, 'brain.db')
  children = []
})
afterEach(() => {
  for (const child of children) child.kill('SIGKILL')
  rmSync(dir, { recursive: true, force: true })
})

/** Opens the database as a process on that side, and stays there if it may. */
function open(side: Side) {
  const code = `import(${JSON.stringify(LOCK)}).then(({ lockDb }) => { lockDb(${JSON.stringify(path)}, '${side}', 2500); console.log('open'); setInterval(() => {}, 1e3); process.on('SIGTERM', () => process.exit()) })
    .catch((err) => { console.log(err.message); process.exit(1) })`
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] })
  children.push(child)
  const said = new Promise<string>((resolve) => child.stdout!.once('data', (d) => resolve(String(d).trim())))
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  return { child, said, gone }
}
const files = () => readdirSync(`${path}-open`)

for (const [first, second, where] of [['host', 'docker', 'on the host'], ['docker', 'host', 'in Docker']] as const) {
  test(`${second} is refused while ${first} has it open, and let in afterwards`, async () => {
    const one = open(first)
    expect(await one.said).toBe('open')
    const another = open(first)
    expect(await another.said).toBe('open')

    expect(await open(second).said).toContain(`is open ${where}`)

    for (const { child } of [one, another]) child.kill('SIGTERM')
    await Promise.all([one.gone, another.gone])
    expect(files()).toEqual([])
    expect(await open(second).said).toBe('open')
  }, 20_000)
}

test('a crash does not lock the other side out', async () => {
  const crashed = open('host')
  await crashed.said
  crashed.child.kill('SIGKILL')
  await crashed.gone
  expect(files()).toHaveLength(1)
  expect(await open('docker').said).toBe('open')
  expect(files().map((f) => f.split('-')[0])).toEqual(['docker'])
}, 20_000)

test('a process that was suspended while the other side took over does not carry on', async () => {
  const asleep = open('host')
  await asleep.said
  asleep.child.kill('SIGSTOP')
  expect(await open('docker').said).toBe('open')
  asleep.child.kill('SIGCONT')
  await asleep.gone
  expect(asleep.child.signalCode).toBe('SIGKILL')
}, 20_000)

test('deleting the whole folder is not taken for the other side, however slowly it goes', async () => {
  const one = open('host')
  await one.said
  // The file goes first and the folder last. In between it looks as if the other side had taken over.
  rmSync(join(`${path}-open`, files()[0]))
  await new Promise((resolve) => setTimeout(resolve, 60))
  rmSync(dir, { recursive: true })
  await new Promise((resolve) => setTimeout(resolve, 1500))
  expect(one.child.signalCode).toBeNull()
  expect(one.child.exitCode).toBeNull()
}, 20_000)

test('in Docker the database leaves WAL mode', () => {
  const host = new DatabaseSync(path)
  host.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (n); INSERT INTO t VALUES (1)')
  host.close()
  const [a, b] = [new DatabaseSync(path), new DatabaseSync(path)]
  useRollbackJournal(a)
  useRollbackJournal(b)
  // Neither keeps the other one out.
  a.exec('INSERT INTO t VALUES (2)')
  b.exec('INSERT INTO t VALUES (3)')
  expect(a.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 3 })
  expect(readdirSync(dir).sort()).toEqual(['brain.db'])
  a.close()
  b.close()
})
