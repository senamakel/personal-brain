// @vitest-environment jsdom
import { api, later, pause } from '@/test/dom'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { useBrain } from '@/store'

const note = (id: string, more = {}) => ({ id, kind: 'task', title: `Note ${id}`, body: '', done: false, props: {}, ...more })
const start = useBrain.getState()
const brain = () => useBrain.getState()
beforeEach(() => useBrain.setState({ ...start, notes: [note('1')], version: 0 }, true))

describe('writes', () => {
  test('go one at a time, so two tags added at once are both kept', async () => {
    let stored: string[] = []
    api.reply = async ({ query, variables: { props } }) => {
      if (!query.includes('setProps')) return { graph: { topics: [] } }
      await new Promise((r) => setTimeout(r, 5))
      if (props.tags) stored = props.tags
      return { setProps: { tags: stored } }
    }
    const add = (tag: string) => brain().editProps('PERSON', '7', (now) => ({ tags: [...((now.tags as string[]) ?? []), tag] }))
    expect(await Promise.all([add('a'), add('b')])).toEqual([true, true])
    expect(stored).toEqual(['a', 'b'])
    expect(brain().tags.get('7')).toEqual(['a', 'b'])
    expect(brain().version).toBe(2)
  })

  test('one that fails says why, changes nothing, and does not hold up the next', async () => {
    api.reply = ({ query }) => (query.includes('deleteNote') ? new Error('Not now') : { updateNote: note('1', { done: true }) })
    expect(await brain().deleteNote('1')).toBe(false)
    expect(brain()).toMatchObject({ error: 'Not now', version: 0, notes: [note('1')] })
    expect(await brain().updateNote('1', { done: true })).toBe(true)
    expect(brain()).toMatchObject({ error: null, notes: [{ done: true }] })
  })

  test('#private is stored before the text that it protects', async () => {
    api.reply = ({ query }) => (query.includes('setProps') ? { setProps: {} } : { updateNote: note('1', { title: 'Doctor' }) })
    await brain().updateNote('1', { title: 'Doctor' }, ['private'])
    expect(api.asked.map((a) => a.query.match(/setProps|updateNote/)![0])).toEqual(['setProps', 'setProps', 'updateNote'])
    expect(api.sent('setProps').at(-1)).toMatchObject({ props: { tags: ['private'] } })
  })

  test('a new note goes out together with its tags', async () => {
    api.reply = () => ({ addNote: note('2') })
    await brain().addNote('task', 'Doctor', ['private'])
    expect(api.asked).toHaveLength(1)
    expect(api.asked[0].variables).toEqual({ input: { kind: 'task', title: 'Doctor' }, props: { tags: ['private'] } })
  })

  test('tags that were saved count as saved, even if the constellations can not be read again', async () => {
    api.reply = ({ query }) => (query.includes('topics') ? new Error('Busy') : { setProps: { tags: ['vip'] } })
    expect(await brain().editProps('PERSON', '7', () => ({ tags: ['vip'] }))).toBe(true)
    expect(brain().error).toBeNull()
  })
})

describe('loading', () => {
  test('a source that is gone is no longer chosen', async () => {
    useBrain.setState({ scope: 'telegram' })
    api.reply = () => ({ scopes: [{ name: 'linkedin', people: 1 }], notes: [] })
    await brain().load()
    expect(brain().scope).toBeNull()
  })

  test('an answer from before an edit does not take the edit back', async () => {
    const old = later()
    api.reply = ({ query }) => (query.includes('addNote') ? { addNote: note('2') } : api.asked.length === 1 ? old.promise : { scopes: [], notes: [note('1'), note('2')] })
    const loading = brain().load()
    await pause()
    await brain().addNote('task', 'Note 2', [])
    old.resolve({ scopes: [], notes: [note('1')] })
    await loading
    expect(brain().notes.map((n) => n.id)).toEqual(['1', '2'])
  })

  const graph = (...ids: string[]) => ({ graph: { people: ids.map((id) => ({ id, name: id, tags: ['t'], isMe: false, messageCount: 1 })), connections: [], topics: [] } })
  test('the galaxy is loaded once, and again when asked', async () => {
    api.reply = () => graph('1')
    await Promise.all([brain().loadGraph(), brain().loadGraph()])
    await brain().loadGraph()
    expect(api.asked).toHaveLength(1)
    api.reply = () => graph('1', '2')
    await brain().loadGraph(true)
    expect(brain().people.map((p) => p.id)).toEqual(['1', '2'])
    expect(brain().tags.get('2')).toEqual(['t'])
  })

  test('"Try again" also brings back a galaxy that did not load, but does not ask for one that nobody wanted', async () => {
    // Freshly opened, so nobody has been on the overview yet.
    vi.resetModules()
    const { useBrain } = await import('@/store')
    const brain = () => useBrain.getState()
    brain().retry()
    await pause()
    expect(api.sent('graph')).toHaveLength(0)
    api.down = true
    await brain().loadGraph()
    expect(brain()).toMatchObject({ graphLoaded: false, error: expect.stringMatching(/unavailable/) })
    api.down = false
    api.reply = ({ query }) => (query.includes('graph') ? graph('1') : { scopes: [], notes: [] })
    brain().retry()
    await pause()
    expect(brain()).toMatchObject({ graphLoaded: true, error: null })
  })
})
