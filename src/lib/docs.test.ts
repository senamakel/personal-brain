// @vitest-environment node
import { existsSync, globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { anchorOf, chapters, contents, find, FRONT, inOrder, NEWS, pictureOf, targetOf, type Chapter } from '@/lib/docs'
import { HELP } from '@/lib/help'
import { EVERY_TAB, PLACES } from '@/lib/places'

const anchors = (c: Chapter) => [...c.text.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchorOf(m[1]))
const all = [...chapters.values()]
const own = all.filter((c) => c.id !== NEWS)

test('every page of the app has a chapter that explains it', () => {
  const tabs = EVERY_TAB.map((t) => t.path).filter((p) => p !== 'docs')
  expect(Object.keys(HELP).sort()).toEqual(tabs.sort())
  for (const [path, { chapter, at }] of Object.entries(HELP)) {
    expect(chapters.has(chapter), path).toBe(true)
    if (at) expect(anchors(chapters.get(chapter)!), path).toContain(at)
  }
})
test('the docs call every place and tab by its name', () => {
  const text = own.map((c) => c.text).join('\n')
  for (const name of [...PLACES.map((p) => p.name), ...EVERY_TAB.map((t) => t.name)]) expect(text, name).toContain(name)
})
test('the front page lists every chapter once', () => {
  expect(inOrder.map((c) => c.id).sort()).toEqual(all.filter((c) => c !== FRONT).map((c) => c.id).sort())
  expect(contents.length).toBeGreaterThan(2)
})
test('every chapter begins with its title', () => {
  for (const c of own) expect(c.text.startsWith('# '), c.id).toBe(true)
})

test('no link and no picture leads nowhere', () => {
  for (const c of all) {
    const text = c.text.replace(/```[\s\S]*?```/g, '')
    for (const [, picture, href] of text.matchAll(/(!?)\[[^\]]*\]\(([^)]+)\)/g)) {
      const where = `${c.id}: ${href}`
      if (picture) {
        expect(pictureOf(c, href), where).toBeTruthy()
        continue
      }
      const target = targetOf(c, href)
      if ('page' in target) {
        const to = chapters.get(target.page || 'README')!
        if (target.at) expect(anchors(to), where).toContain(target.at)
      } else if (target.file) {
        expect(existsSync(target.file), where).toBe(true)
        const at = href.split('#')[1]
        if (at) expect([...readFileSync(target.file, 'utf8').matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchorOf(m[1])), where).toContain(at)
      }
    }
  }
})

test('every command in package.json is explained', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  const text = chapters.get('commands')!.text
  for (const name of Object.keys(scripts)) expect(text, name).toMatch(new RegExp(`pnpm ${name}(?![:\\w])`))
})
test('no command is made up', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  for (const c of own) for (const [, name] of c.text.matchAll(/`pnpm ([a-z:]+)/g)) expect(Object.keys(scripts), `${c.id}: pnpm ${name}`).toContain(name)
})

// Rename one of these in the app, and its chapter has to follow.
const NAMES: Record<string, string[]> = {
  today: ['Write to', 'Done', 'Not useful', 'See why', 'Undo', 'See all', 'All apps'],
  ask: ['Confirm'],
  people: ['Name', 'Messages', 'Last contact', "People I've written to"],
  opportunities: ['Open', 'Done', 'Not useful', 'Reopen', 'More filters', 'Introduction', 'Follow-up', 'Second look'],
  'my-world': ['Copy to My world'],
  'your-apps': ['My AI may read this', 'Details', 'Add an app', 'Keys for Notion and Slack'],
  progress: ['Everything is up to date', 'Tidy up messages', 'Read them for needs, offers and plans', 'Make them easy to find', 'Look for opportunities'],
  usage: ['Models', 'Helpers', 'Kind of work', 'Where it ran', 'Apps', 'People it worked on most', 'Every request', 'On this computer', 'Free', 'No price', 'Reader', 'Indexer', 'Search', 'Matchmaker', 'Follow-up', 'Second look', 'Critic', 'Ask', '24 hours', '7 days', '30 days', 'All time', 'Over time', 'For experts'],
  'your-ai': ['Check that it works', 'Look again', 'Another service', 'Test'],
  appearance: ['Theme:', 'Your messages:', 'Text size:', 'Dots on the map:', 'Movement:', 'Tell me when there is a new version'],
  privacy: ['Keep away from AI'],
  problems: ['Try again'],
}
test('buttons and headings that the docs name are in the app', () => {
  const app = globSync('src/**/*.{ts,tsx}').filter((f) => !/\.test\./.test(f) && !/lib[\\/]docs/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n')
  for (const [id, names] of Object.entries(NAMES))
    for (const name of names) {
      expect(chapters.get(id)!.text, `${id}: ${name}`).toContain(`**${name}`)
      expect(app, name).toContain(name.replace(/:$/, ''))
    }
})

test('search finds a chapter by its words, titles first', () => {
  expect(find('')).toEqual([])
  expect(find('zzzz')).toEqual([])
  expect(find('drifting')[0]).toMatchObject({ chapter: { id: 'today' }, heading: 'Drifting away' })
  expect(find('full disk access').map((h) => h.chapter.id)).toContain('your-apps')
  for (const hit of find('ai')) expect(hit.snippet).not.toMatch(/\]\(|\*\*/)
})
