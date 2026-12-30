import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  gql,
  type Connection,
  type FactWithPerson,
  type Insight,
  type MessageHit,
  type Note,
  type Person,
  type PersonDetail,
  type Props,
  type Scope,
  type Taggable,
} from '@/lib/api'
import { fromSource, matchPeople, WORLD, type Network, type TagIndex } from '@/lib/filter'
import type { SignalKind } from '@/lib/signals'
import { tagsOf } from '@/lib/tags'

type BrainState = Network & {
  /** Each person's tags. Not on the people themselves, so tagging one doesn't lay the 3D view out again. */
  tags: TagIndex
  scopes: Scope[]
  /** A source, WORLD, or null for everything */
  scope: string | null
  notes: Note[]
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
  setScope: (scope: string | null) => void
  // These resolve to whether it worked. If not, `error` says why.
  addNote: (kind: string, title: string, tags: string[]) => Promise<boolean>
  updateNote: (id: string, input: Partial<Pick<Note, 'title' | 'body' | 'done'>>, addTags?: string[]) => Promise<boolean>
  deleteNote: (id: string) => Promise<boolean>
  /** `change` gets the current properties and returns the keys to set, null to remove one. */
  editProps: (on: Taggable, id: string, change: (props: Props) => Props) => Promise<boolean>
}

const LEADS = 'id kind value person { id name }'
const INSIGHTS = 'id title body score people { id name }'
const NOTE = 'id kind title body done props'
/** The most the API returns at once */
const LIMIT = 500

const addMissing = <T extends { id: string }>(items: T[], more: T[]) => [
  ...new Map([...items, ...more].map((item) => [item.id, item])).values(),
]

