// @vitest-environment jsdom
import { api, later, pause, show } from '@/test/dom'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { ModelPicker, useChoices } from './model-picker'

const model = (id: string) => ({ id, name: id, input: null, output: null, context: null, hosts: [], tip: null })

function Picker({ service }: { service: string }) {
  const { data, error } = useChoices('CHAT', service)
  return <ModelPicker label="Chat" value={null} shown="Default" fallback="" choices={data?.modelChoices ?? null} problem={error} onPick={() => {}} />
}

test('after switching the service, the models of the one before are not offered', async () => {
  const user = userEvent.setup()
  api.reply = () => ({ modelChoices: [model('cloud/one')] })
  const { rerender } = await show(<Picker service="https://cloud.example" />)
  await user.click(screen.getByRole('button', { name: /^Chat/ }))
  expect(screen.getByText('cloud/one')).toBeTruthy()
  const slow = later()
  api.reply = () => slow.promise
  rerender(<Picker service="http://localhost:1" />)
  await pause()
  expect(screen.queryByText('cloud/one')).toBeNull()
  expect(screen.getByText('Loading the list')).toBeTruthy()
  slow.resolve({ modelChoices: [model('local/one')] })
  await pause()
  expect(screen.getByText('local/one')).toBeTruthy()
})
