import './env.ts'
import { createServer } from 'node:http'
import { createYoga } from 'graphql-yoga'
import { openDb } from './db.ts'
import { buildSchema } from './schema.ts'

const port = Number(process.env.PORT ?? 4000)
// No CORS: the UI goes through the Vite proxy, and other websites must not be
// able to read this data from your browser.
const yoga = createYoga({ schema: buildSchema(openDb()), cors: false })

// Loopback only: there is no auth, so don't expose this to the network.
createServer(yoga).listen(port, '127.0.0.1', () => {
  console.log(`GraphQL ready at http://127.0.0.1:${port}/graphql`)
})
