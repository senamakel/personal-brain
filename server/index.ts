import { createServer } from 'node:http'
import { createYoga } from 'graphql-yoga'
import { openDb } from './db.ts'
import { buildSchema } from './schema.ts'

const port = Number(process.env.PORT ?? 4000)
// No CORS: the UI goes through the Vite proxy, and other websites must not be
// able to read this data from your browser.
const yoga = createYoga({ schema: buildSchema(openDb()), cors: false })

// Loopback only: there is no auth, so don't expose this to the network. In Docker it has to listen
// on the container's own network, and compose.yaml publishes it on loopback.
createServer(yoga).listen(port, process.env.BRAIN_HOST ?? '127.0.0.1', () => {
  console.log(`GraphQL ready at http://127.0.0.1:${port}/graphql`)
})
