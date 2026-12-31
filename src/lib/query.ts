import { useEffect, useState } from 'react'
import { gql } from '@/lib/api'
import { useBrain } from '@/store'

export type Query<T> = {
  /** The last answer. Stays while the next one loads, so the page doesn't jump, and when asking the same again fails. */
  data: T | null
  /** It is the answer to an earlier question. */
  stale: boolean
  /** Why the last try failed. There can be data as well, from the one before. */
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

/** The latest answers, so that a page you come back to is there at once, while it asks again. Any edit empties it. */
const known = { version: 0, answers: new Map<string, unknown>() }
const MAX_KNOWN = 40
const answersAt = (version: number) => {
  if (known.version !== version) Object.assign(known, { version, answers: new Map() })
  return known.answers
}
function remember(version: number, id: string, data: unknown) {
  // Asked before an edit and answered after it, so it may be wrong.
  if (version !== useBrain.getState().version) return
  const answers = answersAt(version)
  answers.delete(id)
  answers.set(id, data)
  if (answers.size > MAX_KNOWN) answers.delete(answers.keys().next().value!)
}

/** Asks again when the variables change, after any edit, and every `everyMs` if given. Null asks nothing. For `alone`, see gql. */
export function useQuery<T>(query: string | null, variables: Record<string, unknown> = {}, everyMs?: number, alone = false): Query<T> {
  const version = useBrain((s) => s.version)
  const asked = JSON.stringify(variables)
  // Two questions can have the same variables.
  const key = query + asked
  const [answer, setAnswer] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null })

  useEffect(() => {
    if (query === null) return
    let current = true
    const ask = () =>
      gql<T>(query, JSON.parse(asked), alone).then(
        (data) => {
          remember(version, key, data)
          if (current) setAnswer({ key, data, error: null })
        },
        (err) => {
          if (!current) return
          const error = err instanceof Error ? err.message : String(err)
          // What is on screen stays, or one failed refresh would throw away what is typed in it.
          setAnswer((last) => ({ key, data: last.key === key ? last.data : ((answersAt(version).get(key) as T | undefined) ?? null), error }))
        },
      )
    void ask()
    const timer = everyMs ? setInterval(() => document.hidden || void ask(), everyMs) : undefined
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [query, asked, key, version, everyMs, alone])

  if (query === null) return { data: null, stale: false, error: null }
  if (answer.key !== key) {
    const before = answersAt(version).get(key) as T | undefined
    if (before) return { data: before, stale: false, error: null }
  }
  return { data: answer.data, stale: answer.key !== key, error: answer.error }
}
