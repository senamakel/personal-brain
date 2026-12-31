// @vitest-environment jsdom
import { api } from '@/test/dom'
import { beforeEach, expect, test } from 'vitest'
import { useBrain } from '@/store'
import { setAiPrivate, whereItGoes } from './ai.ts'

beforeEach(() => useBrain.setState({ tags: new Map([['1', ['private', 'x']], ['2', []]]), error: null }))
const reply = (people: object[], tags: object[] = []) => () => ({ setAiPrivate: { changed: people.length, people, tags, sameElsewhere: [] } })

test('the tags on screen are those the server has now', async () => {
  api.reply = reply([{ id: '1', tags: ['x'] }], [{ person: '1', tags: ['private', 'x'] }])
  const change = await setAiPrivate(['1', '2'], false)
  expect(useBrain.getState().tags.get('1')).toEqual(['x'])
  expect(change).toMatchObject({ people: ['1'], tags: [{ person: '1', tags: ['private', 'x'] }] })
  expect(api.asked[0].variables).toEqual({ people: ['1', '2'], on: false, tags: null })
})

test('null if it failed, and the page says why', async () => {
  api.reply = () => new Error('No')
  expect(await setAiPrivate(['1'], true)).toBeNull()
  expect(useBrain.getState().error).toBe('No')
})

test('a service that is neither this computer nor OpenRouter gets a warning', () => {
  const to = (kind: 'local' | 'openrouter' | 'remote') => ({ use: 'Chat', model: 'm', host: 'ai.example', kind })
  expect(whereItGoes([to('local')])).toEqual({ text: 'It goes only to models on this computer.', warning: null })
  expect(whereItGoes([to('openrouter'), to('remote')]).warning).toContain('ai.example')
  expect(whereItGoes([]).text).toContain('nothing can be sent')
})
