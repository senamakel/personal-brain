export type Fact = { kind: string; value: string }

const TRACKING = /^(?:utm_\w+|fbclid|gclid|igsh|si|trk|ref_src)$/

/** Pulls out what needs no model: emails, links and international phone numbers. */
export function extractRules(text: string): Fact[] {
  const facts: Fact[] = []
  const urls = text.match(/https?:\/\/(?:\[secret\]|[^\s<>"'\]])+/g) ?? []
  for (const raw of urls) {
    const url = URL.parse(raw.replace(/[.,;:!?)]+$/, ''))
    if (!url) continue
    for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key)
    facts.push({ kind: 'link', value: url.href })
  }

  const rest = text.replace(/https?:\/\/\S+/g, ' ')
  // Every part has a limit or a clear start, so that a long text without spaces can't make these slow.
  for (const email of rest.match(/(?<![\w.+-])[\w.+-]{1,100}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi) ?? [])
    facts.push({ kind: 'email', value: email.toLowerCase() })
  for (const phone of rest.match(/(?<![\w+])\+\d[\d\s().-]{6,20}\d/g) ?? []) {
    const digits = phone.replace(/\D/g, '')
    if (digits.length >= 8 && digits.length <= 15) facts.push({ kind: 'phone', value: `+${digits}` })
  }
  return facts
}
