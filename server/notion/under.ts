import { HIDDEN_SECRET, namesSecret } from '../ingest/secrets.ts'
import { isPrivate } from '../props.ts'

// A password often stands alone, and only the title, the toggle or the heading above it says what it is. hideSecrets sees one text at a time
// and can't know. So what is under such a label is hidden here, before the two are taken apart.

export const bare = (text: string) => text.replace(/[*_`~]/g, '').trim()

/** Backup codes and the like: short lines without a real word. */
export const CODE_LIKE = /^(?=.*\d)[\w-]{4,24}(?:[ -][\w-]{4,24})?$|^[A-Z2-7]{8,}$/
export const CODES = /\b(?:back-?up|recovery|2fa|two-factor|one-time)\b[^\n]{0,20}\bcodes?\b/i

/** What namesSecret doesn't know: "Bank PIN", "Door code", "Logins" and some plurals. */
const MORE = /^\P{L}*(?:(?:my|the|our|bank|card|phone|iphone|sim|atm|(?:credit|debit|sim|bank) card) ){0,2}(?:passwörter|kennwörter|mots de passe|senhas|wachtwoorden|pins?|pin ?(?:codes?|numbers?)|logins|(?:[\p{L}\p{N}]+ )?(?:door|gate|entry|alarm|safe|unlock|lock|garage|access) ?(?:codes?|pins?))\P{L}*$/iu
/** "Password for the wifi" */
const WHAT_FOR = /\s+(?:for|of|to|at|from|für|von|para|del?|pour|du)\s+\S+(?:\s+\S+){0,3}$/iu
const AND = /\s*(?:[&+,/]|\s(?:and|und|y|et)(?=\s))\s*/iu
const isLabel = (text: string) => namesSecret(text) || (text.length <= 60 && MORE.test(text))
/** Whether a title or line only says that what comes with it is secret. "Password manager comparison" is about something else. */
export function namesSecretThing(text: string): boolean {
  const label = text.trim().replace(/[:：]$/, '')
  if (!label || label.length > 80) return false
  return isLabel(label) || isLabel(label.replace(WHAT_FOR, '')) || (AND.test(label) && label.split(AND).filter(Boolean).every(isLabel))
}

/**
 * What a text is under. "secrets": everything short is one. "codes": only what looks like a code. "short": further below a heading, where only
 * short lines with something like a password in them count.
 */
export type Under = 'secrets' | 'codes' | 'short'
export const under = (label: string): Under | undefined => (CODES.test(label) && label.length < 80 ? 'codes' : namesSecretThing(label) ? 'secrets' : undefined)

const SAFE = /^(?:https?:\/\/\S+|[^\s@]+@[\w-]+(?:\.[\w-]+)+|\[[^\]]*\]\(https?:\/\/[^\s)]+\)|\[secret\])$/i
const ORDINARY = /^(?:(?:19|20)\d\d|\d+(?:st|nd|rd|th|am|pm|min|h|gb|mb|km|kg|cm|mm|m))$/i
/** "sunshine9", "a!b?c" or "482913", but not "2026", "10th" or a link. */
function looksSecret(word: string) {
  const core = word.replace(/^[("'`*_[]+|[)\]"'`*_.,;:!?]+$/g, '')
  if (core.length < 4 || SAFE.test(core) || SAFE.test(word) || ORDINARY.test(core)) return false
  return (/\p{L}/u.test(core) && /\d/.test(core)) || /[\p{L}\d][@#$%^&*!?=+~]+[\p{L}\d]/u.test(core) || /^\d{4,}$/.test(core)
}
const hideWords = (text: string) => text.replace(/\S+/g, (word) => (looksSecret(word) ? HIDDEN_SECRET : word))
const isShort = (text: string) => text.split(/\s+/).length <= 4

/** Hiding a line must never take away the #private that keeps a note from a model. */
export const keepPrivate = (before: string, after: string) =>
  isPrivate({ title: '', body: before, props: {} }) && !isPrivate({ title: '', body: after, props: {} }) ? `${after} #private` : after

function hideLine(line: string, inside: Under, isName: boolean) {
  const [, mark, text] = /^(\s*(?:(?:[-*•>]|\d{1,2}[.)])\s+)*)(.*)$/s.exec(line)!
  if (!text.trim() || SAFE.test(text.trim())) return line
  if (inside === 'codes') return CODE_LIKE.test(bare(text)) ? mark + HIDDEN_SECRET : line
  if (inside === 'short') return isShort(text) ? mark + hideWords(text) : line
  if (isName || namesSecretThing(bare(text)) || !isShort(text)) return mark + hideWords(text)
  // "Netflix: sunshine" may still say what it is for.
  const [, name, value] = /^([^:]{1,40}:)\s+(.+)$/.exec(text) ?? []
  return mark + (name && !looksSecret(name) ? `${name} ${SAFE.test(value) ? value : HIDDEN_SECRET}` : HIDDEN_SECRET)
}
/** Hides what is secret in a text because of what it is under. A name, such as "Netflix" with its password inside, stays. */
export const hideUnder = (text: string, inside: Under, isName = false) => text.split('\n').map((l) => keepPrivate(l, hideLine(l, inside, isName))).join('\n')
export const hideShort = (text: string) => hideUnder(text, 'short')