export const useBrain = create<BrainState>()(persist((set, get) => {
  const fail = (err: unknown) => set({ error: err instanceof Error ? err.message : String(err) })

  // One write at a time: tags are saved as a whole list, so two at once could undo each other.
  let writes: Promise<unknown> = Promise.resolve()
  const write = (run: () => Promise<void>) => {
    const done = writes.then(run).then(
      () => {
        set({ error: null })
        return true
      },
      (err) => {
        fail(err)
        return false
      },
    )
    writes = done
    return done
  }

  const saveProps = async (on: Taggable, id: string, change: (props: Props) => Props) => {
    const { selected, notes } = get()
    const now = on === 'NOTE' ? notes.find((n) => n.id === id)?.props : selected?.id === id ? selected.props : undefined
    if (!now) return
    const { setProps: props } = await gql<{ setProps: Props }>(
      'mutation ($on: Taggable!, $id: ID!, $props: Props!) { setProps(on: $on, id: $id, props: $props) }',
      { on, id, props: change(now) },
    )
    if (on === 'NOTE') return set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, props } : n)) }))
    set((s) => ({
      tags: new Map(s.tags).set(id, tagsOf(props)),
      selected: s.selected?.id === id ? { ...s.selected, props } : s.selected,
    }))
  }

  return {
    people: [],
    connections: [],
    insights: [],
    leads: [],
    tags: new Map(),
    scopes: [],
    scope: null,
    notes: [],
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
          graph: { people: (Person & { tags: string[] })[]; connections: Connection[] }
          insights: Insight[]
          facts: FactWithPerson[]
          scopes: Scope[]
          notes: Note[]
        }>(`{
          graph {
            people { id name company role source isMe tags }
            connections { id source target strength }
          }
          insights(limit: ${LIMIT}) { ${INSIGHTS} }
          facts(kinds: ["need", "offer", "plan"], limit: ${LIMIT}) { ${LEADS} }
          scopes { name people }
          notes { ${NOTE} }
        }`)
        const { scopes, notes, insights, facts: leads } = data
        set((s) => ({
          people: data.graph.people.map(({ tags: _, ...p }) => p),
          connections: data.graph.connections,
          tags: new Map(data.graph.people.map((p) => [p.id, p.tags])),
          insights,
          leads,
          scopes,
          notes,
          // The remembered source may be gone.
          scope: s.scope === WORLD || scopes.some((x) => x.name === s.scope) ? s.scope : null,
          loaded: true,
          error: null,
        }))
        if (insights.length < LIMIT && leads.length < LIMIT) return
        // A busy source can fill the lists by itself, so ask for what the others have too.
        await Promise.all(
          scopes.map(async ({ name }) => {
            const more = await gql<{ insights: Insight[]; facts: FactWithPerson[] }>(
              `query ($scope: String) {
                insights(scope: $scope, limit: ${LIMIT}) { ${INSIGHTS} }
                facts(scope: $scope, kinds: ["need", "offer", "plan"], limit: ${LIMIT}) { ${LEADS} }
              }`,
              { scope: name },
            )
            set((s) => ({ insights: addMissing(s.insights, more.insights), leads: addMissing(s.leads, more.facts) }))
          }),
        )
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
              id name company role email source isMe notes props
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

    setScope: (scope) => {
      set({ scope, selectedId: null, alsoLit: [], selected: null, signal: null })
      // A search carries over to another source, but would hide the notes in "My world".
      void get().setSearch(scope === WORLD ? '' : get().search)
    },

    addNote: (kind, title, tags) =>
      write(async () => {
        const { addNote } = await gql<{ addNote: Note }>(
          `mutation ($input: NoteInput!, $props: Props) { addNote(input: $input, props: $props) { ${NOTE} } }`,
          { input: { scope: WORLD, kind, title }, props: tags.length ? { tags } : {} },
        )
        set((s) => ({ notes: [...s.notes, addNote] }))
      }),

    updateNote: (id, input, addTags = []) =>
      write(async () => {
        // Tags first: a new #private has to be there before the text it protects.
        if (addTags.length) await saveProps('NOTE', id, (props) => ({ tags: [...tagsOf(props), ...addTags] }))
        const { updateNote } = await gql<{ updateNote: Note }>(
          `mutation ($id: ID!, $input: NoteInput!) { updateNote(id: $id, input: $input) { ${NOTE} } }`,
          { id, input },
        )
        set((s) => ({ notes: s.notes.map((n) => (n.id === id ? updateNote : n)) }))
      }),

    deleteNote: (id) =>
      write(async () => {
        await gql('mutation ($id: ID!) { deleteNote(id: $id) }', { id })
        set((s) => ({ notes: s.notes.filter((n) => n.id !== id) }))
      }),

    editProps: (on, id, change) => write(() => saveProps(on, id, change)),

    setSearch: async (search) => {
      set({ search })
      // Tags are on people, not messages.
      if (!search.trim() || search.trim().startsWith('#')) return set({ hits: [] })
      const { scope } = get()
      try {
        const { searchMessages } = await gql<{ searchMessages: MessageHit[] }>(
          `query ($q: String!, $scope: String) {
            searchMessages(query: $q, scope: $scope, limit: 20) { id channel fromMe body sentAt person { id name } }
          }`,
          { q: search, scope: scope === WORLD ? null : scope },
        )
        if (get().search === search && get().scope === scope) set({ hits: searchMessages, error: null })
      } catch (err) {
        fail(err)
      }
    },
  }
}, { name: 'personal-brain', partialize: ({ scope }) => ({ scope }) }))

/** What the chosen scope shows. Remembers the last answer, so everyone who asks shares one copy. */
export const inScope = (() => {
  let from: BrainState | undefined
  let result: Network
  return (s: BrainState): Network => {
    const same =
      from && (['people', 'connections', 'insights', 'leads', 'scope'] as const).every((key) => from![key] === s[key])
    if (!same) result = s.scope && s.scope !== WORLD ? fromSource(s, s.scope) : s
    from = s
    return result
  }
})()

/** The people to light up in the 3D view, or null for everyone. */
export function useFocus(): Set<string> | null {
  const { people, connections, leads } = useBrain(inScope)
  const { tags, hits, search, signal, selectedId, alsoLit } = useBrain()
  // On its own, so that editing tags doesn't redraw everyone unless there is a search to update.
  const found = useMemo(
    () => (search.trim() ? [...matchPeople(people, search, tags).map((p) => p.id), ...hits.map((m) => m.person.id)] : null),
    [people, search, tags, hits],
  )
  return useMemo(() => {
    if (found) return new Set(found)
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
  }, [found, people, connections, leads, signal, selectedId, alsoLit])
}
