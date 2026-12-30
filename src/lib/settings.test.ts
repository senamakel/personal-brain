import { expect, test } from 'vitest'
import { matchModels, priceOf, sameAddress, type ModelChoice } from './settings'

test('prices read well when tiny, free or unknown', () => {
  expect(priceOf({ input: 0.025, output: 1.5 })).toBe('$0.025 in, $1.50 out per million tokens')
  expect(priceOf({ input: 0.01, output: 0 })).toBe('$0.01 per million tokens')
  expect(priceOf({ input: 0, output: 0 })).toBe('free')
  expect(priceOf({ input: null, output: null })).toBe('')
})

test('a model is found by any words of its name', () => {
  const models = [{ id: 'z-ai/glm-5', name: 'Z.ai: GLM 5' }, { id: 'qwen/qwen4', name: 'Qwen: Qwen4' }] as ModelChoice[]
  expect(matchModels(models, 'GLM z-ai').map((m) => m.id)).toEqual(['z-ai/glm-5'])
  expect(matchModels(models, '')).toHaveLength(2)
})

test('this computer is the same address inside Docker', () => {
  expect(sameAddress('http://host.docker.internal:11434/v1', 'http://127.0.0.1:11434/v1/')).toBe(true)
  expect(sameAddress('https://localhost.example/v1', 'https://127.0.0.1.example/v1')).toBe(false)
})
