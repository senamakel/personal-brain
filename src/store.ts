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

type BrainState = {
  people: Person[]
  connections: Connection[]
  insights: Insight[]
  leads: FactWithPerson[]
  selectedId: string | null
  selected: PersonDetail | null
  search: string
  hits: MessageHit[]
  error: string | null
  load: () => Promise<void>
  select: (id: string | null) => Promise<void>
  setSearch: (search: string) => Promise<void>
}

export const useBrain = create<BrainState>((set, get) => {
  const fail = (err: unknown) => set({ error: err instanceof Error ? err.message : String(err) })

  return {
    people: [],
    connections: [],
    insights: [],
    leads: [],
    selectedId: null,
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
            people { id name company role source }
            connections { id source target strength }
          }
          insights { id title body score person { id name } }
          facts(kinds: ["need", "offer", "plan"], limit: 30) { id kind value person { id name } }
        }`)
        set({ ...data.graph, insights: data.insights, leads: data.facts, error: null })
      } catch (err) {
        fail(err)
      }
    },

    select: async (id) => {
      set({ selectedId: id, selected: null })
      if (!id) return
      try {
        const { person } = await gql<{ person: PersonDetail | null }>(
          `query ($id: ID!) {
            person(id: $id) {
              id name company role email source notes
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
