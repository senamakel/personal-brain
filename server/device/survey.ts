import { existsSync, statSync } from 'node:fs'

/** Found on many Macs and possibly useful one day, but nothing is imported from them yet. */
export const NOT_IMPORTED: { label: string; path: string }[] = [
  { label: 'Mail', path: 'Library/Mail' },
  { label: 'iCloud Drive', path: 'Library/Mobile Documents/com~apple~CloudDocs' },
  { label: 'LINE', path: 'Library/Containers/jp.naver.line.mac' },
  { label: 'Signal', path: 'Library/Application Support/Signal' },
]

/** The size of a file, or of the biggest databases of a folder's app. Folders are not searched. */
export const sizeOf = (path: string) => (existsSync(path) && statSync(path).isFile() ? statSync(path).size : undefined)
