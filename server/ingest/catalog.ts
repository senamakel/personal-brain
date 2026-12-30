export type ToolInfo = { name: string; kind: 'reader' | 'rule' | 'model' | 'agent'; description: string }
type Reader = ToolInfo & { command: string }

const reader = (name: string, description: string, path: string): Reader => ({
  name, kind: 'reader', description, command: `pnpm ingest ${path}`,
})

/** Exports from an app on this Mac. The result is then imported like any other file. */
const device = (name: string, description: string, source: string): Reader => ({
  name, kind: 'reader', description, command: `pnpm ingest:device ${source}`,
})

/** The sources worth showing before there is any data. After adding a reader to sources/, add it here too. */
export const SOURCES: Record<string, { label: string; reader?: Reader }> = {
  linkedin: {
    label: 'LinkedIn',
    reader: reader('LinkedIn reader', 'Reads connections and direct messages from an unzipped LinkedIn data export.', 'path/to/linkedin-export'),
  },
  telegram: {
    label: 'Telegram',
    reader: reader('Telegram reader', 'Reads personal chats from a Telegram Desktop JSON export.', 'path/to/result.json'),
  },
  whatsapp: { label: 'WhatsApp', reader: device('WhatsApp reader', 'Reads direct chats from WhatsApp on this Mac.', 'whatsapp') },
  imessage: { label: 'Messages', reader: device('Messages reader', 'Reads iMessage and SMS chats with people from this Mac.', 'imessage') },
  contacts: { label: 'Contacts', reader: device('Contacts reader', 'Reads names, companies, phone numbers and emails from the address book on this Mac.', 'contacts') },
  'apple-notes': { label: 'Apple Notes', reader: device('Apple Notes reader', 'Reads your notes from this Mac. They are stored as private and no model sees them.', 'apple-notes') },
  google: { label: 'Google' },
  twitter: { label: 'Twitter / X' },
}

/** What brings in data for a source without its own reader. */
export const jsonlReader = (source: string) =>
  reader('JSONL reader', 'Reads people and messages converted to one JSON object per line.', `path/to/${source}.jsonl`)

export const CLEANERS: ToolInfo[] = [
  { name: 'Code stripper', kind: 'rule', description: 'Replaces code, stack traces and markup with short placeholders.' },
  { name: 'Secret and link compaction', kind: 'rule', description: 'Hides common credential formats, shortens links and drops blobs.' },
]

/** By the kind of fact they find. */
export const EXTRACTORS: Record<string, ToolInfo> = {
  email: { name: 'Email extractor', kind: 'rule', description: 'Finds email addresses in messages from the other person.' },
  phone: { name: 'Phone extractor', kind: 'rule', description: 'Finds international phone numbers in messages from the other person.' },
  link: { name: 'Link extractor', kind: 'rule', description: 'Finds links in messages from the other person, without tracking parameters.' },
}

export const factModel = (name = 'Fact extractor'): ToolInfo => ({
  name, kind: 'model', description: 'Finds roles, needs, offers, plans and other facts in cleaned messages.',
})

/** By job kind. */
export const AGENTS: Record<string, ToolInfo> = {
  matchmaker: { name: 'Matchmaker', kind: 'agent', description: 'Looks for two people where one offers what the other needs.' },
  'follow-up': { name: 'Follow-up', kind: 'agent', description: 'Looks for open promises, unanswered questions and upcoming plans, and gives people you never answered a second look.' },
}
export const CRITIC: ToolInfo = { name: 'Critic', kind: 'agent', description: 'Rereads the cited messages and rejects what they do not support.' }
