import type { IncomingMessage } from 'node:http'

/** This computer, or a name inside Docker Compose such as "api". A public website always has a dot in its name. */
const isLocal = (host: string) => /^(?:127\.0\.0\.1|\[::1\]|[a-z0-9-]+)(?::\d+)?$/i.test(host)

/**
 * Whether another website is behind a request. There is no sign-in, so this is what keeps a page you happen to
 * visit from using the API through your browser. Programs such as curl send none of these headers and are let through.
 */
export function isCrossSite({ method, headers }: Pick<IncomingMessage, 'method' | 'headers'>) {
  // A website can point its own name at 127.0.0.1, and would then count as the same site.
  if (headers.host && !isLocal(headers.host)) return true
  if (method === 'GET' || method === 'HEAD') return false // these change nothing, and without CORS can't be read
  const site = headers['sec-fetch-site']
  // Another port on localhost is "same-site", and is some other program.
  if (site !== undefined) return site !== 'same-origin'
  const { origin } = headers
  return origin !== undefined && !(URL.canParse(origin) && isLocal(new URL(origin).host))
}
