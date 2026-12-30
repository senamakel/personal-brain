import { createHash } from 'node:crypto'
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min'
import type { NameSource } from '../ingest/sources/types.ts'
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

const MAX_NAME = 100
/** A name without any phone number or email in it. Undefined if nothing is left. */
export function cleanName(raw: string | null | undefined) {
  const name = (raw ?? '').replace(/[\p{Cf}\p{Cc}]/gu, '').replace(/\S+@\S+\.\S+/g, '').replace(/\+?\d[\d\s().\u00a0-]{5,}\d/g, '').replace(/\s+/g, ' ').trim()
  return /\p{L}/u.test(name) ? name.slice(0, MAX_NAME) : undefined
}

export type Named = { name: string; nameSource: NameSource }
/**
 * The first of these that is a name. Names go to models and numbers must not, so somebody without one gets a
 * made-up one that stays the same.
 */
export function nameFrom(id: string, ...candidates: (Named | undefined)[]): Named {
  for (const candidate of candidates) {
    const name = cleanName(candidate?.name)
    if (name) return { name, nameSource: candidate!.nameSource }
  }
  return { name: `Unknown ${createHash('sha256').update(id).digest('hex').slice(0, 6)}`, nameSource: 'none' }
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

