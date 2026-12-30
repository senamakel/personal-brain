/** The fact kinds worth acting on, and the colour each one has everywhere in the UI. */
export const SIGNALS = {
  need: { label: 'Needs', color: '#ffb347' },
  offer: { label: 'Offers', color: '#3ee6b5' },
  plan: { label: 'Plans', color: '#ff6b81' },
} as const

export type SignalKind = keyof typeof SIGNALS
export const SIGNAL_KINDS = Object.keys(SIGNALS) as SignalKind[]
export const isSignal = (kind: string): kind is SignalKind => Object.hasOwn(SIGNALS, kind)

/** Every other kind of fact, in the order they are offered as filters. */
export const OTHER_KINDS = ['relationship', 'interest', 'skill', 'location', 'role', 'company', 'link', 'email', 'phone']

const PLURALS: Record<string, string> = { company: 'Companies' }
export const kindName = (kind: string) =>
  isSignal(kind) ? SIGNALS[kind].label : (PLURALS[kind] ?? `${kind.charAt(0).toUpperCase()}${kind.slice(1)}s`)

/** People and facts that carry no signal. */
export const NEUTRAL = '#6d8ba5'
export const kindColor = (kind: string) => (isSignal(kind) ? SIGNALS[kind].color : NEUTRAL)
