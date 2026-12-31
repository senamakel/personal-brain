import { expect, test } from 'vitest'
import { stack } from './stack.ts'

test('a panel goes below the shortest column, not below the tallest of a row', () => {
  expect(stack([2, 20, 6, 3, 4], 3)).toEqual([[0, 3, 4], [1], [2]])
})
test('the first panels stay side by side in their order', () => {
  expect(stack([9, 1, 1], 3)).toEqual([[0], [1], [2]])
})
test('one column keeps the order', () => {
  expect(stack([5, 1, 3], 1)).toEqual([[0, 1, 2]])
})
