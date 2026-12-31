import { buildClientSchema, getIntrospectionQuery, parse, validate } from 'graphql'
import { createYoga } from 'graphql-yoga'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSync } from 'vite'
import { afterAll, expect, test } from 'vitest'
import { openDb } from '../../server/db.ts'
import { buildSchema } from '../../server/schema.ts'
import { SIGNAL_KINDS } from '../lib/signals.ts'

// Every question and change the dashboard can send, read from its code and checked against the server's schema.

const SRC = new URL('..', import.meta.url).pathname
const files = readdirSync(SRC, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^test\//.test(f))

type Node = { type: string; [key: string]: any }
function* walk(node: unknown): Generator<Node> {
  if (Array.isArray(node)) for (const n of node) yield* walk(n)
  else if (node && typeof node === 'object') {
    if (typeof (node as Node).type === 'string') yield node as Node
    for (const value of Object.values(node)) yield* walk(value)
  }
}
const sources = files.map((file) => {
  const code = readFileSync(join(SRC, file), 'utf8')
  const { program, errors } = parseSync(file, code)
  expect(errors).toEqual([])
  return { file, code, nodes: [...walk(program)] }
})

const constants = (nodes: Node[]) => new Map(nodes.filter((n) => n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init).map((n) => [n.id.name as string, n.init as Node]))
const everywhere = new Map(sources.flatMap(({ nodes }) => [...constants(nodes)]))

/** The text of a string in the code, with the constants that are in it. */
function textOf(node: Node, own: Map<string, Node>, code: string): string {
  if (node.type === 'Literal' && ['string', 'number'].includes(typeof node.value)) return String(node.value)
  if (node.type === 'Identifier' && (own.has(node.name) || everywhere.has(node.name))) return textOf((own.get(node.name) ?? everywhere.get(node.name))!, own, code)
  if (node.type === 'TemplateLiteral') return node.quasis.map((q: Node, i: number) => q.value.cooked + (node.expressions[i] ? textOf(node.expressions[i], own, code) : '')).join('')
  if (node.type === 'BinaryExpression' && node.operator === '+') return textOf(node.left, own, code) + textOf(node.right, own, code)
  const source = code.slice(node.start, node.end)
  // The only one that is made in a loop.
  if (source.startsWith('SIGNAL_KINDS.map(')) return SIGNAL_KINDS.map((k) => textOf(node.callee.object.arguments[0].body, own, code).replaceAll('$kind$', k)).join('\n')
  if (source === 'k') return '$kind$'
  // After a "#", where it is only a comment.
  if (source === 'service') return 'x'
  throw new Error(`Can't tell what ${source} is`)
}

const operations = sources.flatMap(({ file, code, nodes }) =>
  nodes
    .filter((n) => (n.type === 'Literal' && typeof n.value === 'string') || n.type === 'TemplateLiteral')
    .filter((n) => /^\s*(?:(?:query|mutation)\b\s*[({]|\{\s)/.test(n.type === 'Literal' ? n.value : n.quasis[0].value.cooked))
    .map((n) => ({ file, text: textOf(n, constants(nodes), code) })),
)

const dir = mkdtempSync(join(tmpdir(), 'brain-operations-'))
const db = openDb(join(dir, 'brain.db'))
// By introspection, because graphql is loaded twice here and one copy doesn't accept the schema of the other.
const yoga = createYoga({ schema: buildSchema(db, { dashboard: true }), logging: false })
const { data } = await (await yoga.fetch('http://x/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: getIntrospectionQuery() }) })).json()
const schema = buildClientSchema(data)
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('all of them were found', () => {
  expect(operations.length).toBeGreaterThanOrEqual(50)
  // A file that asks something without a question found in it would mean that this test reads the code wrongly.
  const asking = sources.filter(({ code, file }) => /\bgql(<|\()|useQuery(<|\()|\bchange(<[^>]*>)?\(\s*'/.test(code) && !['lib/api.ts', 'lib/query.ts'].includes(file)).map((s) => s.file)
  expect(asking.filter((file) => !operations.some((o) => o.file === file))).toEqual([])
})

test.each(operations)('$file: $text', ({ text }) => {
  expect(validate(schema, parse(text)).map((e) => e.message)).toEqual([])
})
