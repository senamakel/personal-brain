import { useEffect, useState } from 'react'
import { gql } from '@/lib/api'
import { useBrain } from '@/store'

export type Query<T> = {
  /** The last answer. Stays while the next one loads, so the page doesn't jump. */
  data: T | null
  stale: boolean
  error: string | null
}

/** The value once it has stayed the same for a while, so that not every key press is a question. */
export function useSettled<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** Asks again when the variables change, after any edit, and every `everyMs` if given. Null asks nothing. */
export function useQuery<T>(query: string | null, variables: Record<string, unknown> = {}, everyMs?: number): Query<T> {
  const version = useBrain((s) => s.version)
  const key = JSON.stringify(variables)
  const [answer, setAnswer] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null })

  useEffect(() => {
    if (query === null) return
    let current = true
    const ask = () =>
      gql<T>(query, JSON.parse(key)).then(
        (data) => current && setAnswer({ key, data, error: null }),
        (err) => current && setAnswer({ key, data: null, error: err instanceof Error ? err.message : String(err) }),
      )
    void ask()
    const timer = everyMs ? setInterval(() => document.hidden || void ask(), everyMs) : undefined
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [query, key, version, everyMs])

  if (query === null) return { data: null, stale: false, error: null }
  return { data: answer.data, stale: answer.key !== key, error: answer.error }
}
