// @vitest-environment jsdom
import { api, pause, show } from '@/test/dom'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { useBrain } from '@/store'
import { moveTick, PrivacyResult, SelectionBar, useSelection } from './privacy-review'

/** A small copy of what the server does, see server/ai/access.ts, which has tests of its own. */
let kept: Set<string>
const ALL = ['1', '2', '3', '4'].map((id) => ({ id, name: `Person ${id}`, messageCount: Number(id) * 10 }))
beforeEach(() => {
  kept = new Set(['1'])
  useBrain.setState({ error: null })
  api.reply = ({ query, variables: { people, on } }) => {
    if (!query.includes('setAiPrivate')) return {}
    const changed = (people as string[]).filter((id) => kept.has(id) !== on)
    for (const id of changed) on ? kept.add(id) : kept.delete(id)
    return { setAiPrivate: { people: changed.map((id) => ({ id, tags: [] })), tags: on ? [] : [{ person: changed[0], tags: ['private'] }], sameElsewhere: on && !kept.has('4') ? [{ id: '4', name: 'Person 4', source: 'x' }] : [] } }
  }
})

function List() {
  const selection = useSelection()
  return (
    <table><tbody>
      {ALL.map((p, i) => (
        <tr key={p.id}><td>
          <input type="checkbox" aria-label={p.name} checked={selection.picked.has(p.id)}
            onChange={(e) => selection.toggle(ALL, i, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)}
            onKeyDown={(e) => moveTick(e, (to) => selection.set(ALL.slice(Math.min(i, to), Math.max(i, to) + 1), true))} />
        </td></tr>
      ))}
      <tr><td><PrivacyResult selection={selection} /><SelectionBar selection={selection} /></td></tr>
    </tbody></table>
  )
}
const tick = (n: number) => screen.getByLabelText<HTMLInputElement>(`Person ${n}`)
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await pause()
}
const now = () => [...kept].sort()

test('Undo leaves those alone who were private before', async () => {
  await show(<List />)
  for (const n of [1, 2, 3]) fireEvent.click(tick(n))
  await press('Keep away from AI')
  expect(now()).toEqual(['1', '2', '3'])
  expect(screen.getByText(/^2 people kept away from AI/)).toBeTruthy()
  await press('Undo')
  expect(now()).toEqual(['1'])
  // And back again.
  await press('Undo')
  expect(now()).toEqual(['1', '2', '3'])
})

test('Undo of "Let AI read" gives back the tags, and hides nobody else', async () => {
  await show(<List />)
  for (const n of [1, 2]) fireEvent.click(tick(n))
  await press('Let AI read')
  expect(now()).toEqual([])
  await press('Undo')
  expect(now()).toEqual(['1'])
  expect(api.sent('setAiPrivate').at(-1)).toEqual({ people: ['1'], on: true, tags: [{ person: '1', tags: ['private'] }] })
})

test('Undo includes the same people in other sources, if you kept those away too', async () => {
  await show(<List />)
  fireEvent.click(tick(2))
  await press('Keep away from AI')
  await press('Keep that one away too')
  expect(now()).toEqual(['1', '2', '4'])
  await press('Undo')
  expect(now()).toEqual(['1'])
})

test('there is nothing to undo when everybody was like this already', async () => {
  await show(<List />)
  fireEvent.click(tick(1))
  await press('Keep away from AI')
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  expect(screen.getByRole('status').textContent).toMatch(/already/)
})

test('if it fails, everybody stays ticked', async () => {
  await show(<List />)
  fireEvent.click(tick(2))
  api.reply = () => new Error('No')
  await press('Keep away from AI')
  expect(tick(2).checked).toBe(true)
  expect(useBrain.getState().error).toBe('No')
})

test('shift ticks everybody in between, with the mouse and with the arrow keys', async () => {
  const user = userEvent.setup()
  await show(<List />)
  await user.click(tick(1))
  await user.keyboard('{Shift>}')
  await user.click(tick(3))
  await user.keyboard('{/Shift}')
  expect(ALL.map((_, i) => tick(i + 1).checked)).toEqual([true, true, true, false])
  expect(screen.getByRole('region', { name: 'Selected people' }).textContent).toContain('3 selected, 60 messages')
  await press('Clear')
  tick(3).focus()
  await user.keyboard('{Shift>}{ArrowDown}{/Shift}')
  expect(document.activeElement).toBe(tick(4))
  expect(ALL.map((_, i) => tick(i + 1).checked)).toEqual([false, false, true, true])
})
