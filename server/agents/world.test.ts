// @vitest-environment node
import { expect, test } from 'vitest'
import { openDb } from '../db.ts'
import { readWorld } from './read.ts'

test('a full My world still has every goal and task, and no room is lost to links', () => {
  const db = openDb(':memory:')
  const add = db.prepare("INSERT INTO notes (scope, kind, title, body, props) VALUES ('world', ?, ?, ?, ?)")
  const link = JSON.stringify({ tags: ['from-notion'], notion: `https://notion.example/${'a'.repeat(60)}`, city: 'Berlin' })
  for (let i = 0; i < 30; i++) add.run('note', `Note ${i}`, 'x'.repeat(170), link)
  for (let i = 0; i < 6; i++) add.run('task', `Task ${i}`, 'x'.repeat(170), link)
  for (let i = 0; i < 4; i++) add.run('goal', `Goal ${i}`, 'x'.repeat(170), link)
  const world = readWorld(db)
  expect(world.slice(0, 10).map((n) => n.title)).toEqual(['Goal 0', 'Goal 1', 'Goal 2', 'Goal 3', 'Task 0', 'Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5'])
  expect(world.length).toBeGreaterThan(15)
  expect(world[0]).toMatchObject({ city: 'Berlin', tags: ['from-notion'] })
  expect(JSON.stringify(world)).not.toContain('https://')
  db.close()
})
