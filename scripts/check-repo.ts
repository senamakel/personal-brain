import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

// This repository is public and sits next to somebody's private data. Fails if a file is committed that looks like an
// export, a database or a key, and if a link in the documentation leads nowhere.

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const PRIVATE = [
  /^data\/(?!\.gitkeep$)/, /(^|\/)\.env(\.(?!example$)[^/]*)?$/, /\.(db|sqlite3?|jsonl|mbox|emlx|vcf|pem|key|p12)(-\w+)?$/i,
  /(^|\/)(result\.json|Connections\.csv|messages\.csv|Profile\.csv)$/, /LinkedInDataExport|(^|\/)(ChatExport|DataExport)_|takeout-.*\.zip|(^|\/)Takeout\//i,
]
const problems = files.filter((f) => PRIVATE.some((p) => p.test(f))).map((f) => `${f} looks like private data. Remove it, and rewrite the history if it was pushed.`)

for (const file of files.filter((f) => f.endsWith('.md'))) {
  const text = readFileSync(file, 'utf8').replace(/^```[^]*?^```/gm, '')
  for (const [, link, src] of text.matchAll(/\]\(([^()\s]+)\)|src="([^"]+)"/g)) {
    const path = (link ?? src).split('#')[0]
    if (path && !/^[a-z][a-z+.-]*:/i.test(path) && !existsSync(normalize(join(dirname(file), decodeURI(path))))) problems.push(`${file} links to ${path}, which isn't there.`)
  }
}

for (const p of problems) console.error(p)
if (problems.length) process.exit(1)
console.log(`${files.length} files, none of them private, and every link leads somewhere.`)
