// @vitest-environment node
import { execFile } from 'node:child_process'
import { expect, test, vi } from 'vitest'
import type { Db } from '../db.ts'
import { runSql } from './sql.ts'

vi.mock('node:child_process', () => ({ execFile: vi.fn() }))

test.each(['', '{"columns":["n"],"ro'])('a query whose process ends without a whole answer fails alone, and not the server: %j', async (stdout) => {
  // As it happens for real: in an event of its own, where nobody catches what is thrown.
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const done = args.at(-1) as (err: null, stdout: string) => void
    let thrown: unknown
    try {
      done(null, stdout)
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeUndefined()
    return { stdin: { on() {}, end() {} } }
  }) as never)
  await expect(runSql({ location: () => '/brain.db' } as Db, 'SELECT 1')).rejects.toThrow('could not be run')
})
