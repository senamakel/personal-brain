import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { SOURCES as CATALOG } from '../../server/ingest/catalog.ts'
import { known, SourceIcon, sourceName, SOURCES } from './source-icon.tsx'

test('every source the code knows has a logo and the same name', () => {
  for (const [source, { label }] of Object.entries(CATALOG)) {
    expect(known(source), source).toBeDefined()
    expect(sourceName(source)).toBe(label)
  }
  // The demo and people you add yourself
  for (const source of ['email', 'manual']) expect(known(source), source).toBeDefined()
})

test('any other name gets a plain icon, because scopes are free text', () => {
  const plain = renderToStaticMarkup(<SourceIcon source="my old forum" />)
  expect(plain).toContain('<svg')
  expect(renderToStaticMarkup(<SourceIcon source="constructor" />)).toBe(plain)
  expect(sourceName('my old forum')).toBe('My old forum')
  expect(sourceName('constructor')).toBe('Constructor')
})

test('other names for a source share its icon but keep their own name', () => {
  expect(known('x')).toBe(SOURCES.twitter)
  expect(sourceName('notes')).toBe('Notes')
})

test('an icon on its own has a name and a tooltip, and one next to a name is silent', () => {
  expect(renderToStaticMarkup(<SourceIcon source="gmail" alone />)).toMatch(/role="img" aria-label="Gmail" title="Gmail"/)
  expect(renderToStaticMarkup(<SourceIcon source="gmail" />)).toContain('aria-hidden="true"')
})
