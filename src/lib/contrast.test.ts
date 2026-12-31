// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { BUBBLES } from '@/lib/appearance'
import { SIGNALS } from '@/lib/signals'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
/** The value of a token such as --background. */
const token = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))![1]

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** As WCAG 2 counts it */
const contrast = (a: string, b: string) => {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}
const SURFACES = ['background', 'card', 'popover', 'muted']

test('the measure is right', () => {
  expect(contrast('#ffffff', '#000000')).toBeCloseTo(21)
  expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1)
})

test.each(['foreground', 'muted-foreground', 'color-star'])('%s can be read on every surface', (text) => {
  for (const surface of SURFACES) expect(contrast(token(text), token(surface)), surface).toBeGreaterThanOrEqual(4.5)
})

test('what is on a button, and what you wrote, can be read', () => {
  expect(contrast(token('primary-foreground'), token('primary'))).toBeGreaterThanOrEqual(4.5)
  for (const [name, colour] of Object.entries(BUBBLES)) expect(contrast('#ffffff', colour), name).toBeGreaterThanOrEqual(4.5)
})

test('icons and dots stand out from every surface', () => {
  const colours = [...Object.values(SIGNALS).map((s) => s.color), ...['remove', 'confirm', 'edit', 'again', 'agent'].map((c) => token(`color-${c}`))]
  for (const colour of colours) for (const surface of SURFACES) expect(contrast(colour, token(surface)), `${colour} on ${surface}`).toBeGreaterThanOrEqual(3)
})
