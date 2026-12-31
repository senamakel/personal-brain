// For tests that need a page. Import it before anything from the app, which asks for the size of the screen while it loads:
//   // @vitest-environment jsdom
//   import { api, show } from '@/test/dom'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, vi } from 'vitest'

/** What jsdom doesn't have. */
let width = 1280
const wide = (query: string) => width >= Number(query.match(/min-width: ([\d.]+)/)?.[1] ?? Infinity) * (query.includes('rem') ? 16 : 1)
vi.stubGlobal('matchMedia', (query: string) => ({
  get matches() {
    return wide(query)
  },
  addEventListener: () => {},
  removeEventListener: () => {},
}))
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', Watcher)
vi.stubGlobal('IntersectionObserver', Watcher)
Element.prototype.scrollTo = () => {}
Element.prototype.scrollIntoView = () => {}

/** Turns the phone, or makes the window smaller. */
export const resize = (to: number) =>
  act(async () => {
    width = to
    dispatchEvent(new Event('resize'))
  })

type Asked = { query: string; variables: Record<string, any> }
/** Data to answer with, or an Error, or a promise of one of them. Undefined is an empty answer. */
type Reply = (asked: Asked) => unknown

/** Stands in for the server: nothing in a test reaches a real one. */
export const api = {
  /** Every question, in order */
  asked: [] as Asked[],
  reply: (() => undefined) as Reply,
  /** The whole server is gone. */
  down: false,
  /** POST /chat */
  chat: (async () => new Response('', { status: 503 })) as (body: any, signal: AbortSignal) => Promise<Response>,
  /** The variables of every question with this in its text */
  sent: (part: string) => api.asked.filter((a) => a.query.includes(part)).map((a) => a.variables),
}

async function answer({ query, variables = {} }: Partial<Asked> & { query: string }) {
  const asked = { query, variables }
  api.asked.push(asked)
  const data = await api.reply(asked)
  return data instanceof Error ? { errors: [{ message: data.message }] } : { data: data ?? {} }
}

/** A promise to settle by hand, for answers that come late. */
export function later<T = unknown>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

export const pause = (ms = 0) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

/** Renders it and waits for the first answers. */
export async function show(node: ReactNode) {
  const view = render(node)
  await pause()
  return view
}

export const go = async (hash: string) => {
  await act(async () => {
    history.replaceState(null, '', hash)
    dispatchEvent(new Event('hashchange'))
  })
  await pause()
}

beforeEach(() => {
  width = 1280
  Object.assign(api, { asked: [], reply: () => undefined, down: false })
  history.replaceState(null, '', '#/')
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (api.down) return new Response('', { status: 502 })
    const body = JSON.parse(String(init.body))
    if (url === '/chat') return api.chat(body, init.signal!)
    return Response.json(Array.isArray(body) ? await Promise.all(body.map(answer)) : await answer(body))
  })
})
afterEach(cleanup)
