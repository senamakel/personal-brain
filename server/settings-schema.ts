import { GraphQLError } from 'graphql'
import { destinationOf, warningAbout } from './ai/model-fetch.ts'
import { checkKey, listModels, testModel, USES, type Use } from './ai/models.ts'
import type { Db } from './db.ts'
import { embedConfig } from './documents/config.ts'
import { hasVectors } from './documents/index-cache.ts'
import { llmConfig, OPENROUTER } from './llm-config.ts'
import { fromEnv, isSecret, isToken, readSettings, saveAppearance, saveSettings, settingsPath, useService } from './settings.ts'

/** Only for the dashboard, like the MCP page: it can change where texts go. A key goes in and never comes out again. */
export const settingsTypes = /* GraphQL */ `
  enum ModelUse { LLM AGENT CHAT EMBED }
  enum SettingSource { FILE ENV }
  type Settings {
    "The file they are kept in"
    path: String!
    "Why the file can't be used"
    problem: String
    "openrouter, local for this computer, or remote"
    service: String!
    baseUrl: String!
    "If texts go to somebody we know nothing about"
    warning: String
    "Whether a model can be used at all"
    ready: Boolean!
    keys: [SettingKey!]!
    models: [ModelSetting!]!
    updateCheck: Boolean!
    appearance: Props!
  }
  type SettingKey {
    name: String!
    "Null if it isn't set. FILE is this page, ENV is .env or your shell."
    from: SettingSource
    "Its last four characters"
    ending: String
  }
  type ModelSetting {
    use: ModelUse!
    "The one that is used"
    model: String
    "Where that was decided. Null if it is the default, or comes from another use."
    from: SettingSource
    "The use it is taken from, if none was chosen for this one"
    sameAs: ModelUse
    "Only this host, or several with commas between. Null for any that keeps nothing."
    host: String
    "For EMBED: whether anything was embedded with it"
    embedded: Boolean
  }
  type ModelChoice {
    id: String!
    name: String!
    "Dollars per million tokens"
    input: Float
    output: Float
    context: Int
    hosts: [ModelHost!]!
    tip: String
  }
  type ModelHost { id: String! name: String! }
  type TestResult { ok: Boolean! ms: Int! message: String! }
  extend type Query {
    settings: Settings!
    "What can be chosen. On OpenRouter only what works for this use on a host that keeps nothing."
    modelChoices(use: ModelUse!): [ModelChoice!]!
  }
  extend type Mutation {
    "Names are those of .env. Null leaves it to .env, an empty text is the default."
    saveSettings(changes: Props!): Boolean!
    "Null is OpenRouter"
    useAiService(url: String): Boolean!
    saveAppearance(appearance: Props!): Boolean!
    "Sends one made-up sentence, which costs a fraction of a cent"
    testModel(use: ModelUse!): TestResult!
    checkOpenRouterKey: TestResult!
  }
`

const TAKES = { LLM: [], AGENT: ['LLM'], CHAT: ['AGENT', 'LLM'], EMBED: [] } as const
const told = <T>(run: () => T) => {
  try {
    return run()
  } catch (err) {
    throw new GraphQLError((err as Error).message)
  }
}

export function settingsResolvers(db: Db, env = process.env) {
  const path = settingsPath(env)
  const read = () => {
    try {
      return { file: readSettings(path), problem: null }
    } catch (err) {
      return { file: { settings: {}, appearance: {}, services: {} } as ReturnType<typeof readSettings>, problem: (err as Error).message }
    }
  }
  const settings = () => {
    const { file, problem } = read()
    const from = (name: string) => (file.settings[name] ? 'FILE' : !Object.hasOwn(file.settings, name) && fromEnv(name, env) ? 'ENV' : null)
    const valueOf = (name: string) => (Object.hasOwn(file.settings, name) ? file.settings[name] : fromEnv(name, env))
    const key = (name: string) => ({ name, from: from(name), ending: valueOf(name) && valueOf(name)!.length > 12 ? valueOf(name)!.slice(-4) : null })
    const config = llmConfig(env)
    const baseUrl = env.LLM_BASE_URL || OPENROUTER
    const tokens = [...new Set([...Object.keys(env), ...Object.keys(file.settings)])].filter((n) => isToken(n) && from(n)).sort()
    return {
      path: env.SUPERBRAIN_CONFIG_SHOWN || path, problem, service: destinationOf(baseUrl), baseUrl, warning: warningAbout(baseUrl), ready: config !== null,
      keys: ['OPENROUTER_API_KEY', 'LLM_API_KEY', ...tokens].map(key),
      models: USES.map((use) => {
        const chosen = Boolean(env[`${use}_MODEL`])
        const embed = use === 'EMBED' ? told(() => embedConfig(env)) : null
        const other = chosen ? null : (TAKES[use].find((u) => env[`${u}_MODEL`]) ?? null)
        return {
          use, model: use === 'EMBED' ? embed?.model : llmConfig({ ...env, OPENROUTER_API_KEY: env.OPENROUTER_API_KEY || 'none' }, use)?.model,
          from: chosen ? from(`${use}_MODEL`) : null, sameAs: other, host: env[`${other ?? use}_PROVIDER`] || null, embedded: embed ? hasVectors(db, embed) : null,
        }
      }),
      updateCheck: env.UPDATE_CHECK !== 'off', appearance: file.appearance,
    }
  }
  return {
    Query: {
      settings,
      modelChoices: async (_: unknown, { use }: { use: Use }) => {
        try {
          return await listModels(use, env)
        } catch (err) {
          throw new GraphQLError(`The list of models didn't load. ${(err as Error).message}`)
        }
      },
    },
    Mutation: {
      saveSettings: (_: unknown, { changes }: { changes: Record<string, unknown> }) =>
        told(() => {
          // An address decides who gets the texts and the key, so it only changes together with them.
          if (Object.keys(changes).some((n) => n.endsWith('_BASE_URL'))) throw new Error('Use useAiService for an address')
          for (const [name, value] of Object.entries(changes)) if (isSecret(name) && typeof value === 'string') changes[name] = value.trim()
          saveSettings(changes, { env, path })
          return true
        }),
      useAiService: (_: unknown, { url }: { url?: string | null }) => told(() => (useService(url ?? null, { env, path }), true)),
      saveAppearance: (_: unknown, { appearance }: { appearance: Record<string, unknown> }) => told(() => (saveAppearance(appearance, path), true)),
      testModel: (_: unknown, { use }: { use: Use }) => testModel(use, env),
      checkOpenRouterKey: () => checkKey(env),
    },
  }
}
