import { readFileSync } from 'node:fs'

// "node scripts/release-notes.ts v0.2.0" prints what CHANGELOG.md says about that version. It fails if there is nothing, or if package.json has another version.

const tag = process.argv[2] ?? ''
const version = tag.replace(/^v/, '')
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const fail = (why: string): never => {
  console.error(why)
  process.exit(1)
}

const { version: current } = JSON.parse(read('package.json')) as { version: string }
if (current !== version) fail(`The tag is ${tag}, but package.json says ${current}.`)
// "## 0.2.0 (2027-01-15)"
const section = read('CHANGELOG.md').split(/^## /m).slice(1).find((s) => s.split(/\s/, 1)[0] === version)
const notes = section?.slice(section.indexOf('\n')).trim()
if (!notes) fail(`CHANGELOG.md has nothing about ${version}.`)
console.log(notes)
