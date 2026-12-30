import { expect, test } from 'vitest'
import { BUBBLES, clean, DEFAULTS } from './appearance'

test('only known looks are taken over, and the rest is the default', () => {
  expect(clean({ bubble: 'pink', text: 'huge', motion: 'off', toString: 'x' })).toEqual({ ...DEFAULTS, bubble: 'pink', motion: 'off' })
  for (const nothing of [null, undefined, [], 'x']) expect(clean(nothing)).toEqual(DEFAULTS)
})

test('white text can be read on every bubble', () => {
  for (const [name, hex] of Object.entries(BUBBLES)) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05), name).toBeGreaterThan(4.5)
  }
})
