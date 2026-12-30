import { useBrain } from '@/store'
import { isPrivateTag } from '@/lib/tags'

export type Someone = { id: string; name: string; source: string }
export type PrivacyChange = { changed: number; sameElsewhere: Someone[] }

/** Keeps people away from every model, or lets them back in. Null if it failed, and the page then says why. */
export async function setAiPrivate(people: string[], on: boolean): Promise<PrivacyChange | null> {
  const data = await useBrain.getState().change<{ setAiPrivate: PrivacyChange }>(
    'mutation ($people: [ID!]!, $on: Boolean!) { setAiPrivate(people: $people, private: $on) { changed sameElsewhere { id name source } } }',
    { people, on },
  )
  // The server takes off the tag that means the same.
  if (data && !on)
    useBrain.setState((s) => {
      const tags = new Map(s.tags)
      for (const id of people) if (tags.get(id)?.some(isPrivateTag)) tags.set(id, tags.get(id)!.filter((t) => !isPrivateTag(t)))
      return { tags }
    })
  return data?.setAiPrivate ?? null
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
