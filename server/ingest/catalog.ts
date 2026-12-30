export type ToolInfo = { name: string; kind: 'reader' | 'rule' | 'model' | 'agent'; description: string }
type Reader = ToolInfo & { command: string }

const reader = (name: string, description: string, path: string): Reader => ({
  name, kind: 'reader', description, command: `pnpm ingest ${path}`,
})

/** Exports from an app on this Mac. The result is then imported like any other file. */
const device = (name: string, description: string, source: string): Reader => ({
  name, kind: 'reader', description, command: `pnpm ingest:device ${source}`,
})

/** From the files you download from Google Takeout. */
const google = (name: string, description: string, source: string): Reader => ({
  name, kind: 'reader', description, command: `pnpm ingest:google path/to/takeout ${source}`,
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
  whatsapp: { label: 'WhatsApp', reader: device('WhatsApp reader', 'Reads chats and groups from WhatsApp on this Mac.', 'whatsapp') },
  imessage: { label: 'Messages', reader: device('Messages reader', 'Reads iMessage and SMS chats with people from this Mac.', 'imessage') },
  contacts: { label: 'Contacts', reader: device('Contacts reader', 'Reads names, companies, phone numbers and emails from the address book on this Mac.', 'contacts') },
  'apple-mail': { label: 'Apple Mail', reader: device('Apple Mail reader', 'Reads mail with people from Mail on this Mac. Leaves out newsletters, notifications, quoted replies and what is in your Gmail export.', 'apple-mail') },
  'apple-notes': { label: 'Apple Notes', reader: device('Apple Notes reader', 'Reads your notes from this Mac.', 'apple-notes') },
  calendar: { label: 'Calendar', reader: device('Calendar reader', 'Reads who you met and when from the calendars on this Mac. Places, links and descriptions stay out.', 'calendar') },
  reminders: { label: 'Reminders', reader: device('Reminders reader', 'Reads your open reminders from this Mac.', 'reminders') },
  calls: { label: 'Calls', reader: device('Calls reader', 'Reads when you called people you already know, from this Mac.', 'calls') },
  notion: { label: 'Notion', reader: device('Notion reader', 'Reads the pages you wrote from the Notion app on this Mac, and with pnpm ingest:notion the rest from its API.', 'notion') },
  gmail: { label: 'Gmail', reader: google('Gmail reader', 'Reads mail with people from a Google Takeout export. Leaves out newsletters, notifications, quoted replies and signatures.', 'gmail') },
  'google-contacts': { label: 'Google Contacts', reader: google('Google Contacts reader', 'Reads names, companies, phone numbers and emails from a Google Takeout export.', 'google-contacts') },
  'google-chat': { label: 'Google Chat', reader: google('Google Chat reader', 'Reads direct chats from a Google Takeout export.', 'google-chat') },
  'google-keep': { label: 'Google Keep', reader: google('Google Keep reader', 'Reads your notes and lists from a Google Takeout export, archived ones too.', 'google-keep') },
  'google-drive': { label: 'Google Drive', reader: google('Google Drive reader', 'Reads the text of documents, tables and slides from a Google Takeout export.', 'google-drive') },
  slack: {
    label: 'Slack',
    reader: { name: 'Slack reader', kind: 'reader', description: 'Reads your direct chats, and channels you wrote in, with a read-only Slack app of your own.', command: 'pnpm ingest:slack' },
  },
  twitter: { label: 'Twitter / X' },
}

const takeout = 'Download a Takeout with your other Google account.'
/** How to add another account of yours. Not in here: what this Mac has only one of. */
export const ACCOUNTS: Record<string, { command: string | null; help: string }> = {
  linkedin: { command: 'pnpm ingest path/to/other-linkedin-export', help: 'The export says whose it is.' },
  telegram: { command: 'pnpm ingest path/to/other-result.json --account 123456789', help: 'With your Telegram user id. A full export of your data says it itself, under personal_information, so there you can leave --account out.' },
  whatsapp: { command: 'pnpm ingest path/to/whatsapp.jsonl --account +491510000000', help: 'With your number, and a file that pnpm ingest:device whatsapp made on the Mac with the other WhatsApp.' },
  'apple-mail': { command: 'pnpm ingest:device apple-mail', help: 'Add the account in Mail and wait until it has downloaded. Then import the file it writes: it has all accounts and tells them apart.' },
  notion: { command: 'pnpm ingest:notion', help: 'With the token of an integration in the other workspace. The Notion app on this Mac has all workspaces you are signed in to. Then import the file it writes.' },
  slack: { command: 'pnpm ingest:slack', help: 'Add a token for the other workspace to .env first, such as SLACK_TOKEN_OTHER. Then import the file it writes.' },
  gmail: { command: 'pnpm ingest:google path/to/other-takeout', help: `${takeout} Its address is found in the mail. Then import the files it writes.` },
  ...Object.fromEntries(['google-contacts', 'google-chat', 'google-keep', 'google-drive'].map((source) => [
    source, { command: 'pnpm ingest:google path/to/other-takeout', help: `${takeout} With mail in it, its address is found. Without, add --account and the address when you import the files it writes.` },
  ])),
}

/** What brings in data for a source without its own reader. */
export const jsonlReader = (source: string) =>
  reader('JSONL reader', 'Reads people and messages converted to one JSON object per line.', `path/to/${source}.jsonl`)

export const CLEANERS: ToolInfo[] = [
  { name: 'Markdown converter', kind: 'rule', description: 'Turns HTML into short Markdown. Drops signatures, footers and invisible characters.' },
  { name: 'Code stripper', kind: 'rule', description: 'Replaces code and stack traces with short placeholders.' },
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

export const DOCUMENT_BUILDER: ToolInfo = {
  name: 'Document builder', kind: 'rule', description: 'Writes chats, people and insights as short Markdown texts, without contact details. Runs on this computer.',
}
export const embeddingModel = (name = 'Embedding model'): ToolInfo => ({
  name, kind: 'model', description: 'Turns each document into numbers that say what it is about, so it can be found by meaning.',
})

/** By job kind. */
export const AGENTS: Record<string, ToolInfo> = {
  matchmaker: { name: 'Matchmaker', kind: 'agent', description: 'Looks for two people where one offers what the other needs.' },
  'follow-up': { name: 'Follow-up', kind: 'agent', description: 'Looks for open promises, unanswered questions and upcoming plans, and gives people you never answered a second look.' },
}
export const CRITIC: ToolInfo = { name: 'Critic', kind: 'agent', description: 'Rereads the cited messages and rejects what they do not support.' }
