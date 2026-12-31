import '../agents/no-tracing.ts'
import { markChatTraced } from '../chat/store.ts'
import { openDb } from '../db.ts'
import { followSettings } from '../settings.ts'
import { flushTraces, startTracing } from '../tracing.ts'
import { recordUsage } from '../usage-log.ts'
import { createMcpServer, parseHosts } from './http.ts'
import { announce } from './status.ts'

// The MCP server is a program of its own with a port of its own, because it is the only part that may be opened to a network.
// GraphQL, the chat and the dashboard have no sign-in, and nothing here leads to them.

function main() {
  followSettings()
  const port = Number(process.env.MCP_PORT || 4100)
  const bind = process.env.MCP_BIND || '127.0.0.1'
  const hosts = parseHosts(process.env.MCP_HOSTS)
  const db = openDb()
  startTracing({ onArrived: (usage) => markChatTraced(db, usage) })
  recordUsage(db)
  const server = createMcpServer(db, { hosts })
  let leave = () => {}
  // An exit, not a kill, so that the database lock is given back. The last traces go out first.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      leave()
      server.close()
      server.closeAllConnections()
      void flushTraces(2_000).finally(() => process.exit())
    })
  }
  server.on('error', (err) => {
    console.error(`MCP can't listen on ${bind}:${port}: ${err.message}`)
    process.exit(1)
  })
  // In Docker it listens inside its container, and compose.yaml publishes it on MCP_BIND.
  server.listen(port, process.env.BRAIN_HOST ?? bind, () => {
    leave = announce(db, { bind, port, hosts })
    console.log(`MCP ready at http://${bind === '0.0.0.0' ? '127.0.0.1' : bind.includes(':') ? `[${bind}]` : bind}:${port}/mcp. It answers only to keys made under Settings, Assistants.`)
    if (!/^(?:127\.|localhost$|::1$)/.test(bind)) console.warn(`It is open on ${bind} without encryption: others on that network could read the key and your data on the way.`)
  })
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
