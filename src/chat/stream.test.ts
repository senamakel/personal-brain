import { expect, test } from 'vitest'
import { addTo, peopleIn, readEvents, type Part, type StreamEvent } from './stream'

test('events are read whole, wherever the network cuts them', async () => {
  const events: StreamEvent[] = [{ type: 'text', text: 'Zoë\n' }, { type: 'text', text: 'and more' }]
  const bytes = new TextEncoder().encode(events.map((e) => `${JSON.stringify(e)}\n`).join(''))
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const byte of bytes) c.enqueue(new Uint8Array([byte]))
      c.close()
    },
  })
  const read: StreamEvent[] = []
  for await (const event of readEvents(body)) read.push(event)
  expect(read).toEqual(events)
})

test('text grows, and a finished lookup takes the place of the running one', () => {
  const running: Part = { type: 'tool', id: 'a', summary: 'Searched', running: true }
  const found: Part = { type: 'tool', id: 'a', summary: 'Searched, 3 found' }
  const events = [{ type: 'part', part: running }, { type: 'part', part: found }, { type: 'text', text: 'Three' }, { type: 'text', text: ' people' }] as const
  expect(events.reduce<Part[]>(addTo, [])).toEqual([found, { type: 'text', text: 'Three people' }])
})

test('the people of an answer are those it links to', () => {
  expect(peopleIn([{ type: 'text', text: '[Ada](person:12), [this](message:9-7), [Ada](person:12) and [x](https://a.example/person:3)' }])).toEqual(['12', '7'])
})
