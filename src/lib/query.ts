import { useEffect, useState } from 'react'
import { gql } from '@/lib/api'
import { useBrain } from '@/store'

export type Query<T> = {
  /** The last answer. Stays while the next one loads, so the page doesn't jump. */
  data: T | null
  stale: boolean
  error: string | null
}

/** Asks again when the variables change, after any edit, and every `everyMs` if given. */
export function useQuery<T>(query: string, variables: Record<string, unknown> = {}, everyMs?: number): Query<T> {
  const version = useBrain((s) => s.version)
  const key = JSON.stringify(variables)
  const [answer, setAnswer] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null })

  useEffect(() => {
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

  return { data: answer.data, stale: answer.key !== key, error: answer.error }
}
