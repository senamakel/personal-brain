// @vitest-environment jsdom
import { api, pause, show } from '@/test/dom'
import { expect, test } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { LOCAL_SERVICES, type Settings } from '@/lib/settings'
import { SettingsPage } from './settings'

const settings = (change: Partial<Settings> = {}): Settings => ({
  path: '~/x.json', problem: null, service: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', warning: null, ready: false, updateCheck: true,
  keys: [{ name: 'OPENROUTER_API_KEY', from: null, ending: null }, { name: 'LLM_API_KEY', from: null, ending: null }],
  models: (['LLM', 'AGENT', 'CHAT', 'EMBED'] as const).map((use) => ({ use, model: 'small', from: null, sameAs: null, host: null, embedded: null })),
  ...change,
}) as Settings
const answer = (s: Settings, choices: unknown = []) => (api.reply = ({ query }) => (query.includes('modelChoices') ? (choices instanceof Error ? choices : { modelChoices: choices }) : query.includes('settings {') ? { settings: s } : { saveSettings: true, useAiService: true }))
const OLLAMA = LOCAL_SERVICES[0].url

test('somebody new is asked one question, and nothing technical is open', async () => {
  answer(settings())
  await show(<SettingsPage />)
  expect(screen.getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['On the internet', 'On this computer'])
  expect(screen.queryByLabelText('OpenRouter key')).toBeNull()
  expect(screen.getByText(/For experts/).closest('details')!.open).toBe(false)
})
test('on the internet: three steps, and the key is saved from the last', async () => {
  answer(settings())
  await show(<SettingsPage />)
  fireEvent.click(screen.getByRole('radio', { name: 'On the internet' }))
  expect(screen.getAllByRole('heading', { level: 3 }).slice(0, 3).map((h) => h.textContent)).toEqual(['Make an account at OpenRouter', 'Make a key there', 'Paste the key here'])
  fireEvent.change(screen.getByLabelText('OpenRouter key'), { target: { value: ' sk-or-made-up ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await pause()
  expect(api.sent('saveSettings')).toEqual([{ changes: { OPENROUTER_API_KEY: 'sk-or-made-up' } }])
  expect(api.sent('useAiService')).toEqual([])
})
test('coming from another service, the service changes before the key is saved', async () => {
  answer(settings({ service: 'local', baseUrl: OLLAMA }), new Error('Nothing answers there'))
  await show(<SettingsPage />)
  fireEvent.click(screen.getByRole('radio', { name: 'On the internet' }))
  fireEvent.change(screen.getByLabelText('OpenRouter key'), { target: { value: 'sk-or-made-up' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await pause()
  const order = api.asked.map((a) => a.query).filter((q) => /saveSettings|useAiService/.test(q)).map((q) => (q.includes('useAiService') ? 'service' : 'key'))
  expect(order).toEqual(['service', 'key'])
})
test('choosing this computer changes nothing until it is confirmed', async () => {
  answer(settings())
  await show(<SettingsPage />)
  fireEvent.click(screen.getByRole('radio', { name: 'On this computer' }))
  await pause()
  expect(api.sent('useAiService')).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Use this computer' }))
  await pause()
  expect(api.sent('useAiService')).toEqual([{ url: OLLAMA }])
})
test('on this computer it finds out by itself which step is next', async () => {
  answer(settings({ service: 'local', baseUrl: OLLAMA }), new Error('Nothing answers there'))
  const first = await show(<SettingsPage />)
  expect(document.querySelector('[aria-current=step]')!.textContent).toContain('Install Ollama')
  first.unmount()
  answer(settings({ service: 'local', baseUrl: OLLAMA }), [])
  const second = await show(<SettingsPage />)
  expect(document.querySelector('[aria-current=step]')!.textContent).toContain('Download an AI model')
  second.unmount()
  answer(settings({ service: 'local', baseUrl: OLLAMA }), [{ id: 'other', name: 'Other' }])
  await show(<SettingsPage />)
  expect(document.querySelector('[aria-current=step]')!.textContent).toContain('Choose it here')
})
test('once it is set up, the page says so and offers a check', async () => {
  answer(settings({ ready: true, keys: [{ name: 'OPENROUTER_API_KEY', from: 'FILE', ending: 'abcd' }, { name: 'LLM_API_KEY', from: null, ending: null }] as Settings['keys'] }))
  await show(<SettingsPage />)
  expect(screen.getByRole('heading', { name: 'Your AI is set up' })).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Check that it works' }))
  await pause()
  expect(api.sent('testModel')).toEqual([{ use: 'LLM' }])
})
