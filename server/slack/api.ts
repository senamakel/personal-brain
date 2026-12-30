import { DeviceError } from '../device/snapshot.ts'

const SLACK = 'https://slack.com/api/'
/** Everything this program can ask Slack for, with the requests a minute that Slack allows. All of them only read. */
const PER_MINUTE = {
  'auth.test': 100, 'users.list': 20, 'users.info': 100, 'users.conversations': 50, 'conversations.history': 50, 'conversations.replies': 50, 'conversations.members': 100,
}
export type Method = keyof typeof PER_MINUTE
export const PAGE = 200
const ATTEMPTS = 7

/** Slack said no. The code is one of Slack's own words, such as "missing_scope". */
export class SlackError extends DeviceError {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
/** The token itself is no good, so nothing else will work either. */
const NO_ACCESS = ['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'access_denied', 'ekm_access_denied']

/** Only a token of an app you made yourself. What the Slack app uses to stay signed in is never accepted. */
export function checkToken(token: string) {
  if (/^xox[cds]-/.test(token)) return 'it is from a signed-in Slack app or browser, which this command does not use'
  if (token.startsWith('xoxb-')) return 'it is a bot token. Copy the "User OAuth Token" instead'
  if (token.startsWith('xoxe')) return 'it expires. Make the app from the manifest, which leaves token rotation off'
  if (!/^xoxp-[A-Za-z0-9-]{10,}$/.test(token)) return 'it is not a User OAuth Token, which starts with xoxp-'
}

export type ApiOptions = { /** For tests: another server and a clock that doesn't wait. */ base?: string; sleep?: (ms: number) => Promise<void>; now?: () => number }
export type Api = ReturnType<typeof slackApi>

export function slackApi(token: string, { base = SLACK, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), now = Date.now }: ApiOptions = {}) {
  const next = new Map<Method, number>()
  let requests = 0

  async function call(method: Method, params: Record<string, string | number | undefined> = {}): Promise<any> {
    const body = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])))
    let failures = 0
    for (;;) {
      const wait = (next.get(method) ?? 0) - now()
      if (wait > 0) await sleep(wait)
      next.set(method, now() + 60_000 / PER_MINUTE[method])
      requests++
      let res: Response
      let answer: any
      try {
        // A redirect could take the token somewhere else.
        res = await fetch(new URL(method, base), { method: 'POST', body, headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(60_000) })
        if (res.status === 429 || res.status >= 500) await res.body?.cancel()
        else answer = await res.json()
      } catch {
        if (++failures === ATTEMPTS) throw new SlackError('unreachable', 'Slack can\'t be reached. What was read so far is kept, so run it again later.')
        await sleep(1000 * 2 ** failures)
        continue
      }
      const busy = res.status === 429 || res.status >= 500 || answer?.error === 'ratelimited'
      if (busy) {
        // Being told to wait is normal and can happen any number of times.
        if (res.status >= 500 && ++failures === ATTEMPTS) throw new SlackError('unavailable', 'Slack has problems at the moment. What was read so far is kept, so run it again later.')
        await sleep(res.status >= 500 ? 1000 * 2 ** failures : (Number(res.headers.get('retry-after')) || 30) * 1000 + 250)
        continue
      }
      if (answer?.ok === true) return Object.assign(answer, { scopes: res.headers.get('x-oauth-scopes') ?? undefined })
      const code = /^[a-z_]{1,60}$/.test(answer?.error) ? (answer.error as string) : 'unknown_error'
      if (code === 'missing_scope') throw new SlackError(code, `The Slack app may not do this yet. Add the scope ${/^[a-z:._,]{1,200}$/.test(answer.needed) ? answer.needed : 'from the manifest'}, install it again, and copy the new token.`)
      if (NO_ACCESS.includes(code)) throw new SlackError(code, `Slack doesn't accept this token any more (${code}). Install the app again and copy the new one into .env.`)
      throw new SlackError(code, `Slack answered "${code}" to ${method}.`)
    }
  }

  /** Every page of a list. */
  async function* pages(method: Method, params: Record<string, string | number | undefined> = {}, limit = PAGE): AsyncGenerator<any> {
    let cursor: string | undefined
    do {
      const page = await call(method, { ...params, limit, cursor })
      yield page
      cursor = page.response_metadata?.next_cursor || undefined
    } while (cursor)
  }
  return { call, pages, requests: () => requests }
}

/** For one conversation that can't be read: go on with the others. */
export const isLocal = (err: unknown) => err instanceof SlackError && !NO_ACCESS.includes(err.code) && !['missing_scope', 'unreachable', 'unavailable'].includes(err.code)
