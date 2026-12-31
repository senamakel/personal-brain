import { createReadStream, existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { DeviceError } from '../device/snapshot.ts'
import { readZip, type Entry } from './zip.ts'

/** The parts of an export that are read. Everything else in it is never opened. */
export type Takeout = {
  /** Mail: usually one file, but Google makes several for a label or if you asked for that. */
  mboxes: Entry[]
  contacts: Entry[]
  chat: Entry[]
  /** Notes from Keep, one JSON file each */
  keep: Entry[]
  drive: Entry[]
}

const PIECE = 8 * 1024 * 1024
const onDisk = (name: string, path: string): Entry => ({
  name, size: statSync(path).size, modified: statSync(path).mtime, read: () => readFileSync(path), stream: () => createReadStream(path, { highWaterMark: PIECE }),
})

/** Files of an unzipped export. Links are not followed: they could lead anywhere. */
function* filesIn(folder: string, prefix: string): Generator<Entry> {
  for (const file of readdirSync(folder)) {
    const [path, name] = [join(folder, file), `${prefix}${file}`]
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      // Only these go deeper than the folder of a label. There can be very many photos.
      if (/^Takeout\/(?:(?:Google )?Drive|Google Chat)\//.test(`${name}/`) || name.split('/').length <= 3) yield* filesIn(path, `${name}/`)
    } else if (stat.isFile() && MAYBE.test(name)) yield onDisk(name, path)
  }
}
/** What openTakeout looks at, wherever it is. Google translates the names of folders. */
const MAYBE = /^Takeout\/(?:(?:Google )?Drive\/|Google Chat\/|[^/]+\/(?:[^/]+\/)?[^/]+\.(?:mbox|vcf|json|html)$)/i

/** Unzipped exports in a folder, or the one that it is. A second zip becomes "Takeout 2" on a Mac. */
function unzipped(path: string) {
  if (!statSync(path).isDirectory()) return []
  const inside = readdirSync(path).filter((f) => /^Takeout(?:[ -]\(?\d+\)?)?$/.test(f)).map((f) => join(path, f)).filter((p) => statSync(p, { throwIfNoEntry: false })?.isDirectory())
  const itself = /^Takeout/.test(basename(resolve(path))) || FOLDERS.some((name) => existsSync(join(path, name)))
  return inside.length ? inside : itself ? [path] : []
}

/** Keep's folder has another name in every language, but each note in it is there twice: as .html and as .json. */
function keepFiles(entries: Entry[]) {
  const names = new Set(entries.map((e) => e.name))
  const folders = new Map<string, Entry[]>()
  for (const e of entries) {
    const [, folder] = /^Takeout\/([^/]+)\/[^/]+\.json$/i.exec(e.name) ?? []
    if (folder) folders.set(folder, [...(folders.get(folder) ?? []), e])
  }
  return [...folders].flatMap(([folder, files]) => (folder === 'Keep' || files.filter((e) => names.has(e.name.replace(/json$/i, 'html'))).length > files.length / 2 ? files : []))
}

const FOLDERS = ['Mail', 'Contacts', 'Google Chat', 'Keep', 'Drive', 'Google Drive']

/**
 * Finds the mail, contacts, chats, notes and documents in a folder with the files you downloaded from Google Takeout, zipped or not. Mail over 2 GB
 * comes as a file of its own next to the zips.
 */
export function openTakeout(path: string): Takeout {
  if (!existsSync(path)) throw new DeviceError('There is no such file or folder.')
  const files = statSync(path).isDirectory() ? readdirSync(path).map((f) => join(path, f)) : [path]
  const entries: Entry[] = []
  for (const file of files) {
    if (/\.zip$/i.test(file)) {
      for (const e of readZip(file)) entries.push(e) // not all at once, which would be too many arguments
    } else if (/\.mbox$/i.test(file) && lstatSync(file).isFile()) entries.push(onDisk('Takeout/Mail/loose.mbox', file))
  }
  for (const folder of unzipped(path)) for (const e of filesIn(folder, 'Takeout/')) entries.push(e)
  const found = {
    // By what is in them, because Google translates the names of folders.
    mboxes: entries.filter((e) => /^Takeout\/[^/]+\/[^/]+\.mbox$/i.test(e.name)),
    contacts: entries.filter((e) => /^Takeout\/[^/]+\/[^/]+\/[^/]+\.vcf$/i.test(e.name)),
    chat: entries.filter((e) => /^Takeout\/Google Chat\/(?:Groups|Users)\/[^/]+\/(?:messages|group_info|user_info)\.json$/.test(e.name)),
    keep: keepFiles(entries),
    drive: entries.filter((e) => /^Takeout\/(?:Google )?Drive\/./.test(e.name)),
  }
  if (Object.values(found).every((list) => !list.length)) throw new DeviceError('No mail, contacts, chats, notes or documents from Google Takeout in there. Expected the folder with the .zip and .mbox files you downloaded.')
  return found
}
