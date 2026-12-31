/** Why a model service said no: about every request (the key, the credit, the model), or only about what was in this one. */
export type Refusal = 'everything' | 'input'

/** Services say this with a 400 as well as a 404. */
const NO_MODEL = /not a valid model|invalid model|unknown model|model\b.{0,120}\b(?:not found|does(?: not|n't) exist|is(?: not|n't) (?:available|supported))/i
export const NO_BUDGET = /budget|credit|quota|\blimit\b|\$\d/i
/** A 403 is mostly about the key. These are the words of a content filter. */
const FLAGGED = /flagged|moderat|content.?(?:filter|policy)|guardrail|\bblocked\b|prompt injection/i

/** Null if trying the same again can help: too many requests, a timeout, or trouble on their side. */
export function refusalOf(status: number, body: unknown): Refusal | null {
  if (!(status >= 400 && status < 500) || status === 408 || status === 409 || status === 425 || status === 429) return null
  const error = ((body as { error?: unknown } | null)?.error ?? body ?? {}) as { message?: unknown; metadata?: { reasons?: unknown; flagged_input?: unknown; patterns?: unknown; limit_source?: unknown } }
  const message = typeof error === 'string' ? error : String(error.message ?? '')
  const { reasons, flagged_input: flagged, patterns, limit_source: limit } = (typeof error === 'object' && error.metadata) || {}
  if (status === 401 || status === 402 || status === 404) return 'everything'
  if (status === 403) return !limit && (reasons || flagged || patterns || (FLAGGED.test(message) && !NO_BUDGET.test(message))) ? 'input' : 'everything'
  return NO_MODEL.test(message) ? 'everything' : 'input'
}

/** This many in a row, of different texts, are not about the texts any more. */
export const MAX_IN_A_ROW = 5
