// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { BUBBLES, THEMES } from '@/lib/appearance'
import { SIGNALS } from '@/lib/signals'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
/** The value of a token such as --background, in one theme if it differs. */
const token = (name: string, theme?: string) => (theme ? css.split(`[data-theme="${theme}"] {`)[1].split('}')[0] : css).match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))![1]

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

describe.each(Object.keys(THEMES))('in the theme %s', (theme) => {
  test.each(['foreground', 'muted-foreground', 'star'])('%s can be read on every surface', (text) => {
    for (const surface of SURFACES) expect(contrast(token(text, theme), token(surface, theme)), surface).toBeGreaterThanOrEqual(4.5)
  })

  test('icons, dots and errors stand out from every surface', () => {
    const colours = [...Object.values(SIGNALS).map((s) => s.color), token('destructive'), ...['remove', 'confirm', 'edit', 'again', 'agent'].map((c) => token(`color-${c}`))]
    for (const colour of colours) for (const surface of SURFACES) expect(contrast(colour, token(surface, theme)), `${colour} on ${surface}`).toBeGreaterThanOrEqual(3)
  })

  test('what you received can be seen in a chart, and told from its surface', () => expect(contrast(token('received', theme), token('card', theme))).toBeGreaterThanOrEqual(3))
})

test('what you wrote can be read', () => {
  for (const [name, colour] of Object.entries(BUBBLES)) expect(contrast('#ffffff', colour), name).toBeGreaterThanOrEqual(4.5)
})

test('every theme in the stylesheet can be chosen, and says the same things', () => {
  const blocks = [...css.matchAll(/\[data-theme="(\w+)"\] \{([^}]*)\}/g)].map(([, name, body]) => [name, [...body.matchAll(/--([\w-]+):/g)].map((m) => m[1])] as const)
  expect(blocks.map(([name]) => name).sort()).toEqual(Object.keys(THEMES).sort())
  for (const [name, tokens] of blocks) expect(tokens, name).toEqual(blocks[0][1])
})
