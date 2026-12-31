// @vitest-environment jsdom
import { api, go, pause, show } from '@/test/dom'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { GroupDrawer } from '@/components/group-drawer'
import { PersonDrawer } from '@/components/person-drawer'
import { hrefWith, useRoute } from '@/lib/router'
import { useBrain } from '@/store'

const person = (id: string) => ({
  id, name: `Person ${id}`, company: null, role: null, email: null, notes: null, source: 'telegram', isMe: false, openIn: null, props: {}, facts: [], insights: [], events: [], accounts: [], messages: [], mentionedIn: [],
  groups: [{ id: '7', name: 'Club', source: 'telegram', memberCount: 3 }], groupMessages: [], groupMessageCount: 0, messageCount: 0, meetingCount: 0, callCount: 0, lastContactAt: null, talkedTo: false, aiPrivate: false, aiReads: true, modelFacts: 0, sameElsewhere: [], nameSource: null,
})
const group = { id: '7', name: 'Club', source: 'telegram', memberCount: 3, props: {}, messageCount: 0, members: [{ id: '1', name: 'Person 1' }], messages: [] }
beforeEach(() => {
  useBrain.setState((s) => ({ version: s.version + 1, error: null }))
  api.reply = ({ query, variables: { id, name } }) => (query.includes('renamePerson') ? { renamePerson: { name } } : query.includes('group(id') ? { group } : { person: person(id) })
})

/** As in App.tsx */
function Page() {
  const { params } = useRoute()
  return (
    <>
      <a href={hrefWith({ group: '7' })}>open the club</a>
      <a href={hrefWith({ person: '2' })}>open person 2</a>
      <input aria-label="A field of the page" />
      <PersonDrawer id={params.get('person')} />
      <GroupDrawer id={params.has('person') ? null : params.get('group')} />
    </>
  )
}
const drawer = () => screen.queryByRole('dialog')
const follow = async (name: string) => {
  const link = screen.getByRole('link', { name })
  link.focus()
  await go(link.getAttribute('href')!)
}

test('the focus goes into the drawer, and back to where it was opened from', async () => {
  const user = userEvent.setup()
  await show(<Page />)
  await follow('open person 2')
  expect(drawer()!.contains(document.activeElement)).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await pause()
  expect(drawer()).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'open person 2' }))
})

test('from a group to one of its members the focus stays in the drawer, and closing leads back to the page', async () => {
  const user = userEvent.setup()
  await show(<Page />)
  await follow('open the club')
  await follow('Person 1')
  await pause(20)
  expect(screen.getByRole('heading', { name: 'Person 1' })).toBeTruthy()
  expect(drawer()!.contains(document.activeElement)).toBe(true)
  await user.keyboard('{Escape}')
  await pause(20)
  expect(drawer()).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'open the club' }))
})

test('Escape while renaming only stops renaming, and the next one closes the drawer', async () => {
  const user = userEvent.setup()
  await show(<Page />)
  await follow('open person 2')
  await user.click(screen.getByRole('button', { name: 'Change the name' }))
  await user.type(screen.getByLabelText('Name'), ' Smith')
  await user.keyboard('{Escape}')
  expect(screen.queryByLabelText('Name')).toBeNull()
  expect(drawer()).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change the name' }))
  expect(api.sent('renamePerson')).toEqual([])
  await user.keyboard('{Escape}')
  expect(drawer()).toBeNull()
})

test('Escape in another field of the drawer keeps what is typed, and the next one closes it', async () => {
  const user = userEvent.setup()
  await show(<Page />)
  await follow('open person 2')
  const field = screen.getByLabelText<HTMLInputElement>('Add a tag or property to Person 2')
  await user.type(field, '#vi')
  await user.keyboard('{Escape}')
  expect(field.value).toBe('#vi')
  expect(drawer()!.contains(document.activeElement)).toBe(true)
  await user.keyboard('{Escape}')
  expect(drawer()).toBeNull()
})

test('Escape in a field of the page belongs to that field', async () => {
  const user = userEvent.setup()
  await show(<Page />)
  await follow('open person 2')
  await user.click(screen.getByLabelText('A field of the page'))
  await user.keyboard('{Escape}')
  expect(drawer()).toBeTruthy()
})

test('a new name is saved with Enter, without spaces around it changing anything', async () => {
  const user = userEvent.setup()
  await show(<Page />)
  await follow('open person 2')
  await user.click(screen.getByRole('button', { name: 'Change the name' }))
  await user.clear(screen.getByLabelText('Name'))
  await user.type(screen.getByLabelText('Name'), 'Ada{Enter}')
  await pause()
  expect(api.sent('renamePerson')).toEqual([{ id: '2', name: 'Ada' }])
  expect(screen.queryByLabelText('Name')).toBeNull()
})
