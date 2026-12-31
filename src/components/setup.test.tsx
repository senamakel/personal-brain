// @vitest-environment jsdom
import '@/test/dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Setup, stepsOf, type SetupState } from '@/components/setup'

const state = (ready: boolean, ...sources: [string, boolean, number][]): SetupState => ({ settings: { ready }, aiSources: sources.map(([source, on, people]) => ({ source, on, people, notes: 0, messages: 0 })) })
const buttons = (html: string) => [...html.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1])

test('you alone, added by hand, are no app yet', () => {
  expect(stepsOf(state(false, ['manual', true, 1]))).toEqual({ apps: false, ai: false, allowed: false })
  expect(stepsOf(undefined)).toEqual({ apps: false, ai: false, allowed: false })
})
test('an app that is on but empty lets nothing be read', () => expect(stepsOf(state(true, ['telegram', true, 0]))).toEqual({ apps: false, ai: true, allowed: false }))

test('only the next step has a button', () => {
  expect(buttons(renderToStaticMarkup(<Setup state={state(false)} empty />))).toEqual(['Choose an app'])
  expect(buttons(renderToStaticMarkup(<Setup state={state(false, ['telegram', false, 5])} />))).toEqual(['Choose an AI'])
  expect(buttons(renderToStaticMarkup(<Setup state={state(true, ['telegram', false, 5])} />))).toEqual(['Choose what it reads'])
})
test('it is gone once everything is done', () => expect(renderToStaticMarkup(<Setup state={state(true, ['telegram', true, 5])} />)).toBe(''))
test('done is also said in words', () => expect(renderToStaticMarkup(<Setup state={state(true, ['telegram', false, 5])} />).match(/Done/g)).toHaveLength(2))
