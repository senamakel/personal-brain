// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { forMcp, onHost } from '../scripts/host.ts'

test('the MCP server gets the keys to record its calls, and no password of a database', () => {
  const file = '# x\nLANGFUSE_INIT_USER_PASSWORD=a\n\nBRAIN_LANGFUSE_PUBLIC_KEY=pk\nBRAIN_LANGFUSE_SECRET_KEY=sk\r\nLANGFUSE_INIT_PROJECT_SECRET_KEY=sk\nPOSTGRES_PASSWORD=b\nDATABASE_URL=postgresql://postgres:b@postgres\n#BRAIN_LANGFUSE_URL=no\n'
  expect(forMcp(file).split('\n').filter((l) => l && !l.startsWith('#'))).toEqual(['BRAIN_LANGFUSE_PUBLIC_KEY=pk', 'BRAIN_LANGFUSE_SECRET_KEY=sk'])
})

test('compose.yaml: the MCP server is given neither the passwords of Langfuse nor its network', () => {
  const compose = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8')
  const mcp = /^ {2}mcp:\n(?: {4}.*\n|\n)+/m.exec(compose)![0]
  expect(mcp).not.toContain('.env.langfuse.local')
  expect(mcp).toMatch(/path: \.env\.langfuse-mcp\.local\n\s+required: false/)
  expect(mcp).toContain('networks: [app]\n')
  // Which is enough to reach it.
  expect(/^ {2}langfuse-web:\n(?: {4}.*\n|\n)+/m.exec(compose)![0]).toContain('networks: [langfuse, app]')
})

test('a container that has the database open is no program on the host, on a Mac or on Linux', () => {
  const id = 'a1'.repeat(32)
  const groups: Record<string, string> = {
    2: `0::/system.slice/docker-${id}.scope\n`, 3: `12:pids:/docker/${id}\n0::/docker/${id}\n`, 4: `0::/user.slice/user-1000.slice/user@1000.service/app.slice/docker-${id}.scope\n`,
    5: '0::/user.slice/user-1000.slice/session-2.scope\n', 6: '0::/system.slice/docker.service\n',
  }
  const lsof = ['com.docker.backend', 'node', 'node', 'node', 'sqlite3', 'node', 'node'].map((name, i) => `p${i + 1}\nc${name}\nf12\n`).join('')
  expect(onHost(lsof, (pid) => groups[pid])).toEqual([{ pid: '5', name: 'sqlite3' }, { pid: '6', name: 'node' }, { pid: '7', name: 'node' }])
  expect(onHost('', () => undefined)).toEqual([])
})
