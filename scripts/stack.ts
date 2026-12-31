import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cgroupOf, forMcp, onHost } from './host.ts'

// "pnpm stack": creates Langfuse's passwords the first time, checks that nothing on the host has the
// database open, and starts everything in Docker. Extra arguments go to "docker compose up".

const root = fileURLToPath(new URL('..', import.meta.url))
const SECRETS = join(root, '.env.langfuse.local')
const MCP_SECRETS = join(root, '.env.langfuse-mcp.local')

function createSecrets() {
  const hex = (bytes = 24) => randomBytes(bytes).toString('hex')
  const [postgres, clickhouse, redis, minio] = [hex(), hex(), hex(), hex()]
  const [publicKey, secretKey] = [`pk-lf-${randomUUID()}`, `sk-lf-${randomUUID()}`]
  writeFileSync(
    SECRETS,
    `# Made by "pnpm stack" for the Langfuse in compose.yaml. Never commit or share it.
# The databases remember these passwords: if you lose this file, Langfuse has to start empty again.

# Sign in to Langfuse with me@brain.local and:
LANGFUSE_INIT_USER_PASSWORD=${hex(12)}

BRAIN_LANGFUSE_PUBLIC_KEY=${publicKey}
BRAIN_LANGFUSE_SECRET_KEY=${secretKey}
LANGFUSE_INIT_PROJECT_PUBLIC_KEY=${publicKey}
LANGFUSE_INIT_PROJECT_SECRET_KEY=${secretKey}

SALT=${hex()}
ENCRYPTION_KEY=${hex(32)}
NEXTAUTH_SECRET=${hex()}
POSTGRES_PASSWORD=${postgres}
DATABASE_URL=postgresql://postgres:${postgres}@postgres:5432/postgres
CLICKHOUSE_USER=clickhouse
CLICKHOUSE_PASSWORD=${clickhouse}
REDIS_AUTH=${redis}
MINIO_ROOT_USER=minio
MINIO_ROOT_PASSWORD=${minio}
LANGFUSE_S3_EVENT_UPLOAD_ACCESS_KEY_ID=minio
LANGFUSE_S3_EVENT_UPLOAD_SECRET_ACCESS_KEY=${minio}
LANGFUSE_S3_MEDIA_UPLOAD_ACCESS_KEY_ID=minio
LANGFUSE_S3_MEDIA_UPLOAD_SECRET_ACCESS_KEY=${minio}
`,
    { mode: 0o600, flag: 'wx' },
  )
  console.log('Created .env.langfuse.local with new passwords and keys.')
}

/** Host programs that have the database open, including ones that know nothing about our lock, like sqlite3. */
function hostUsers(path: string) {
  if (!existsSync(path)) return []
  const { stdout } = spawnSync('lsof', ['-F', 'pc', '--', realpathSync(path)], { encoding: 'utf8' })
  return onHost(stdout ?? '', cgroupOf)
}

const run = (...args: string[]) => spawnSync('docker', ['compose', ...args], { cwd: root, stdio: 'inherit' }).status ?? 1

function main() {
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) throw new Error('Docker is not running. Start Docker Desktop and try again.')
  if (!existsSync(SECRETS)) createSecrets()
  // Every time, so that it also exists for a Langfuse made by an older version, and follows a changed key.
  writeFileSync(MCP_SECRETS, forMcp(readFileSync(SECRETS, 'utf8')), { mode: 0o600 })
  chmodSync(MCP_SECRETS, 0o600)
  // Or Docker makes it, and on Linux it would belong to root.
  mkdirSync(process.env.SUPERBRAIN_CONFIG_DIR ?? join(homedir(), '.config', 'superbrain'), { recursive: true, mode: 0o700 })
  const db = resolve(root, process.env.BRAIN_DATA ?? 'data', 'brain.db')
  const users = hostUsers(db)
  if (users.length) {
    throw new Error(
      `The database is open on the host, in ${users.map((u) => `${u.name} (${u.pid})`).join(', ')}.\n` +
        'Using it from both sides can corrupt it. Stop "pnpm dev" and any other program using it, then try again.',
    )
  }
  const status = run('up', '--build', '--detach', '--wait', ...process.argv.slice(2))
  if (status !== 0) process.exit(status)
  console.log(`
Dashboard  http://localhost:${process.env.WEB_PORT ?? 5173}
GraphQL    http://localhost:${process.env.API_PORT ?? 4000}/graphql
MCP        http://localhost:4100/mcp (for Claude and others: turn it on and make a key on the MCP page)
Langfuse   http://localhost:${process.env.LANGFUSE_PORT ?? 3300} (me@brain.local, password in .env.langfuse.local)

docker compose logs -f api web          what the app is doing
docker compose run --rm worker --once   run the agents (costs money)
docker compose stop                     stop everything`)
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
}
