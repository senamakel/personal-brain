import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Markdown } from './markdown'

const html = (text: string) => renderToStaticMarkup(<Markdown>{text}</Markdown>)

test('a note can not load, run or pretend anything', () => {
  const out = html('<img src=x onerror=alert(1)> ![cat](https://spy.example/p.png) [click](javascript:alert(1)) [bank.example](https://evil.example/a)')
  expect(out).not.toMatch(/<img|<script|href="javascript|spy\.example/)
  expect(out).toContain('[picture: cat]')
  expect(out.match(/href="[^"]*"/g)).toEqual(['href="https://evil.example/a"'])
  // You see where it really goes.
  expect(out).toContain('bank.example (<a')
  expect(out).toContain('rel="noopener noreferrer"')
})

test('lists, headings, quotes, emphasis and line breaks', () => {
  const out = html('# Plan\n- [x] **done**\n- open\n1. one\n\nfirst\nsecond *soon*, 2*3*4, see https://a.example/x_y.\n> said\n```\n**raw**\n```')
  expect(out).toMatch(/<h3[^>]*>Plan<\/h3>/)
  expect(out).toMatch(/☑<\/span><span[^>]*><strong[^>]*>done/)
  expect(out).toContain('first\nsecond <em>soon</em>, 2*3*4')
  expect(out).toContain('href="https://a.example/x_y"')
  expect(out).toMatch(/<blockquote[^>]*><p[^>]*>said/)
  expect(out).toMatch(/<pre[^>]*>\*\*raw\*\*<\/pre>/)
})

test('tables, and what is inside of a list', () => {
  const out = html('Before\n| A | B |\n| --- | --- |\n| **x** | a\\|b |\n\n- one\n\ttext below\n\t```\n\tcode\n\t```')
  expect(out).toMatch(/<p[^>]*>Before<\/p>/)
  expect(out).toMatch(/<th[^>]*>A<\/th>/)
  expect(out).toMatch(/<td[^>]*><strong[^>]*>x<\/strong><\/td><td[^>]*>a\|b<\/td>/)
  expect(out).toMatch(/margin-left:1rem">text below/)
  expect(out).toMatch(/<pre[^>]*>code<\/pre>/)
  // Lines with bars in them are not always a table.
  expect(html('| not a table')).toMatch(/<p[^>]*>\| not a table/)
})
