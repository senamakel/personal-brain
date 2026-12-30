import { createReadStream, existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DeviceError } from '../device/snapshot.ts'
import { readZip, type Entry } from './zip.ts'

/** The parts of an export that are read. Everything else in it is never opened. */
export type Takeout = {
  /** Mail: usually one file, but Google makes several for a label or if you asked for that. */
  mboxes: Entry[]
  contacts: Entry[]
  chat: Entry[]
}

const PIECE = 8 * 1024 * 1024
const onDisk = (name: string, path: string): Entry => ({
  name, size: statSync(path).size, read: () => readFileSync(path), stream: () => createReadStream(path, { highWaterMark: PIECE }),
})

/** Files of an unzipped export. Links are not followed: they could lead anywhere. */
function* filesIn(folder: string, prefix: string): Generator<Entry> {
  for (const file of readdirSync(folder)) {
    const path = join(folder, file)
    const stat = lstatSync(path)
    if (stat.isDirectory()) yield* filesIn(path, `${prefix}${file}/`)
    else if (stat.isFile()) yield onDisk(`${prefix}${file}`, path)
  }
}

/**
 * Finds the mail, contacts and chats in a folder with the files you downloaded from Google Takeout, zipped or not. Mail over 2 GB
 * comes as a file of its own next to the zips.
 */
export function openTakeout(path: string): Takeout {
  if (!existsSync(path)) throw new DeviceError('There is no such file or folder.')
  const files = statSync(path).isDirectory() ? readdirSync(path).map((f) => join(path, f)) : [path]
  const entries: Entry[] = []
  for (const file of files) {
    if (/\.zip$/i.test(file)) entries.push(...readZip(file))
    else if (/\.mbox$/i.test(file) && lstatSync(file).isFile()) entries.push(onDisk('Takeout/Mail/loose.mbox', file))
  }
  const folder = [join(path, 'Takeout'), path].find((p) => existsSync(join(p, 'Mail')) || existsSync(join(p, 'Contacts')) || existsSync(join(p, 'Google Chat')))
  if (folder) for (const name of ['Mail', 'Contacts', 'Google Chat']) if (existsSync(join(folder, name))) entries.push(...filesIn(join(folder, name), `Takeout/${name}/`))
  const found = {
    // By what is in them, because Google translates the names of folders.
    mboxes: entries.filter((e) => /^Takeout\/[^/]+\/[^/]+\.mbox$/i.test(e.name)),
    contacts: entries.filter((e) => /^Takeout\/[^/]+\/[^/]+\/[^/]+\.vcf$/i.test(e.name)),
    chat: entries.filter((e) => /^Takeout\/Google Chat\/(?:Groups|Users)\/[^/]+\/(?:messages|group_info|user_info)\.json$/.test(e.name)),
  }
  if (!found.mboxes.length && !found.contacts.length && !found.chat.length) throw new DeviceError('No mail, contacts or chats from Google Takeout in there. Expected the folder with the .zip and .mbox files you downloaded.')
  return found
}
