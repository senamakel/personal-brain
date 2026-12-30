import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { thisSide } from './db-lock.ts'

// What you choose on the Settings page is kept in one file of yours, outside this folder, and used by every part of Superbrain, in
// Docker or not. The names are those of .env, which still works: the file wins where it says something.

/** For models, and safe to have in the environment of a server. */
export const MODEL_SETTINGS = [
  'OPENROUTER_API_KEY', 'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL', 'LLM_PROVIDER', 'AGENT_MODEL', 'AGENT_PROVIDER', 'CHAT_MODEL', 'CHAT_PROVIDER',
  'EMBED_BASE_URL', 'EMBED_API_KEY', 'EMBED_MODEL', 'EMBED_DIMENSIONS', 'EMBED_PROVIDER', 'UPDATE_CHECK',
] as const
/** Only the commands that import from these apps get them. */
export const isToken = (name: string) => /^(?:NOTION|SLACK)_TOKEN(?:_[A-Z0-9_]+)?$/.test(name)
export const isSecret = (name: string) => /_KEY$/.test(name) || isToken(name)
export const isSetting = (name: string) => (MODEL_SETTINGS as readonly string[]).includes(name) || isToken(name)

type Values = Record<string, string>
type File = {
  /** An empty text means "the default, whatever .env says". */
  settings: Values
  appearance: Record<string, unknown>
  /** What was chosen for the other AI services, for when you go back to one */
  services: Record<string, Values>
}
export class SettingsError extends Error {}

export const settingsPath = (env = process.env) => env.SUPERBRAIN_CONFIG || join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'superbrain', 'config.json')

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

export function readSettings(path = settingsPath()): File {
  if (!existsSync(path)) return { settings: {}, appearance: {}, services: {} }
  let file: unknown
  try {
    file = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Not the parser's message, which can quote a key.
    throw new SettingsError(`${path} can't be read as JSON. Correct it, or delete it to start again.`)
  }
  if (!isObject(file)) throw new SettingsError(`${path} must hold an object.`)
  const { settings, appearance, services } = file
  return {
    ...file,
    settings: Object.fromEntries(Object.entries(isObject(settings) ? settings : {}).filter((e): e is [string, string] => typeof e[1] === 'string')),
    appearance: isObject(appearance) ? appearance : {},
    services: (isObject(services) ? services : {}) as File['services'],
  }
}

function writeSettings(file: File, path: string) {
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    // Written next to it and then moved, so that nobody ever reads half a file.
    const half = `${path}.${process.pid}.tmp`
    try {
      writeFileSync(half, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
      chmodSync(half, 0o600)
      renameSync(half, path)
    } finally {
      rmSync(half, { force: true })
    }
  } catch (err) {
    throw new SettingsError(`Can't write ${path} (${(err as NodeJS.ErrnoException).code ?? 'unknown error'}). The folder has to belong to you.`)
  }
}

const HERE = /^(?:localhost|127\.0\.0\.1|\[::1\])$/
/** This computer has another name inside Docker, and the same file is read on both sides. */
export function reachable(url: string, side = thisSide()) {
  if (!URL.canParse(url)) return url
  const parsed = new URL(url)
  if (side === 'docker' && HERE.test(parsed.hostname)) parsed.hostname = 'host.docker.internal'
  else if (side === 'host' && parsed.hostname === 'host.docker.internal') parsed.hostname = '127.0.0.1'
  else return url
  return parsed.href.replace(/\/$/, '')
}

/** What the environment said before the file was put on top */
const originals = new WeakMap<object, Map<string, string | undefined>>()
export const fromEnv = (name: string, env = process.env) => (originals.get(env)?.has(name) ? originals.get(env)!.get(name) : env[name])

