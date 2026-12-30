import { expect, test } from 'vitest'
import { splitLinks } from './links'

const hrefs = (text: string) => splitLinks(text).flatMap((p) => p.href ?? [])

test('finds web addresses without the punctuation around them', () => {
  expect(splitLinks('See https://a.test/x?y=1#z, ok')).toEqual([{ text: 'See ' }, { text: 'https://a.test/x?y=1#z', href: 'https://a.test/x?y=1#z' }, { text: ', ok' }])
  expect(hrefs('(https://a.test/b). www.b.test/c! https://c.test/Foo_(bar) <https://d.test>')).toEqual(['https://a.test/b', 'https://www.b.test/c', 'https://c.test/Foo_(bar)', 'https://d.test'])
})

test('nothing is lost, and nothing but web addresses becomes a link', () => {
  const text = 'a https://a.test. b\nwww.b.test) javascript:alert(1) data:text/html,x file:///etc ftp://x.test me@a.test https:// www.'
  expect(splitLinks(text).map((p) => p.text).join('')).toBe(text)
  expect(hrefs(text)).toEqual(['https://a.test', 'https://www.b.test'])
})
