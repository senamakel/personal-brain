import { withoutSecrets } from '../ingest/secrets.ts'
import { withEmoji } from './emoji.ts'

export type Lookup = {
  /** "me" for you, undefined if nobody knows */
  user: (id: string) => string | undefined
  channel: (id: string) => string | undefined
}

const decode = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** What is between "<" and ">": a mention, a channel, a group of people, a date or a link. */
function reference(inside: string, find: Lookup, code: boolean) {
  const bar = inside.indexOf('|')
  const [target, label] = bar < 0 ? [inside, ''] : [inside.slice(0, bar), decode(inside.slice(bar + 1)).trim()]
  if (target.startsWith('@')) return `@${find.user(target.slice(1)) ?? (label || 'someone')}`
  if (target.startsWith('#')) return `#${label || find.channel(target.slice(1)) || 'channel'}`
  if (target.startsWith('!')) {
    if (target.startsWith('!subteam')) return label ? `@${label.replace(/^@/, '')}` : '@group'
    return label.replace(/^@?/, target.startsWith('!date') ? '' : '@') || `@${target.slice(1).split('^')[0]}`
  }
  const url = decode(target)
  if (/^(?:mailto|tel):/i.test(url)) return label || url.replace(/^\w+:/, '')
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return decode(`<${inside}>`)
  const link = withoutSecrets(url)
  // Slack often puts the address itself in the label, sometimes without https.
  const same = !label || url.includes(label.replace(/…$/, '')) || /^https?:/i.test(label)
  return code || same ? link : `[${label.replace(/[[\]]/g, '')}](${link})`
}

/** Turns Slack's own markup into Markdown, with names instead of ids. What is in code stays as it is, except for the links Slack put there. */
export function fromMrkdwn(text: string, find: Lookup) {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]+`)/)
    .map((part, i) => {
      const code = i % 2 === 1
      const kept: string[] = []
      const put = part.replace(/<([^<>\n]+)>/g, (_, inside) => `\ue000${kept.push(reference(inside, find, code)) - 1}\ue001`)
      const styled = code ? put : withEmoji(put
        .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '**$1**')
        .replace(/(?<![\p{L}\p{N}~])~(?=[^\s~])([^~\n]*[^\s~])~(?![\p{L}\p{N}~])/gu, '~~$1~~'))
      return decode(styled).replace(/\ue000(\d+)\ue001/g, (_, n) => kept[n] ?? '')
    })
    .join('')
    .trim()
}

/** The words as they are, to look for secrets in: also what is hidden behind a link's label. */
export const plainText = (text: string) => decode(text.replace(/<([^<>\n]+)>/g, (_, inside) => ` ${inside.replace('|', ' ')} `)).replace(/^ | $/g, '')
