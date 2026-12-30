export type ModelUse = 'LLM' | 'AGENT' | 'CHAT' | 'EMBED'
export type From = 'FILE' | 'ENV' | null
export type SettingKey = { name: string; from: From; ending: string | null }
export type ModelSetting = { use: ModelUse; model: string | null; from: From; sameAs: ModelUse | null; host: string | null; embedded: boolean | null }
export type ModelChoice = { id: string; name: string; input: number | null; output: number | null; context: number | null; hosts: { id: string; name: string }[]; tip: string | null }
export type Tested = { ok: boolean; ms: number; message: string }
export type Settings = {
  path: string; problem: string | null; service: 'openrouter' | 'local' | 'remote'; baseUrl: string; warning: string | null; ready: boolean
  keys: SettingKey[]; models: ModelSetting[]; updateCheck: boolean
}

const dollars = (n: number) => `$${n < 0.1 ? Number(n.toFixed(3)) : n.toFixed(2)}`
/** "$0.03 in, $0.12 out for a million tokens" */
export function priceOf({ input, output }: Pick<ModelChoice, 'input' | 'output'>) {
  if (input === null) return ''
  if (!input && !output) return 'free'
  return output ? `${dollars(input)} in, ${dollars(output)} out per million tokens` : `${dollars(input)} per million tokens`
}

const MAX_SHOWN = 60
/** Those that have every word somewhere in their name. */
export function matchModels(choices: ModelChoice[], search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return choices.filter((c) => words.every((w) => `${c.id} ${c.name}`.toLowerCase().includes(w))).slice(0, words.length ? MAX_SHOWN : choices.length)
}

export const LOCAL_SERVICES = [
  { name: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
]
/** The same address, also as Docker calls this computer. */
export const sameAddress = (a: string, b: string) => {
  const tidy = (url: string) => url.replace(/\/+$/, '').replace(/\/\/(?:localhost|host\.docker\.internal)(?=[:/]|$)/, '//127.0.0.1')
  return tidy(a) === tidy(b)
}
