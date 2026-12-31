// @vitest-environment node
import { expect, test } from 'vitest'
import { refusalOf } from './refusals.ts'

const says = (message: string, metadata?: object) => ({ error: { message, metadata } })

test.each([
  ['a bad key', 401, says('No auth credentials found')],
  ['no credit', 402, says('Insufficient credits')],
  ['no such model', 404, says('No endpoints found')],
  ['no such model, as a 400', 400, says('foo/bar is not a valid model ID')],
  ['no such model, in other words', 400, says('The model `x` does not exist')],
  ['a key without permission', 403, says('Forbidden')],
  ['a 403 without any text', 403, ''],
  ['a spent budget', 403, says('Budget limit exceeded (weekly limit). $52.00 of $50.00 used; resets 2026-10-12.', { limit_source: 'openrouter_guardrail_budget' })],
  ['a spent budget that names a guardrail', 403, says('Blocked: guardrail budget exceeded')],
])('%s is about every request', (_, status, body) => expect(refusalOf(status, body)).toBe('everything'))

test.each([
  ['a flagged text', 403, says('Your input was flagged', { reasons: ['violence'], flagged_input: '...' })],
  ['a guardrail', 403, says('Request blocked: prompt injection patterns detected', { patterns: ['x'] })],
  ['a filter that only says so', 403, says('Rejected by our content filter')],
  ['an error as a plain text', 403, { error: 'Content policy violation' }],
  ['too long', 400, says("This model's maximum context length is 8192 tokens")],
  ['too large', 413, 'Payload too large'],
  ['not understood', 422, null],
])('%s is about this one', (_, status, body) => expect(refusalOf(status, body)).toBe('input'))

test.each([200, 302, 408, 409, 425, 429, 500, 502, 503, 0, NaN])('HTTP %s is worth another try, or no error', (status) => expect(refusalOf(status, says('x'))).toBeNull())
