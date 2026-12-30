import { createServer } from 'node:http'
import { createYoga } from 'graphql-yoga'
import { openDb } from './db.ts'
import { buildSchema } from './schema.ts'

// An exit, not a kill, so that the database lock is given back.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit())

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
const yoga = createYoga({ schema: buildSchema(open()), cors: false })

// Loopback only: there is no auth, so don't expose this to the network. In Docker it has to listen
// on the container's own network, and compose.yaml publishes it on loopback.
createServer(yoga).listen(port, process.env.BRAIN_HOST ?? '127.0.0.1', () => {
  console.log(`GraphQL ready at http://127.0.0.1:${port}/graphql`)
})
