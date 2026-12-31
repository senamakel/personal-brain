// @vitest-environment jsdom
import { pause, show } from '@/test/dom'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { GraphPerson } from '@/lib/api'
import { DEFAULTS, useAppearance } from '@/lib/appearance'
import { useBrain } from '@/store'
import Galaxy from './galaxy'
import type { Star } from '@/lib/galaxy'

const calls: string[] = []
let stars: Star[] = []
let under: string | null = null
vi.mock('@/components/galaxy-scene', () => ({
  createScene: () => ({
    controls: {}, project: () => ({ x: 10, y: 10 }), setRunning() {}, resize() {}, visit() {}, dispose() {},
    setGalaxy: (galaxy: { stars: Star[] }, look: (s: Star) => object) => {
      stars = galaxy.stars
      stars.forEach(look)
      calls.push('galaxy')
    },
    setFocus: ({ lit }: { lit: Set<string> | null }) => calls.push(`focus ${lit ? [...lit] : 'all'}`),
    pick: () => stars.find((s) => s.id === under) ?? null,
  }),
}))

const person = (id: string, name: string, isMe = false): GraphPerson => ({ id, name, company: null, role: null, source: isMe ? 'manual' : 'telegram', isMe, messageCount: 3, lastMessageAt: null, lastContactAt: null, meetingCount: 0, callCount: 0, talkedTo: true })
beforeEach(() => {
  calls.length = 0
  useAppearance.setState(DEFAULTS)
  useBrain.setState({ people: [person('0', 'Me', true), person('1', 'Ada'), person('2', 'Ben')], connections: [], topics: [], scopes: [], tags: new Map(), search: 'ada', hits: [] })
})
const galaxy = (kind = 'need') => <Galaxy leads={LEADS[kind]} intros={NONE} notes={NONE} />
const NONE: never[] = []
const LEADS = Object.fromEntries(['need', 'offer', 'plan'].map((kind) => [kind, [{ id: '9', kind, value: 'x', saidAt: null, person: { id: '1', name: 'Ada' } }]]))

test('whoever is searched for stays lit when the colours change', async () => {
  await show(galaxy())
  expect(calls).toEqual(['galaxy', 'focus 1'])
  await act(async () => useAppearance.setState({ galaxy: 'white' }))
  expect(calls).toEqual(['galaxy', 'focus 1', 'galaxy', 'focus 1'])
})

test.each([['need', 'needs something'], ['offer', 'offers something'], ['plan', 'plans something']])('pointing at a star with a %s says so, not only its colour', async (kind, words) => {
  const { container } = await show(galaxy(kind))
  const hover = async (id: string) => {
    under = id
    fireEvent.pointerMove(container.querySelector('canvas')!, { pointerType: 'mouse', buttons: 0 })
    await pause()
    return document.querySelector('p')!.textContent
  }
  expect(await hover('1')).toBe(`Ada${words}, no messages`)
  expect(await hover('2')).toBe('Benno messages')
  expect(screen.queryByText('Me')).toBeNull()
})
