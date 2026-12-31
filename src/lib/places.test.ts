// @vitest-environment node
import { expect, test } from 'vitest'
import { EVERY_TAB, placeOf, PLACES, titleOf } from '@/lib/places'

test('every address from before the redesign still has a page', () => {
  for (const path of ['', 'chat', 'insights', 'people', 'groups', 'signals', 'world', 'notes', 'sources', 'pipelines', 'usage', 'mcp', 'settings', 'appearance', 'docs']) expect(placeOf(path).tab.path, path).toBe(path)
})
test('no address and no name is there twice', () => {
  expect(new Set(EVERY_TAB.map((t) => t.path)).size).toBe(EVERY_TAB.length)
  expect(new Set(PLACES.map((p) => p.name)).size).toBe(PLACES.length)
})
test('an unknown address shows Today', () => expect(placeOf('nowhere').place.name).toBe('Today'))
test('the menu stays short, with what you come for on top', () => {
  expect(PLACES.filter((p) => !p.below).length).toBeLessThanOrEqual(5)
  expect(PLACES.filter((p) => p.below).length).toBeLessThanOrEqual(3)
  expect(PLACES.map((p) => Boolean(p.below))).toEqual([...PLACES.map((p) => Boolean(p.below))].sort())
})
test('titles name the tab and its place', () => {
  expect(titleOf('')).toBe('Superbrain')
  expect(titleOf('groups')).toBe('Groups, People | Superbrain')
  expect(titleOf('chat')).toBe('Ask | Superbrain')
})
