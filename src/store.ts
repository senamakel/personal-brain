import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { gql, type Connection, type GraphPerson, type MessageHit, type Note, type Props, type Scope, type Taggable, type Topic } from '@/lib/api'
import { useChatPanel } from '@/chat/state'
import { fromSource, matchPeople, type Network, type TagIndex } from '@/lib/filter'
import { setParams, useRoute } from '@/lib/router'
import { tagsOf } from '@/lib/tags'

type BrainState = Network & {
  graphLoaded: boolean
  topics: Topic[]
  /** Each person's tags. Not on the people themselves, so tagging one doesn't lay the 3D view out again. */
  tags: TagIndex
  scopes: Scope[]
  /** The source to show, or null for everything */
  scope: string | null
  notes: Note[]
  /** What is typed in the search at the top, and the messages it found */
  search: string
  hits: MessageHit[]
  /** Goes up after every edit, so whatever is on screen asks again */
  version: number
  error: string | null
  load: () => Promise<void>
  /** Everybody for the 3D view. Only once, because it is a lot, unless `again`. */
  loadGraph: (again?: boolean) => Promise<void>
  retry: () => void
  setScope: (scope: string | null) => void
  // These resolve to whether it worked. If not, `error` says why.
  addNote: (kind: string, title: string, tags: string[]) => Promise<boolean>
  updateNote: (id: string, input: Partial<Pick<Note, 'title' | 'body' | 'done'>>, addTags?: string[]) => Promise<boolean>
  deleteNote: (id: string) => Promise<boolean>
  /** Copies a note from another app to My world. Unless `shared`, the copy is private too. */
  copyNote: (id: string, shared: boolean) => Promise<boolean>
  /** The name stays through every later import. */
  renamePerson: (id: string, name: string) => Promise<boolean>
  /** `change` gets the current properties and returns the keys to set, null to remove one. */
  editProps: (on: Taggable, id: string, change: (props: Props) => Props) => Promise<boolean>
  /** Sends any other mutation. Its answer, or null if it failed. */
  change: <T>(mutation: string, variables: Record<string, unknown>) => Promise<T | null>
}

const TOPICS = 'topics { name people }'
const NOTE = 'id kind title body done props'

const setProps = async (on: Taggable, id: string, props: Props) => {
  const { setProps } = await gql<{ setProps: Props }>(
    'mutation ($on: Taggable!, $id: ID!, $props: Props!) { setProps(on: $on, id: $id, props: $props) }',
    { on, id, props },
  )
  return setProps
}

