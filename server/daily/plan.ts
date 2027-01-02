/** Run a program and wait for it. True if it worked. */
export type Run = (program: 'export' | 'import' | 'embed', args: string[]) => boolean

/** People and chats first. Meetings and calls are matched with people who are already there, so those come last. */
export const DAILY = ['contacts', 'whatsapp', 'imessage', 'apple-mail', 'apple-notes', 'reminders', 'notion', 'slack', 'calendar', 'calls']

/** Only what was imported before: a new app is the user's own decision. */
export const chosen = (active: string[]) => DAILY.filter((source) => active.includes(source))

export type DailyOptions = { wide?: boolean; ai?: boolean }

/** One app after the other, so that one that can't be read doesn't keep the others out. Returns what went wrong. */
export function daily(sources: string[], { wide, ai }: DailyOptions, run: Run, forget: (source: string) => void) {
  const failed: string[] = []
  for (const source of sources) {
    try {
      const ok = run('export', [source, ...(source === 'apple-mail' && wide ? ['--wide'] : [])]) && run('import', [`data/device/${source}.jsonl`, '--no-llm'])
      if (!ok) failed.push(source)
    } finally {
      // Also after a failure: an export is a readable copy of private chats.
      forget(source)
    }
  }
  if (ai) for (const step of ['import', 'embed'] as const) if (!run(step, [])) failed.push(step === 'import' ? 'reading with AI' : 'search by meaning')
  return failed
}

export const LABEL = 'superbrain.daily'

/** "09:30", or undefined if it isn't a time. */
export function timeOf(text: string) {
  const [, hour, minute] = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text) ?? []
  return hour === undefined ? undefined : { hour: Number(hour), minute: Number(minute) }
}

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const strings = (values: string[]) => values.map((v) => `    <string>${xml(v)}</string>`).join('\n')

/** What macOS needs to start it every day. If the Mac sleeps at that time, it starts when it wakes up. */
export const plist = (o: { node: string; root: string; args: string[]; path: string; log: string; hour: number; minute: number }) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${strings([o.node, '--env-file-if-exists=.env', 'server/daily/cli.ts', ...o.args])}
  </array>
  <key>WorkingDirectory</key><string>${xml(o.root)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(o.path)}</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${o.hour}</integer><key>Minute</key><integer>${o.minute}</integer></dict>
  <key>StandardOutPath</key><string>${xml(o.log)}</string>
  <key>StandardErrorPath</key><string>${xml(o.log)}</string>
  <key>Umask</key><integer>63</integer>
</dict>
</plist>
`
