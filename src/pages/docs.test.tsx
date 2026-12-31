// @vitest-environment jsdom
import { api, go, pause, show } from '@/test/dom'
import { expect, test } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import Docs from './docs'
void api

test('a chapter opens, and its links stay in the app', async () => {
  await go('#/docs?chapter=today')
  await show(<Docs />)
  expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeTruthy()
  const article = screen.getByRole('article')
  expect(within(article).getAllByRole('link', { name: 'My world' })[0].getAttribute('href')).toBe('#/docs?chapter=my-world')
  expect(within(article).getByRole('img').getAttribute('src')).toBeTruthy()
})
test('without a chapter it lists all of them, and an unknown one says so', async () => {
  await go('#/docs')
  await show(<Docs />)
  expect(screen.getByRole('heading', { level: 1, name: 'Superbrain docs' })).toBeTruthy()
  await go('#/docs?chapter=nothing')
  await pause()
  expect(screen.getByText(/There is no such chapter/)).toBeTruthy()
})
test('searching shows where the words are', async () => {
  await go('#/docs')
  await show(<Docs />)
  fireEvent.change(screen.getByLabelText('Search the docs'), { target: { value: 'spending limit' } })
  await pause()
  const list = screen.getByRole('list', { name: 'Found in the docs' })
  expect(within(list).getAllByRole('link').length).toBeGreaterThan(0)
})