/** Puts the file on top of the environment, which everything reads at the moment it needs it. Tokens of apps only if asked for. */
export function applySettings({ env = process.env, path = settingsPath(env), tokens = false } = {}) {
  const { settings } = readSettings(path)
  const before = originals.get(env) ?? new Map<string, string | undefined>()
  originals.set(env, before)
  for (const name of new Set([...before.keys(), ...Object.keys(settings)])) {
    if (!isSetting(name) || (isToken(name) && !tokens)) continue
    if (!before.has(name)) before.set(name, env[name])
    const value = Object.hasOwn(settings, name) ? settings[name] : before.get(name)
    if (!value) delete env[name]
    else env[name] = name.endsWith('_BASE_URL') && Object.hasOwn(settings, name) ? reachable(value) : value
  }
}

/** For a server: applies the file now, and again when it changes. A broken file changes nothing. */
export function followSettings(env = process.env) {
  const path = settingsPath(env)
  const apply = () => {
    try {
      applySettings({ env, path })
    } catch (err) {
      console.error((err as Error).message)
    }
  }
  apply()
  // Asks for the time of the last change, because Docker doesn't pass on events from the host.
  watchFile(path, { interval: 2_000, persistent: false }, apply)
  return () => unwatchFile(path, apply)
}

const check = (name: string, value: unknown) => {
  if (!isSetting(name)) throw new SettingsError(`There is no setting ${name}`)
  if (value !== null && (typeof value !== 'string' || value.length > 500 || /[\s\p{Cc}]/u.test(value))) throw new SettingsError(`${name} must be a text without spaces`)
  if (name === 'EMBED_DIMENSIONS' && value && !/^[1-9]\d{0,4}$/.test(value as string)) throw new SettingsError('The number of dimensions must be a whole number')
}

/** Null takes a setting out of the file, so that .env or the default counts again. An empty text means the default. */
export function saveSettings(changes: Record<string, unknown>, { env = process.env, path = settingsPath(env) } = {}) {
  for (const [name, value] of Object.entries(changes)) check(name, value)
  const file = readSettings(path)
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) delete file.settings[name]
    else file.settings[name] = value as string
  }
  writeSettings(file, path)
  applySettings({ env, path })
}

/** Everything that only makes sense for one service: names of models, and a key that must never go to another one. */
const OF_SERVICE = MODEL_SETTINGS.filter((n) => n !== 'OPENROUTER_API_KEY' && n !== 'UPDATE_CHECK')
const OPENROUTER_NAME = 'openrouter'

/** Moves everything to another AI service: null is OpenRouter. What was chosen for the one before is kept for when you go back. */
export function useService(url: string | null, { env = process.env, path = settingsPath(env) } = {}) {
  if (url !== null && (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) || new URL(url).username || url.length > 300)) throw new SettingsError('Write the address with http:// or https://, such as http://127.0.0.1:11434/v1')
  const file = readSettings(path)
  const tidy = (u: string) => u.replace(/\/+$/, '')
  const now = tidy(file.settings.LLM_BASE_URL ?? fromEnv('LLM_BASE_URL', env) ?? '') || OPENROUTER_NAME
  const next = url === null ? OPENROUTER_NAME : tidy(url)
  if (now === next) return
  const pick = (from: Values) => Object.fromEntries(OF_SERVICE.filter((n) => Object.hasOwn(from, n)).map((n) => [n, from[n]]))
  file.services[now] = pick(file.settings)
  // Models and keys in .env belong to the service in .env, so they are covered up unless that is where this goes.
  const home = tidy(fromEnv('LLM_BASE_URL', env) ?? '') || OPENROUTER_NAME
  const blank = next === home ? {} : Object.fromEntries(OF_SERVICE.map((n) => [n, '']))
  for (const name of OF_SERVICE) delete file.settings[name]
  Object.assign(file.settings, blank, pick(file.services[next] ?? {}), next === home ? {} : { LLM_BASE_URL: next === OPENROUTER_NAME ? '' : next })
  delete file.services[next]
  writeSettings(file, path)
  applySettings({ env, path })
}

export function saveAppearance(appearance: Record<string, unknown>, path = settingsPath()) {
  if (Object.entries(appearance).some(([k, v]) => k.length > 30 || typeof v !== 'string' || v.length > 30)) throw new SettingsError('An appearance is a few short texts')
  writeSettings({ ...readSettings(path), appearance }, path)
}
