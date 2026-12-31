// @vitest-environment jsdom
import { api, later, pause, show } from '@/test/dom'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { Answer } from '@/components/panel'
import { useBrain } from '@/store'
import { useQuery, type Query } from './query'

let now: Query<{ is: string }>
function Ask({ query = '{ a }', id = '1', every }: { query?: string | null; id?: string; every?: number }) {
  now = useQuery(query, { id }, every)
  return <Answer query={now}>{(data) => <label>{data.is}<input /></label>}</Answer>
}
// Each test is an app that was just opened.
beforeEach(() => useBrain.setState((s) => ({ version: s.version + 1, error: null })))

test('the last answer stays while the next one loads, and a late one never replaces a newer one', async () => {
  const [first, second] = [later(), later()]
  api.reply = ({ variables: { id } }) => ({ 1: { is: 'one' }, 2: first.promise, 3: second.promise })[id as 1]
  const { rerender } = await show(<Ask />)
  expect(now).toEqual({ data: { is: 'one' }, stale: false, error: null })
  rerender(<Ask id="2" />)
  // Or both would go out as one request, and be answered together.
  await pause()
  rerender(<Ask id="3" />)
  await pause()
  expect(now).toMatchObject({ data: { is: 'one' }, stale: true })
  second.resolve({ is: 'three' })
  await pause()
  expect(now).toMatchObject({ data: { is: 'three' }, stale: false })
  first.resolve({ is: 'two' })
  await pause()
  expect(now).toMatchObject({ data: { is: 'three' }, stale: false })
})

test('another question with the same variables is another question', async () => {
  const slow = later()
  api.reply = ({ query }) => (query.includes('b') ? slow.promise : { is: 'a' })
  const { rerender } = await show(<Ask query="{ a }" />)
  rerender(<Ask query="{ b }" />)
  expect(now).toMatchObject({ data: { is: 'a' }, stale: true })
  slow.resolve({ is: 'b' })
  await pause()
  expect(now).toMatchObject({ data: { is: 'b' }, stale: false })
})

test('a page you come back to is there at once, until something is edited', async () => {
  api.reply = () => ({ is: 'known' })
  const first = await show(<Ask />)
  first.unmount()
  const slow = later()
  api.reply = () => slow.promise
  const again = await show(<Ask />)
  expect(now).toMatchObject({ data: { is: 'known' }, stale: false })
  again.unmount()
  act(() => useBrain.setState((s) => ({ version: s.version + 1 })))
  await show(<Ask />)
  expect(now.data).toBeNull()
})

test('one refresh that fails keeps the page and what is typed in it, and says so', async () => {
  api.reply = () => ({ is: 'here' })
  await show(<Ask every={30} />)
  const field = screen.getByLabelText('here')
  fireEvent.change(field, { target: { value: 'half typed' } })
  api.down = true
  await pause(50)
  expect(screen.getByRole('alert').textContent).toMatch(/API unavailable/)
  expect(screen.getByLabelText('here')).toBe(field)
  api.down = false
  await pause(50)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('here').value).toBe('half typed')
})

test('a page that came from memory stays when its refresh fails', async () => {
  api.reply = () => ({ is: 'known' })
  const first = await show(<Ask />)
  first.unmount()
  api.down = true
  await show(<Ask />)
  expect(now).toMatchObject({ data: { is: 'known' }, stale: false, error: expect.stringMatching(/unavailable/) })
})

test('the answer to another question is not shown when this one fails', async () => {
  api.reply = ({ variables: { id } }) => (id === '1' ? { is: 'one' } : new Error('No such person'))
  const { rerender } = await show(<Ask />)
  rerender(<Ask id="2" />)
  await pause()
  expect(now).toEqual({ data: null, stale: false, error: 'No such person' })
  api.reply = () => ({ is: 'two' })
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await pause()
  expect(now.data).toEqual({ is: 'two' })
})

test('null asks nothing', async () => {
  await show(<Ask query={null} />)
  expect(now).toEqual({ data: null, stale: false, error: null })
  expect(api.asked).toEqual([])
})
