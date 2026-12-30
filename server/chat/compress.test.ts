import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages'
import { expect, test } from 'vitest'
import { compress, squeeze } from './compress.ts'

const result = (id: string, n: number) => new ToolMessage({ tool_call_id: id, content: JSON.stringify({ total: n, people: Array.from({ length: n }, (_, i) => ({ person_id: i, text: 'word '.repeat(200) })) }) })
const call = (id: string) => new AIMessage({ content: '', tool_calls: [{ id, name: 'x', args: {} }] })
const talk = () => [new HumanMessage('Hi'), call('a'), result('a', 30), call('b'), result('b', 30)]
const size = (m: { content: unknown }) => String(m.content).length

test('small conversations stay as they are', () => {
  const messages = talk()
  expect(compress(messages, 1e6)).toEqual(messages)
})

test('only earlier results get shorter, and keep their totals and ids', () => {
  const messages = talk()
  const before = messages.map(size)
  const out = compress(messages, 40_000)
  expect(size(out[2])).toBeLessThan(before[2] / 5)
  expect(out[4]).toBe(messages[4])
  expect(messages.map(size)).toEqual(before)
  const { result: kept } = JSON.parse(String(out[2].content))
  expect(kept.total).toBe(30)
  expect(kept.people[3].person_id).toBe(3)
  expect((out[2] as ToolMessage).tool_call_id).toBe('a')
})

test('it shortens no more than it has to', () => {
  const out = compress(talk(), 48_000)
  expect(JSON.parse(String(out[2].content)).result.people).toHaveLength(30)
})

test('results that are not JSON are left alone', () => {
  const odd = [new HumanMessage('Hi'), call('a'), new ToolMessage({ tool_call_id: 'a', content: 'x'.repeat(5_000) }), call('b'), result('b', 1)]
  expect(size(compress(odd, 10)[2])).toBe(5_000)
})

test('what says nothing is dropped, what does stays', () => {
  expect(squeeze({ a: null, b: '', c: 0, d: false, e: [], f: [{ g: null, h: 1 }] })).toEqual({ c: 0, d: false, e: [], f: [{ h: 1 }] })
})
