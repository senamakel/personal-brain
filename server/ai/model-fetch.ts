import { AsyncLocalStorage } from 'node:async_hooks'

// The only way out to a model. Extraction, embeddings, the agents and the chat all send their requests through modelFetch,
// and exits.test.ts checks that nothing else in server/ makes requests of its own.

/** Something was taken away from the models while this was at work, so what it holds must not be sent, or stored. */
export class KeptPrivate extends Error {
  constructor() {
    super('Someone or something was just kept away from AI, so this was stopped before sending more')
  }
}

const checks = new AsyncLocalStorage<() => void>()
/** Runs `check` before every request that `run` makes, retries included. It throws if the request may no longer go out. */
export const checkedBy = <T>(check: () => void, run: () => T) => checks.run(check, run)

export type Destination = 'openrouter' | 'local' | 'remote'
const LOCAL = /^(?:localhost|127(?:\.\d+){3}|\[::1\]|0\.0\.0\.0|host\.docker\.internal)$/

/** Who gets the texts: OpenRouter, a model on this computer, or some other computer. By name, so that another spelling of the address changes nothing. */
export function destinationOf(url: string): Destination {
  if (!URL.canParse(url)) return 'remote'
  const { hostname } = new URL(url)
  if (LOCAL.test(hostname)) return 'local'
  return /(?:^|\.)openrouter\.ai\.?$/.test(hostname) ? 'openrouter' : 'remote'
}

/** Null if there is nothing to worry about. */
export const warningAbout = (baseUrl: string) =>
  destinationOf(baseUrl) === 'remote'
    ? `Warning: texts go to ${URL.canParse(baseUrl) ? new URL(baseUrl).host : baseUrl}, which is neither this computer nor OpenRouter. Nobody here can promise that it doesn't keep or train on them.`
    : null

/** Only hosts that keep nothing and don't train on it. Not a setting: whatever the request says, this replaces it. */
const ZERO_RETENTION = { zdr: true, data_collection: 'deny' }

export async function modelFetch(url: string | URL | Request, init: RequestInit = {}) {
  checks.getStore()?.()
  const address = url instanceof Request ? url.url : String(url)
  if (destinationOf(address) !== 'openrouter') return fetch(url, init)
  if (typeof init.body !== 'string') throw new Error('A request to OpenRouter must be JSON text, or its privacy settings could not be added')
  const body = JSON.parse(init.body)
  return fetch(url, { ...init, body: JSON.stringify({ ...body, provider: { ...body.provider, ...ZERO_RETENTION } }) })
}
