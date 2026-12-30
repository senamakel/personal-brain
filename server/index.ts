import { createServer } from 'node:http'
import { createYoga } from 'graphql-yoga'
import { chatHandler } from './chat/http.ts'
import { markChatTraced } from './chat/store.ts'
import { openDb } from './db.ts'
import { isCrossSite } from './origin.ts'
import { buildSchema } from './schema.ts'
import { flushTraces, startTracing } from './tracing.ts'

// An exit, not a kill, so that the database lock is given back. The chat's last traces go out first.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void flushTraces(2_000).finally(() => process.exit()))

function open() {
  try {
    return openDb()
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
}

const port = Number(process.env.PORT ?? 4000)
// No CORS: the UI goes through the Vite proxy, and other websites must not be
// able to read this data from your browser.
const db = open()
const yoga = createYoga({ schema: buildSchema(db), cors: false })
const chat = chatHandler(db)
startTracing({ onArrived: (usage) => markChatTraced(db, usage) })

// Loopback only: there is no auth, so don't expose this to the network. In Docker it has to listen
// on the container's own network, and compose.yaml publishes it on loopback.
createServer((req, res) => {
  // Without CORS other websites can't read an answer, but a plain form could still change something or spend money.
  if (isCrossSite(req)) return void res.writeHead(403, { 'content-type': 'text/plain' }).end('Requests from other websites are not allowed')
  if (req.url?.split('?')[0] === '/chat') return void chat(req, res)
  void yoga(req, res)
}).listen(port, process.env.BRAIN_HOST ?? '127.0.0.1', () => {
  console.log(`GraphQL ready at http://127.0.0.1:${port}/graphql`)
})
