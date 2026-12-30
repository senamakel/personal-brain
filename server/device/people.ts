import { createHash } from 'node:crypto'
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min'
import type { Contact } from './types.ts'

/**
 * "+49 170 1234567" -> "+491701234567". A number without its country code could belong to two people in two
 * countries, so it only counts if you say which country it is from.
 */
export function toPhone(raw: string, country?: string) {
  const text = raw.normalize('NFKC').replace(/[\p{Cf}]/gu, '').trim().replace(/^00(?=[1-9])/, '+')
  if (!text.startsWith('+') && !country) return undefined
  const phone = parsePhoneNumberFromString(text, country as CountryCode | undefined)
  return phone?.isPossible() ? phone.number : undefined
}

export const toEmail = (raw: string) => {
  const email = raw.trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined
}

/** A phone number or email, in the one spelling used to compare them. */
export const toHandle = (raw: string, country?: string) => (raw.includes('@') ? toEmail(raw) : toPhone(raw, country))

/** Names go to models and numbers must not, so somebody without a name gets a made-up one that stays the same. */
export function nameFrom(id: string, ...candidates: (string | null | undefined)[]) {
  for (const candidate of candidates) {
    const name = (candidate ?? '').replace(/[\p{Cf}\p{Cc}]/gu, '').replace(/\S+@\S+\.\S+/g, '').replace(/\+?\d[\d\s().\u00a0-]{5,}\d/g, '').replace(/\s+/g, ' ').trim()
    if (/\p{L}/u.test(name)) return name
  }
  return `Unknown ${createHash('sha256').update(id).digest('hex').slice(0, 6)}`
}

/** Addresses of a team or a machine rather than of somebody. */
const ROLE = /^(?:accounts?|admin|billing|careers?|contact|events?|founders?|hello|help|hey|hi|hr|info|invoices?|it|jobs|legal|mail|marketing|me|office|ops|people|press|sales|service|support|talent|team|work)$/

/**
 * "ada.example@orbit.example" -> "Ada Example". Many invitations have nothing but an address. The domain stays out,
 * because names go to models and addresses must not. Undefined if it doesn't look like a name.
 */
export function nameFromEmail(email: string) {
  const words = email.split('@')[0].replace(/\+.*$/, '').split(/[._-]+/).map((w) => w.replace(/\d+$/, '')).filter(Boolean)
  if (!words.length || words.length > 3 || !words.every((w) => /^\p{L}+$/u.test(w)) || !words.some((w) => w.length > 2) || ROLE.test(words[0])) return undefined
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
}

const sameName = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Your address book, to look people up by exact phone number or email. */
export function addressBook(contacts: Contact[]) {
  const byHandle = new Map<string, Contact | null>()
  const byName = new Map<string, Contact[]>()
  for (const c of contacts) {
    // One number on two cards, such as a family's landline, says nothing about who it is.
    for (const handle of [...c.phones, ...c.emails]) byHandle.set(handle, byHandle.has(handle) && byHandle.get(handle) !== c ? null : c)
    const name = sameName(c.name)
    // A first name alone is no hint at all.
    if (name.includes(' ')) byName.set(name, [...(byName.get(name) ?? []), c])
  }
  return {
    size: contacts.length,
    has: (handle: string) => byHandle.has(handle),
    find: (handle: string) => byHandle.get(handle) ?? undefined,
    /** Somebody with the same full name. Only ever a suggestion: two people can share a name. */
    maybe: (name: string) => {
      const found = byName.get(sameName(name)) ?? []
      return found.length === 1 ? found[0] : undefined
    },
  }
}
export type AddressBook = ReturnType<typeof addressBook>

