import { useMemo, useSyncExternalStore } from 'react'

/** "#/people?tag=vip&person=12" -> path "people" and its parameters. A person or group opens in a drawer over any page. */
type Changes = Record<string, string | number | null>

const parse = (hash: string) => {
  const [path, query = ''] = hash.replace(/^#?\/?/, '').split('?')
  return { path, params: new URLSearchParams(query) }
}

export function hrefTo(path: string, params: Changes | URLSearchParams = {}) {
  const query =
    params instanceof URLSearchParams
      ? params
      : new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === null || v === '' ? [] : [[k, String(v)]])))
  return `#/${path}${query.size ? `?${query}` : ''}`
}

const subscribe = (onChange: () => void) => {
  addEventListener('hashchange', onChange)
  return () => removeEventListener('hashchange', onChange)
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return useMemo(() => parse(hash), [hash])
}

/** The current address with some parameters changed. null or '' removes one. */
export function hrefWith(changes: Changes) {
  const { path, params } = parse(location.hash)
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === '') params.delete(key)
    else params.set(key, String(value))
  }
  return hrefTo(path, params)
}

/** `replace` keeps typing in a filter from filling up the history. */
export function setParams(changes: Changes, replace = false) {
  const href = hrefWith(changes)
  if (href === (location.hash || '#/')) return
  if (!replace) return void (location.hash = href)
  history.replaceState(null, '', href)
  dispatchEvent(new Event('hashchange'))
}

// One drawer at a time.
export const openPerson = (id: string | null) => setParams({ person: id, group: null })
export const openGroup = (id: string | null) => setParams({ group: id, person: null })
