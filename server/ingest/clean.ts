import { decodeEntities, htmlToMarkdown, isHtml } from './html.ts'

/** Raise this after changing anything here: the next run then cleans every message again, for free. */
export const CLEAN_VERSION = 2

const CODE_LINE =
  /^\s*(?:import [\w.]+(?: as \w+)?|from [\w.]+ import .+|(?:import|export|const|let|var|function|def|class|return|if|for|while|elif|else|try|catch|except|public|private|fn|func|package|#include|SELECT|INSERT|UPDATE)\b.*[;:{}()=]|at \S+ ?\(.*\)|File ".*", line \d+|\$ \S+|[{}()[\];,]+|.*[;{}]|<\/?\w+[^>]*>)\s*$/

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g,
  /\b(?:0x)?[a-fA-F0-9]{64}\b/g,
]

/** Characters nobody sees, which hide text from our rules and cost tokens. The joiners stay inside emoji and scripts that need them. */
const stripInvisible = (text: string) =>
  text
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu, '')
    .replace(/(?<![^\0-\x7f])[\u200c\u200d]+|[\u200c\u200d]+(?![^\0-\x7f])/g, '')
    .replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ')
    // Fake bold letters, popular on LinkedIn, that no search would find.
    .replace(/[\u{1d400}-\u{1d7ff}]/gu, (c) => c.normalize('NFKC'))

/** Replaces unfenced code: three or more code-looking lines in a row. */
function stripCodeLines(text: string) {
  const out: string[] = []
  let run: string[] = []
  const flush = () => {
    if (run.filter((l) => l.trim()).length >= 3) out.push('[code]')
    else out.push(...run)
    run = []
  }
  for (const line of text.split('\n')) {
    // Not on very long lines, where this expression takes forever.
    if ((line.length <= 1_000 && CODE_LINE.test(line)) || (run.length > 0 && !line.trim())) run.push(line)
    else {
      flush()
      out.push(line)
    }
  }
  flush()
  return out.join('\n')
}

const FOOTER_LINE =
  /^\W*(?:sent (?:from|via|with) (?:my |mail |outlook|yahoo|proton|linkedin|superhuman|spark).{0,60}|get outlook for .{0,30}|von meinem .{1,30} gesendet|envoyé de(?:puis)? mon .{1,30}|enviado (?:desde|do) (?:mi|meu) .{1,30}|unsubscribe(?: here)?|view (?:this email )?in (?:your )?browser)\W*$/i
const DISCLAIMER = /^\W*(?:confidentiality notice|(?:this|the) (?:e-?mail|message)\b[^]{0,200}\b(?:confidential|intended (?:solely|only)))/i
const MAX_SIGNATURE = 600

/** Drops signatures, legal footers and paragraphs that say the same thing again. */
function stripBoilerplate(text: string) {
  const seen = new Set<string>()
  return text
    .replace(/\n-- ?\n([^]*)$/, (all, signature: string) => (signature.length <= MAX_SIGNATURE ? '' : all))
    .split(/\n[ \t]*\n/)
    .map((paragraph) => paragraph.split('\n').filter((line) => line.length > 200 || !FOOTER_LINE.test(line)).join('\n'))
    .filter((paragraph) => {
      if (DISCLAIMER.test(paragraph)) return false
      const words = paragraph.trim()
      if (words.length < 40) return true
      return !seen.has(words) && seen.add(words)
    })
    .join('\n\n')
}

/** Turns a message as it was sent into plain Markdown, with code and stack traces as short placeholders. */
export function toMarkdown(text: string) {
  const unfenced = text
    .replace(/\r\n?/g, '\n')
    .replace(/\n?```[\s\S]*?(?:```\n?|$)/g, '\n[code]\n')
    .replace(/`[^`\n]{40,}`/g, '[code]')
  const markdown = isHtml(unfenced) ? stripCodeLines(htmlToMarkdown(unfenced)) : decodeEntities(stripCodeLines(unfenced))
  return stripBoilerplate(stripInvisible(markdown))
}

/** Final pass before the LLM: hides credentials, shortens links and drops blobs. */
export function compact(text: string) {
  let out = text
  for (const pattern of SECRETS) out = out.replace(pattern, '[secret]')
  return out
    // The address in a Markdown link ends at its bracket.
    .replace(/(?<=\]\()https?:\/\/[^\s)]+|https?:\/\/\S+/g, (url) => url.replace(/[?#].*?([).,;:!]*)$/, '$1'))
    .replace(/\S{200,}/g, '[blob]')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
