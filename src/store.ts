import { useMemo } from 'react'
import { create } from 'zustand'
import {
  gql,
  type Connection,
  type FactWithPerson,
  type Insight,
  type MessageHit,
  type Person,
  type PersonDetail,
} from '@/lib/api'
import type { SignalKind } from '@/lib/signals'

type BrainState = {
  people: Person[]
  connections: Connection[]
  insights: Insight[]
  leads: FactWithPerson[]
  /** Show only this kind of lead */
  signal: SignalKind | null
  loaded: boolean
  selectedId: string | null
  /** Others to light up with the selected person, such as the other half of a match */
  alsoLit: string[]
  selected: PersonDetail | null
  search: string
  hits: MessageHit[]
  error: string | null
  load: () => Promise<void>
  select: (id: string | null, alsoLit?: string[]) => Promise<void>
  setSearch: (search: string) => Promise<void>
  setSignal: (signal: SignalKind | null) => void
}

export const useBrain = create<BrainState>((set, get) => {
  const fail = (err: unknown) => set({ error: err instanceof Error ? err.message : String(err) })

  return {
    people: [],
    connections: [],
    insights: [],
    leads: [],
    signal: null,
    loaded: false,
    selectedId: null,
    alsoLit: [],
    selected: null,
    search: '',
    hits: [],
    error: null,

    load: async () => {
      try {
        const data = await gql<{
          graph: { people: Person[]; connections: Connection[] }
          insights: Insight[]
          facts: FactWithPerson[]
        }>(`{
          graph {
            people { id name company role source isMe }
            connections { id source target strength }
          }
          insights { id title body score people { id name } }
          facts(kinds: ["need", "offer", "plan"], limit: 500) { id kind value person { id name } }
        }`)
        set({ ...data.graph, insights: data.insights, leads: data.facts, loaded: true, error: null })
      } catch (err) {
        fail(err)
      }
    },

    select: async (id, alsoLit = []) => {
      set({ selectedId: id, alsoLit, selected: null })
      if (!id) return
      try {
        const { person } = await gql<{ person: PersonDetail | null }>(
          `query ($id: ID!) {
            person(id: $id) {
              id name company role email source isMe notes
              facts { id kind value }
              messages { id channel fromMe body sentAt }
            }
          }`,
          { id },
        )
        // Ignore the response if something else was selected meanwhile.
        if (get().selectedId === id) set({ selected: person, error: null })
      } catch (err) {
        fail(err)
      }
    },

    setSignal: (signal) => set({ signal }),

    setSearch: async (search) => {
      set({ search })
      if (!search.trim()) return set({ hits: [] })
      try {
        const { searchMessages } = await gql<{ searchMessages: MessageHit[] }>(
          `query ($q: String!) {
            searchMessages(query: $q, limit: 20) { id channel fromMe body sentAt person { id name } }
          }`,
          { q: search },
        )
        if (get().search === search) set({ hits: searchMessages, error: null })
      } catch (err) {
        fail(err)
      }
    },
  }
})

export function matchPeople(people: Person[], search: string) {
  const term = search.trim().toLowerCase()
  return people.filter((p) => [p.name, p.company, p.role].some((field) => field?.toLowerCase().includes(term)))
}

/** The people to light up in the 3D view, or null for everyone. */
export function useFocus(): Set<string> | null {
  const { people, connections, leads, hits, search, signal, selectedId, alsoLit } = useBrain()
  return useMemo(() => {
    if (search.trim()) return new Set([...matchPeople(people, search).map((p) => p.id), ...hits.map((m) => m.person.id)])
    if (selectedId) {
      const ids = new Set([selectedId, ...alsoLit])
      for (const c of connections) {
        if (c.source === selectedId) ids.add(c.target)
        if (c.target === selectedId) ids.add(c.source)
      }
      return ids
    }
    if (signal) {
      const ids = new Set(leads.filter((l) => l.kind === signal).map((l) => l.person.id))
      for (const p of people) if (p.isMe) ids.add(p.id)
      return ids
    }
    return null
  }, [people, connections, leads, hits, search, signal, selectedId, alsoLit])
}
