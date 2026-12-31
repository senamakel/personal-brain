/** The same as in package.json, which the containers don't see. A test compares them. */
export const VERSION = '0.0.2'

const REPO = 'tinyhumansai/superbrain'
const HOUR = 3_600_000

export type Update = { version: string; url: string }

/** Numbers only: a pre-release is never offered, and GitHub leaves them out of "latest" as well. */
const parse = (version: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number)

export function isNewer(version: string, than: string) {
  const [a, b] = [parse(version), parse(than)]
  if (!a || !b) return false
  const i = a.findIndex((n, at) => n !== b[at])
  return i >= 0 && a[i] > b[i]
}

/**
 * Asks GitHub which release is the latest, at most twice a day and only while somebody has the dashboard open. It sends nothing about
 * the user or this installation, not even its version. UPDATE_CHECK=off turns it off. Without an answer there is no update, and no error.
 */
export function updateChecker({ fetch = globalThis.fetch, env = process.env, now = Date.now, current = VERSION } = {}) {
  let known: Update | null = null
  let nextAt = 0
  let asking: Promise<void> | null = null
  const ask = async () => {
    // Soon again if it fails, because the computer may only be offline.
    nextAt = now() + HOUR
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'superbrain' }, signal: AbortSignal.timeout(5_000),
      })
      // 404: there is no release yet.
      if (!res.ok && res.status !== 404) return
      const tag = res.ok ? ((await res.json()) as { tag_name?: unknown }).tag_name : null
      nextAt = now() + 12 * HOUR
      // The link is made here, so that no answer can lead somewhere else.
      known = typeof tag === 'string' && isNewer(tag, current) ? { version: tag.replace(/^v/, ''), url: `https://github.com/${REPO}/releases/tag/${tag}` } : null
    } catch {
      // Offline, or GitHub is down.
    }
  }
  return async () => {
    if (env.UPDATE_CHECK === 'off') return null
    if (now() >= nextAt) asking ??= ask().finally(() => (asking = null))
    await asking
    return known
  }
}

/** Only for the dashboard, like the MCP page */
export const updateTypes = /* GraphQL */ `
  type Update {
    version: String!
    "What is new in it"
    url: String!
  }
  extend type Query {
    "The version that runs here"
    version: String!
    "A newer release, if there is one. Asks GitHub at most twice a day, unless UPDATE_CHECK=off."
    update: Update
  }
`

export const updateResolvers = (check = updateChecker()) => ({ Query: { version: () => VERSION, update: () => check() } })
