import { useBrain } from '@/store'

export type Someone = { id: string; name: string; source: string }
/** The earlier tags of somebody who had #private taken off */
export type EarlierTags = { person: string; tags: string[] }
/** `people` and `tags` are what it takes to undo it. */
export type PrivacyChange = { people: string[]; tags: EarlierTags[]; sameElsewhere: Someone[] }

/** Keeps people away from every model, or lets them back in. `undo` is only for taking a change back. Null if it failed, and the page then says why. */
export async function setAiPrivate(people: string[], on: boolean, undo: EarlierTags[] | null = null): Promise<PrivacyChange | null> {
  const data = await useBrain.getState().change<{ setAiPrivate: Omit<PrivacyChange, 'people'> & { people: { id: string; tags: string[] }[] } }>(
    'mutation ($people: [ID!]!, $on: Boolean!, $tags: [PersonTagsInput!]) { setAiPrivate(people: $people, private: $on, tags: $tags) { people { id tags } tags { person tags } sameElsewhere { id name source } } }',
    { people, on, tags: undo },
  )
  if (!data) return null
  const { people: changed, ...rest } = data.setAiPrivate
  // The tag that means the same comes and goes with it.
  useBrain.setState((s) => ({ tags: new Map([...s.tags, ...changed.map((p) => [p.id, p.tags] as const)]) }))
  return { ...rest, people: changed.map((p) => p.id) }
}

export const setAiSource = (source: string, on: boolean) =>
  useBrain.getState().change('mutation ($source: String!, $on: Boolean!) { setAiSource(source: $source, on: $on) { on } }', { source, on })

/** 3140000 -> "about 3.1 million" */
export const roughly = (n: number) => (n < 1000 ? String(n) : `about ${n < 1e6 ? `${Math.round(n / 1000).toLocaleString('en')},000` : `${(n / 1e6).toFixed(1)} million`}`)
export const price = (cost: number | null) => (cost === null ? 'cost unknown for the models you chose' : cost === 0 ? 'free' : cost < 0.01 ? 'less than $0.01' : `about $${cost.toFixed(2)}`)

export type Destination = { use: string; model: string; host: string; kind: 'openrouter' | 'local' | 'remote' }
/** Who gets the texts, in words. */
export function whereItGoes(destinations: Destination[]) {
  const of = (kind: Destination['kind']) => destinations.filter((d) => d.kind === kind)
  const names = (list: Destination[]) => list.map((d) => d.use.toLowerCase()).join(', ')
  const hosts = [...new Set(of('remote').map((d) => d.host))].join(', ')
  const openRouter = 'only through OpenRouter, to hosts that keep nothing and don’t train on it (zero data retention)'
  const local = 'only to models on this computer'
  if (destinations.length === 0) return { text: 'No model is set up yet, so nothing can be sent.', warning: null }
  return {
    text:
      of('local').length === destinations.length ? `It goes ${local}.`
      : of('openrouter').length === destinations.length ? `It goes ${openRouter}.`
      : [of('openrouter').length && `Goes ${openRouter}: ${names(of('openrouter'))}.`, of('local').length && `Goes ${local}: ${names(of('local'))}.`].filter(Boolean).join(' '),
    warning: hosts ? `Goes to ${hosts}: ${names(of('remote'))}. That is neither this computer nor OpenRouter, so nobody here can promise that it isn’t kept or trained on.` : null,
  }
}

/** Adds or takes off your tag "private". Taking it off also opens a note that only waits for the next import. */
export const setNotePrivate = (id: string, on: boolean) =>
  useBrain.getState().change('mutation ($id: ID!, $on: Boolean!) { setNotePrivate(id: $id, on: $on) { id } }', { id, on })