export const useBrain = create<BrainState>()(
  persist(
    (set, get) => {
      const fail = (err: unknown) => set({ error: err instanceof Error ? err.message : String(err) })

      // One write at a time: tags are saved as a whole list, so two at once could undo each other.
      let writes: Promise<unknown> = Promise.resolve()
      const write = (run: () => Promise<void>) => {
        const done = writes.then(run).then(
          () => {
            set((s) => ({ error: null, version: s.version + 1 }))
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
        // Changing nothing returns what is there now, which may be newer than what is on screen.
        const props = await setProps(on, id, change(await setProps(on, id, {})))
        if (on === 'NOTE') set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, props } : n)) }))
        if (on === 'PERSON') {
          set((s) => ({ tags: new Map(s.tags).set(id, tagsOf(props)) }))
          // Their "topic" may have changed, which moves them to another constellation.
          // The tags are saved by now, so if this fails it is not a failed edit.
          const topics = await gql<{ graph: { topics: Topic[] } }>(`{ graph { ${TOPICS} } }`).then((d) => d.graph.topics, () => get().topics)
          if (JSON.stringify(topics) !== JSON.stringify(get().topics)) set({ topics })
        }
      }

      /** Somebody opened the 3D view, so "Try again" is about it too. */
      let graphWanted = false

      return {
        people: [],
        connections: [],
        graphLoaded: false,
        topics: [],
        tags: new Map(),
        scopes: [],
        scope: null,
        notes: [],
        search: '',
        hits: [],
        version: 0,
        error: null,

        load: async () => {
          const { version } = get()
          try {
            const { scopes, notes } = await gql<{ scopes: Scope[]; notes: Note[] }>(`{ scopes { name people } notes { ${NOTE} } }`)
            // Asked before an edit and answered after it, so the edit may be missing.
            if (version !== get().version) return await get().load()
            set((s) => ({
              scopes,
              notes,
              // The remembered source may be gone.
              scope: scopes.some((x) => x.name === s.scope) ? s.scope : null,
              error: null,
            }))
          } catch (err) {
            fail(err)
          }
        },

        loadGraph: async (again = false) => {
          graphWanted = true
          if (get().graphLoaded && !again) return
          try {
            const { graph } = await gql<{ graph: { people: (GraphPerson & { tags: string[] })[]; connections: Connection[]; topics: Topic[] } }>(
              `{ graph { people { id name: displayName company role source isMe tags messageCount lastMessageAt talkedTo meetingCount callCount lastContactAt } connections { source target } ${TOPICS} } }`,
              undefined,
              true,
            )
            set({
              people: graph.people.map(({ tags: _, ...p }) => p),
              connections: graph.connections,
              topics: graph.topics,
              tags: new Map(graph.people.map((p) => [p.id, p.tags])),
              graphLoaded: true,
            })
          } catch (err) {
            fail(err)
          }
        },

        retry: () => {
          set((s) => ({ error: null, version: s.version + 1 }))
          void get().load()
          if (graphWanted && !get().graphLoaded) void get().loadGraph()
        },

        setScope: (scope) => {
          set({ scope })
          setParams({ account: null, page: null }, true)
        },

        addNote: (kind, title, tags) =>
          write(async () => {
            const { addNote } = await gql<{ addNote: Note }>(
              `mutation ($input: NoteInput!, $props: Props) { addNote(input: $input, props: $props) { ${NOTE} } }`,
              // Tags in the same request, so a #private note never exists without its tag.
              { input: { kind, title }, props: tags.length ? { tags } : {} },
            )
            set((s) => ({ notes: [...s.notes.filter((n) => n.id !== addNote.id), addNote] }))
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

        copyNote: (id, shared) =>
          write(async () => {
            const { copyNote } = await gql<{ copyNote: Note }>(`mutation ($id: ID!, $shared: Boolean) { copyNote(id: $id, shared: $shared) { ${NOTE} } }`, { id, shared })
            set((s) => ({ notes: [...s.notes.filter((n) => n.id !== copyNote.id), copyNote] }))
          }),

        renamePerson: (id, name) =>
          write(async () => {
            const { renamePerson } = await gql<{ renamePerson: { name: string } }>('mutation ($id: ID!, $name: String!) { renamePerson(id: $id, name: $name) { name } }', { id, name })
            set((s) => ({ people: s.people.map((p) => (p.id === id ? { ...p, name: renamePerson.name } : p)) }))
          }),

        editProps: (on, id, change) => write(() => saveProps(on, id, change)),

        change: async <T,>(mutation: string, variables: Record<string, unknown>) => {
          let data: T | null = null
          await write(async () => void (data = await gql<T>(mutation, variables)))
          return data
        },
      }
    },
    { name: 'personal-brain', partialize: ({ scope }) => ({ scope }) },
  ),
)

/** The people and connections of the chosen source. */
export function useNetwork(): Network {
  const people = useBrain((s) => s.people)
  const connections = useBrain((s) => s.connections)
  const scope = useBrain((s) => s.scope)
  return useMemo(() => (scope ? fromSource({ people, connections }, scope) : { people, connections }), [people, connections, scope])
}

/** The people to light up in the 3D view, or null for everyone. */
export function useFocus({ people, connections }: Network): Set<string> | null {
  const search = useBrain((s) => s.search)
  const hits = useBrain((s) => s.hits)
  const tags = useBrain((s) => s.tags)
  const selectedId = useRoute().params.get('person')
  const mentioned = useChatPanel((s) => s.mentioned)
  // On its own, so that editing tags doesn't redraw everyone unless there is a search to update.
  const found = useMemo(
    () => (search.trim() ? new Set([...matchPeople(people, search, tags).map((p) => p.id), ...hits.map((m) => m.person.id)]) : null),
    [people, search, tags, hits],
  )
  return useMemo(() => {
    if (found) return found
    if (!selectedId) return mentioned.length ? new Set(mentioned) : null
    const ids = new Set([selectedId])
    for (const c of connections) {
      if (c.source === selectedId) ids.add(c.target)
      if (c.target === selectedId) ids.add(c.source)
    }
    return ids
  }, [found, connections, selectedId, mentioned])
}
