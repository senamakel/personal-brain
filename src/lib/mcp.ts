/** What the MCP server says it was started with. */
export type McpServer = { bind: string; port: number; hosts: string[] }

const isLoopback = (host: string) => /^(?:127\.|localhost$|::1$|\[::1\]$)/.test(host)
export type Reach = 'computer' | 'all' | 'one'
/** Who can reach an address: this computer only, everybody on any of its networks, or those on one of them. */
export const reachOf = (bind: string): Reach => (isLoopback(bind) ? 'computer' : bind === '0.0.0.0' || bind === '::' ? 'all' : 'one')

export type Address = { name: string; url: string }
const LAN = '<address of this computer>'

/** Everywhere an assistant can find the server, as far as anybody here knows. */
export function addressesOf({ bind, port, hosts }: McpServer): Address[] {
  const reach = reachOf(bind)
  return [
    // Open on one address only, it isn't on 127.0.0.1.
    ...(reach === 'one' ? [{ name: bind, url: `http://${bind.includes(':') ? `[${bind}]` : bind}:${port}/mcp` }] : [{ name: 'This computer', url: `http://127.0.0.1:${port}/mcp` }]),
    // Tailscale brings HTTPS along, on the port that docs/mcp.md gives it.
    ...hosts.map((host) => ({ name: host, url: host.endsWith('.ts.net') ? `https://${host}:${port}/mcp` : `http://${host}:${port}/mcp` })),
    ...(reach === 'all' ? [{ name: 'Your network', url: `http://${LAN}:${port}/mcp` }] : []),
  ]
}

/** Stands for the key until there is one to fill in. */
export const NO_KEY = '<your key>'
/** Fixed, because this program sees the key and every answer, and npx would otherwise fetch whatever is newest. */
const BRIDGE = 'mcp-remote@0.19.0'

export const claudeCode = (url: string, key: string) => `claude mcp add --transport http --scope user superbrain "${url}" --header "Authorization: Bearer ${key}"`

/** Claude Desktop starts programs on this computer, so a small one passes everything on. The key is in "env" because on Windows a space in "args" breaks it. */
export function claudeDesktop(url: string, key: string) {
  // The address of your network has a gap to fill in, so it can't be parsed.
  const plain = url.startsWith('http://') && !(URL.canParse(url) && isLoopback(new URL(url).hostname))
  const args = ['-y', BRIDGE, url, '--transport', 'http-only', ...(plain ? ['--allow-http'] : []), '--header', 'Authorization:${AUTH_HEADER}']
  return JSON.stringify({ mcpServers: { superbrain: { command: 'npx', args, env: { AUTH_HEADER: `Bearer ${key}` } } } }, null, 2)
}

export const anyClient = (url: string, key: string) =>
  JSON.stringify({ mcpServers: { superbrain: { type: 'http', url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2)
