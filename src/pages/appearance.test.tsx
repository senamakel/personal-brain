// @vitest-environment jsdom
import { api, pause, show } from '@/test/dom'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { DEFAULTS, loadAppearance, useAppearance } from '@/lib/appearance'
import { Look } from './appearance'

afterEach(() => useAppearance.setState(DEFAULTS))
const theme = () => document.documentElement.dataset.theme

test('the page has a theme before anything is loaded', () => expect(theme()).toBe('graphite'))

test('a theme is shown at once and saved with the other looks', async () => {
  await loadAppearance()
  await show(<Look />)
  expect((screen.getByRole('radio', { name: 'Warm graphite' }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: 'Plum' }))
  await pause()
  expect(theme()).toBe('plum')
  expect(api.sent('saveAppearance').at(-1)).toEqual({ appearance: { ...DEFAULTS, theme: 'plum' } })
})

test('a theme from another browser is taken over, one nobody knows is not', async () => {
  api.reply = () => ({ settings: { appearance: { theme: 'black' } } })
  await loadAppearance()
  expect(theme()).toBe('black')
  api.reply = () => ({ settings: { appearance: { theme: 'neon' } } })
  await loadAppearance()
  expect(theme()).toBe('graphite')
})
