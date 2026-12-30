import { statSync } from 'node:fs'
import { jsonl } from './jsonl.ts'
import { linkedin } from './linkedin.ts'
import { telegram } from './telegram.ts'

/** To support a new source, add a reader here and to ../catalog.ts. */
export const sources = [linkedin, telegram, jsonl]

export function detectSource(path: string) {
  statSync(path) // throws a clear error if it doesn't exist
  const source = sources.find((s) => s.detect(path))
  if (!source)
    throw new Error(
      `Don't know how to read ${path}. Expected an unzipped LinkedIn export folder, a Telegram JSON export, or a .jsonl file.`,
    )
  return source
}
