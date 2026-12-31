// @vitest-environment jsdom
import { api, pause, show } from '@/test/dom'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import type { Insight } from '@/lib/api'
import { useBrain } from '@/store'
import { InsightRow } from './insight'

const person = (id: string, name: string) => ({ id, name, source: 'telegram', openIn: null })
const insight: Insight = { id: '1', title: 'Introduce Ada to Ben', body: 'She needs one.', score: 0.8, createdBy: 'matchmaker', createdAt: '2026-01-01', evidenceAt: 'yesterday', messageIds: ['1', '2', '3', '4'], props: {}, people: [person('2', 'Ada'), person('3', 'Ben')] }
const message = (id: string, name: string, body: string, more = {}) => ({ id, channel: 'telegram', fromMe: false, body, sentAt: '2026-01-01T10:00:00Z', account: null, openIn: null, person: { id: name, name, isMe: false }, group: null, ...more })
beforeEach(() => useBrain.setState((s) => ({ version: s.version + 1 })))

test('shows every message behind it, also from a group, and says how many are gone', async () => {
  const user = userEvent.setup()
  api.reply = () => ({ messagesById: [message('1', 'Ada', 'I need a designer'), message('2', 'Ben', 'I design', { group: { id: '7', name: 'Design club' } }), message('3', 'Ada', 'Soon please')] })
  await show(<ul><InsightRow insight={insight} onMoved={() => {}} /></ul>)
  await user.click(screen.getByRole('button', { name: '4 messages behind this' }))
  await pause()
  expect(api.asked).toEqual([{ query: expect.stringContaining('messagesById'), variables: { ids: ['1', '2', '3', '4'] } }])
  const text = document.body.textContent!
  expect(text).toMatch(/With Ada.*I need a designer.*Soon please.*In Design club.*Ben.*I design/)
  expect(text).toContain('1 message is no longer here')
})
