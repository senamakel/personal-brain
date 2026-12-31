// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { release } from './galaxy-scene'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const renderer = () => ({ dispose: vi.fn(), forceContextLoss: vi.fn(), domElement: document.body.appendChild(document.createElement('canvas')) })

test('a scene that is gone gives its WebGL context back', () => {
  const r = renderer()
  release(r)
  r.domElement.remove()
  vi.runAllTimers()
  expect(r.dispose).toHaveBeenCalledOnce()
  expect(r.forceContextLoss).toHaveBeenCalledOnce()
})

test('one whose canvas is used again keeps it, as in StrictMode', () => {
  const r = renderer()
  release(r)
  vi.runAllTimers()
  expect(r.forceContextLoss).not.toHaveBeenCalled()
})
