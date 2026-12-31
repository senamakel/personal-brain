import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { gql } from '@/lib/api'

/** Dark enough for white text on it. */
export const BUBBLES = { blue: '#0a66d0', green: '#0b7a46', violet: '#6d43d9', orange: '#b04a00', pink: '#c02063', grey: '#3a3a3a' }
/** Their colours are in src/index.css. */
export const THEMES = { graphite: 'Warm graphite', black: 'Black', plum: 'Plum' }
const SIZES = { small: '93.75%', normal: '100%', large: '112.5%' }
export type Appearance = { theme: keyof typeof THEMES; bubble: keyof typeof BUBBLES; text: keyof typeof SIZES; motion: 'on' | 'off'; galaxy: 'colours' | 'white' }
export const DEFAULTS: Appearance = { theme: 'graphite', bubble: 'blue', text: 'normal', motion: 'on', galaxy: 'colours' }
const ALLOWED = { theme: Object.keys(THEMES), bubble: Object.keys(BUBBLES), text: Object.keys(SIZES), motion: ['on', 'off'], galaxy: ['colours', 'white'] }

/** Only what we know. The file can be edited by hand, or come from another version. */
export const clean = (from: unknown): Appearance => {
  const known = Object.entries((from ?? {}) as object).filter(([k, v]) => Object.hasOwn(ALLOWED, k) && ALLOWED[k as keyof Appearance].includes(v))
  return { ...DEFAULTS, ...Object.fromEntries(known) }
}

/** Remembered in the browser as well, so that a page doesn't change its look while it loads. */
export const useAppearance = create<Appearance>()(persist(() => DEFAULTS, { name: 'superbrain-appearance', merge: (saved) => clean(saved) }))

export const isStill = () => useAppearance.getState().motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches

function show({ theme, bubble, text, motion }: Appearance) {
  const { style, dataset } = document.documentElement
  style.setProperty('--bubble', BUBBLES[bubble])
  style.fontSize = text === 'normal' ? '' : SIZES[text]
  dataset.motion = motion
  dataset.theme = theme
}
// Before the first page is drawn, so that it doesn't start in another theme.
if (typeof document !== 'undefined') show(useAppearance.getState())

/** Shows it now, and takes over what the file says, such as after a change in another browser. */
export async function loadAppearance() {
  useAppearance.subscribe(show)
  try {
    const { settings } = await gql<{ settings: { appearance: object } }>('{ settings { appearance } }')
    if (Object.keys(settings.appearance).length) useAppearance.setState(clean(settings.appearance))
  } catch {
    // The page says already that the API is gone.
  }
}
