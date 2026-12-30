import { expect, test } from 'vitest'
import { addressesOf, anyClient, claudeCode, claudeDesktop, reachOf } from '@/lib/mcp'

test('who can reach it is told from the address', () => {
  expect(['127.0.0.1', '::1', '0.0.0.0', '::', '192.168.1.5', '100.101.102.103'].map(reachOf)).toEqual(['computer', 'computer', 'all', 'all', 'one', 'one'])
})

test('the addresses are those it listens on, with HTTPS only where Tailscale adds it', () => {
  const urls = (bind: string, ...hosts: string[]) => addressesOf({ bind, port: 4100, hosts }).map((a) => a.url)
  expect(urls('127.0.0.1')).toEqual(['http://127.0.0.1:4100/mcp'])
  expect(urls('127.0.0.1', 'mac.example.ts.net')).toEqual(['http://127.0.0.1:4100/mcp', 'https://mac.example.ts.net:4100/mcp'])
  expect(urls('0.0.0.0', 'nas')).toEqual(['http://127.0.0.1:4100/mcp', 'http://nas:4100/mcp', 'http://<address of this computer>:4100/mcp'])
  expect(urls('192.168.1.5')).toEqual(['http://192.168.1.5:4100/mcp'])
})

test('the setups carry the address and the key, and allow plain HTTP only where it is needed', () => {
  const [local, tailnet, lan] = ['http://127.0.0.1:4100/mcp', 'https://mac.example.ts.net:4100/mcp', 'http://<address of this computer>:4100/mcp']
  // The name and the address come before --header, which takes everything after it.
  expect(claudeCode(local, 'sb_x')).toBe('claude mcp add --transport http --scope user superbrain "http://127.0.0.1:4100/mcp" --header "Authorization: Bearer sb_x"')
  const desktop = (url: string) => JSON.parse(claudeDesktop(url, 'sb_x')).mcpServers.superbrain
  expect(desktop(local)).toMatchObject({ command: 'npx', env: { AUTH_HEADER: 'Bearer sb_x' } })
  expect(desktop(local).args.join(' ')).not.toContain('sb_x')
  expect([local, tailnet, lan].map((url) => desktop(url).args.includes('--allow-http'))).toEqual([false, false, true])
  expect(JSON.parse(anyClient(tailnet, 'sb_x')).mcpServers.superbrain).toEqual({ type: 'http', url: tailnet, headers: { Authorization: 'Bearer sb_x' } })
})
