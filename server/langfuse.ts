/** The Langfuse in compose.yaml. */
export type LangfuseConfig = { url: string; publicUrl: string; publicKey: string; secretKey: string }

/** This computer, and the name Langfuse has inside Docker Compose. */
const LOCAL = ['localhost', '127.0.0.1', '[::1]', 'langfuse-web']

/**
 * Where to send traces and read usage, or null if Langfuse isn't set up. Traces contain private chats, so
 * any other computer is refused unless BRAIN_LANGFUSE_ALLOW_REMOTE is "yes". The names start with BRAIN_ so that
 * LANGFUSE_* variables in your shell, meant for some other project, are never picked up.
 */
export function langfuseConfig(env = process.env): LangfuseConfig | null {
  const { BRAIN_LANGFUSE_PUBLIC_KEY: publicKey, BRAIN_LANGFUSE_SECRET_KEY: secretKey } = env
  if (!publicKey || !secretKey) return null
  const port = env.LANGFUSE_PORT || 3300
  const url = (env.BRAIN_LANGFUSE_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, '')
  const host = URL.canParse(url) ? new URL(url).hostname : url
  const local = LOCAL.includes(host)
  if (!local && env.BRAIN_LANGFUSE_ALLOW_REMOTE !== 'yes') {
    throw new Error(`Not sending traces to ${host}: they contain private chats, and that isn't this computer. Set BRAIN_LANGFUSE_ALLOW_REMOTE=yes to allow it.`)
  }
  // Langfuse only accepts a sign-in on the address it was told it has.
  return { url, publicUrl: local ? `http://localhost:${port}` : url, publicKey, secretKey }
}

export const basicAuth = ({ publicKey, secretKey }: LangfuseConfig) => `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`
