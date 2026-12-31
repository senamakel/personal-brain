import type { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createModel } from '../agents/model.ts'
import type { LIMITS } from '../chat/agent.ts'
import type { Db } from '../db.ts'
import { countUse, findKey } from './keys.ts'
import { isOn } from './switch.ts'
import { mcpServer, type Running } from './tools.ts'

const MAX_BODY = 64_000
/** Requests being worked on, of all keys together. Lookups and questions have lower limits of their own, see tools.ts. */
const MAX_REQUESTS = 20
/** Each wrong key makes the next refusal slower, up to the longest wait, until there was none for a while. */
const SLOW = { first: 200, most: 5_000, forget: 60_000, waiting: 20 }

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']
const NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/

/** The names in MCP_HOSTS. Takes "mac.example.ts.net" and also a whole address, but only exact names: "*.ts.net" would let anybody's in. */
export function parseHosts(text = '') {
  const entries = text.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  const names = entries.map((h) => (/^https?:\/\//.test(h) && URL.canParse(h) ? new URL(h).hostname : h.replace(/:\d+$/, '')).replace(/\.$/, ''))
  const wrong = entries.filter((_, i) => !NAME.test(names[i]))
  if (wrong.length) throw new Error(`MCP_HOSTS takes names such as mac.example.ts.net, separated by commas. This is not one: ${wrong.join(', ')}`)
  return [...new Set(names)]
}

/** The name in a Host header, without the port and in one spelling, or null. */
function hostOf(host: string | undefined) {
  if (!host || !/^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i.test(host) || !URL.canParse(`http://${host}`)) return null
  return new URL(`http://${host}`).hostname.replace(/\.$/, '')
}

/**
 * Another website can point its own name at this computer, and your browser then takes this server for that website. Its name is still in
 * the Host header, so only names we know are let in. An address made of numbers can't be pointed anywhere, so any of those is fine.
 */
export function isKnownHost(header: string | undefined, hosts: string[]) {
  const host = hostOf(header)
  return host !== null && (LOOPBACK.includes(host) || /^(?:\d+(?:\.\d+){3}|\[.*\])$/.test(host) || hosts.includes(host))
}

/** Programs send no Origin. A browser does, and then the page must come from this very server, which has none. */
function isForeignOrigin({ origin, host }: IncomingMessage['headers']) {
  return origin !== undefined && !(URL.canParse(origin) && new URL(origin).host === host?.toLowerCase())
}

export type McpOptions = { hosts?: string[]; model?: () => BaseChatModel | null; limits?: typeof LIMITS; slow?: typeof SLOW }

/** The MCP server, over Streamable HTTP without sessions: every request stands for itself, and brings its key. */
export function createMcpServer(db: Db, { hosts = [], model = () => createModel(process.env, 'CHAT'), limits, slow = SLOW }: McpOptions = {}) {
  const running: Running = { calls: 0, asks: 0 }
  let requests = 0
  const wrong = { count: 0, at: 0, waiting: 0 }

  /** Only wrong keys ever wait here, so nobody can lock you out by sending them. */
  async function slowDown() {
    if (wrong.waiting >= slow.waiting) return false
    if (Date.now() - wrong.at > slow.forget) wrong.count = 0
    wrong.at = Date.now()
    const ms = Math.min(slow.first * 2 ** Math.min(wrong.count++, 20), slow.most)
    wrong.waiting++
    await new Promise((resolve) => setTimeout(resolve, ms))
    wrong.waiting--
    return true
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const refuse = (status: number, message: string, headers: Record<string, string> = {}) =>
      void res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')

    if (!isKnownHost(req.headers.host, hosts)) return refuse(403, 'This name is not allowed. Add it to MCP_HOSTS in the .env of Superbrain if it is yours.')
    if (isForeignOrigin(req.headers)) return refuse(403, 'Requests from websites are not allowed')
    // Set by Tailscale itself, which removes it from what others send.
    if (req.headers['tailscale-funnel-request'] !== undefined) return refuse(403, 'This came from the public internet through Tailscale Funnel, which is not allowed. Use "tailscale serve".')

    // Before any key is looked at: while it is off, nobody learns whether theirs is right.
    if (!isOn(db)) return refuse(503, 'The MCP server is switched off. Its owner can turn it on, in Superbrain under Settings, Assistants.')

    const secret = req.headers.authorization?.match(/^Bearer +(\S+) *$/i)?.[1]
    if (!secret) return refuse(401, 'A key is needed. Make one in your Superbrain under Settings, Assistants.', { 'www-authenticate': 'Bearer realm="Superbrain"' })
    const key = findKey(db, secret)
    if (!key) {
      if (!(await slowDown())) return refuse(429, 'Too many wrong keys. Wait a little.', { 'retry-after': '10' })
      return refuse(401, 'This key is wrong or was revoked. Make a new one in your Superbrain under Settings, Assistants.', { 'www-authenticate': 'Bearer realm="Superbrain", error="invalid_token"' })
    }

    if (req.url?.split('?')[0] !== '/mcp') return refuse(404, 'The address ends in /mcp')
    // Without sessions there is nothing to listen to with GET, and nothing to end with DELETE.
    if (req.method !== 'POST') return refuse(405, 'Use POST', { allow: 'POST' })
    if (requests >= MAX_REQUESTS) return refuse(429, 'Too many requests at once', { 'retry-after': '5' })
    requests++
    // Before anything waits, so that it can't be missed.
    const closed = new AbortController()
    res.on('close', () => (requests--, closed.abort()))

    const text = await readBody(req)
    if (text === null) return refuse(413, `A request can have ${MAX_BODY} bytes at most`)
    let message: unknown
    try {
      message = JSON.parse(text)
    } catch {
      return refuse(400, 'This is not valid JSON')
    }
    // The current protocol has none, and one could hold hundreds of calls.
    if (Array.isArray(message)) return refuse(400, 'Send one message at a time')

    countUse(db, key.id, Number((message as { method?: unknown } | null)?.method === 'tools/call'))
    const server = mcpServer({ db, key, closed: closed.signal, running, model, limits })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => void server.close().catch(() => {}))
    await server.connect(transport)
    await transport.handleRequest(req, res, message)
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 20_000, connectionsCheckingInterval: 5_000 }, (req, res) => {
    handle(req, res).catch((err) => {
      // Only what kind of error it was: its message could hold part of a question or a result.
      console.error('MCP: a request failed:', err instanceof Error ? err.name : 'unknown')
      if (res.headersSent) res.destroy()
      else res.writeHead(500, { connection: 'close' }).end()
    })
  })
  server.maxConnections = 100
  return server
}

/** Null if it is too long. Stops reading there, whatever its headers said. */
async function readBody(req: IncomingMessage) {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) return null
  const chunks: Buffer[] = []
  let size = 0
  // Leaving the loop would otherwise close the connection before the answer is out.
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
