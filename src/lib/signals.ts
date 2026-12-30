/** The fact kinds worth acting on, and the colour each one has everywhere in the UI. */
export const SIGNALS = {
  need: { label: 'Needs', color: '#ffb347' },
  offer: { label: 'Offers', color: '#3ee6b5' },
  plan: { label: 'Plans', color: '#ff6b81' },
} as const

export type SignalKind = keyof typeof SIGNALS
export const SIGNAL_KINDS = Object.keys(SIGNALS) as SignalKind[]
export const isSignal = (kind: string): kind is SignalKind => Object.hasOwn(SIGNALS, kind)
