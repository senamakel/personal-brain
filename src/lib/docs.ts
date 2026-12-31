import changelog from '../../CHANGELOG.md?raw'

/** The docs are files in docs/app, which GitHub shows as well. This only reads them. */
const files = import.meta.glob<string>('../../docs/app/*.md', { query: '?raw', import: 'default', eager: true })
const pictures = import.meta.glob<string>('../../docs/assets/*.webp', { query: '?url', import: 'default', eager: true })

export const NEWS = 'what-is-new'
const REPOSITORY = 'https://github.com/tinyhumansai/superbrain/blob/main/'
const idOf = (path: string) => path.split('/').at(-1)!.replace(/\.md$/, '')

export type Chapter = { id: string; title: string; text: string; /** The folder that its links start from */ folder: string }
const titleOf = (text: string) => text.match(/^# (.+)$/m)?.[1] ?? 'Docs'
export const chapters = new Map<string, Chapter>([
  ...Object.entries(files).map(([path, text]): [string, Chapter] => [idOf(path), { id: idOf(path), title: titleOf(text), text, folder: 'docs/app' }]),
  [NEWS, { id: NEWS, title: 'What is new', text: changelog.replace(/^# .+$/m, '# What is new'), folder: '' }],
])
export const FRONT = chapters.get('README')!

/** The same as GitHub makes for a heading, so that a link works in both places. */
export const anchorOf = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')

function resolve(folder: string, path: string) {
  const parts = folder ? folder.split('/') : []
  for (const part of path.split('/')) part === '..' ? parts.pop() : part !== '.' && parts.push(part)
  return parts.join('/')
}

export type Target = { page: string; at: string | null } | { url: string; file: string | null }
/** Where a link in a chapter leads: to another chapter, or out of the app. */
export function targetOf(from: Chapter, href: string): Target {
  if (/^https?:/.test(href)) return { url: href, file: null }
  const [path, at = null] = href.split('#')
  if (!path) return { page: from.id, at }
  const file = resolve(from.folder, path)
  if (file === 'CHANGELOG.md') return { page: NEWS, at }
  const id = file.startsWith('docs/app/') ? idOf(file) : null
  if (id && chapters.has(id)) return { page: id === 'README' ? '' : id, at }
  return { url: `${REPOSITORY}${file}${at ? `#${at}` : ''}`, file }
}
export const pictureOf = (from: Chapter, src: string) => pictures[`../../${resolve(from.folder, src)}`]

/** The list of chapters is the front page itself: a heading, and a link for each. */
export const contents = FRONT.text.split(/^## /m).slice(1).map((part) => ({
  name: part.split('\n')[0],
  chapters: [...part.matchAll(/^- \[[^\]]+\]\(([^)]+)\)/gm)].flatMap(([, href]) => {
    const target = targetOf(FRONT, href)
    return 'page' in target ? chapters.get(target.page)! : []
  }),
}))
export const inOrder = contents.flatMap((c) => c.chapters)

const plain = (text: string) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`|]|^- |-{3,}/gm, ' ').replace(/\s+/g, ' ').trim()
const sections = inOrder.flatMap((chapter) =>
  chapter.text.split(/^(?=#{2,3} )/m).map((part) => {
    const heading = part.match(/^#{2,3} (.+)$/m)?.[1] ?? null
    return { chapter, heading, text: plain(part.replace(/^#+ .+$/m, '')) }
  }),
)
export type Hit = { chapter: Chapter; heading: string | null; snippet: string }
/** Every part of a chapter with all of the words. Those with one in a title come first. */
export function find(query: string, most = 12): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return sections
    .flatMap(({ chapter, heading, text }) => {
      const title = `${chapter.title} ${heading ?? ''}`.toLowerCase()
      const lower = text.toLowerCase()
      if (!words.every((w) => title.includes(w) || lower.includes(w))) return []
      const at = Math.max(0, ...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).slice(0, 1))
      const start = at < 60 ? 0 : text.lastIndexOf(' ', at - 40) + 1
      return [{ chapter, heading, snippet: `${start ? '… ' : ''}${text.slice(start, start + 160)}${text.length > start + 160 ? ' …' : ''}`, rank: words.filter((w) => title.includes(w)).length }]
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, most)
}
