import { wordlist } from '@scure/bip39/wordlists/english.js'

/** What stands where a password, key or recovery phrase was. */
export const HIDDEN_SECRET = '[secret]'

/** Whatever it says around them: these can only be a key. */
const KEYS = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  /PuTTY-User-Key-File-\d[\s\S]*?(?:Private-MAC: ?\w+|$)/g,
  /\b(?:sk|pk|rk|whsec|ops|key|sess|pat|napi|lsv2|gsk|xai|dckr_pat|dop_v1|doo_v1|sntrys|shp(?:at|ca|pa|ss)|sbp|re|tvly|phx|phc|figd|lin_api|secret|ntn|pul|r8|hf|nvapi|pplx|npm|glpat|gldt|glrt|vc[pkr]|fly|FlyV1|dp\.(?:pt|st)|EAAC?|AGE-SECRET-KEY-1)(?=[-_A-Za-z0-9]{0,300}\d)[-_][A-Za-z0-9_-]{16,}/g,
  /\bAGE-SECRET-KEY-1[A-Z0-9]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/g,
  /\bxox[abcdeoprs]-[A-Za-z0-9%+/=-]{10,}|\bxapp-\d-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[\w-]{30,}|\bya29\.[\w-]{20,}|\bGOCSPX-[\w-]{20,}|\b1\/\/0[\w-]{30,}/g,
  /\bSG\.[\w-]{16,}\.[\w-]{16,}/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]*)?/g,
  // Telegram and Discord bots, and web hooks anybody could post to.
  /\b\d{8,10}:AA[\w-]{30,}/g,
  /\b[MNO][\w-]{23,25}\.[\w-]{6}\.[\w-]{27,}/g,
  /(?<=hooks\.slack\.com\/(?:services|workflows|triggers)\/|discord(?:app)?\.com\/api\/webhooks\/)[\w/-]{10,}/g,
  // Links that show a password to whoever opens them.
  /(?<=\b(?:share\.1password\.com|send\.bitwarden\.com|onetimesecret\.com|pwpush\.com|password\.link)\/)[^\s<>|)]{4,}/g,
  // Wallets: Nostr, extended and WIF private keys, and a Solana key as a list of 64 bytes.
  /\bnsec1[02-9ac-hj-np-z]{50,}/g,
  /\b[xyzt]prv[1-9A-HJ-NP-Za-km-z]{90,}/g,
  /(?<![\w/])(?:5[HJK][1-9A-HJ-NP-Za-km-z]{49}|[KL][1-9A-HJ-NP-Za-km-z]{51})(?!\w)/g,
  /\[\s*(?:\d{1,3}\s*,\s*){31,}\d{1,3}\s*\]/g,
]

/** A private key, or the id of a public transaction or block, which looks the same. */
const HEX_KEY = /(?<![\w])(?:0x)?[a-fA-F0-9]{64}(?!\w)/g
const BASE58_KEY = /(?<!\w)[1-9A-HJ-NP-Za-km-z]{86,88}(?!\w)/g
const PUBLIC_ID = /(?:\/(?:tx|txn|transaction|block|hash|receipt|op|commit)s?\/|\b(?:tx|txn|hash|sha-?256|digest|checksum|signature|sig|commit)\b[ \t:=#"'(is]{0,6})$/i

const PASSWORD = String.raw`pass ?words?|pass ?codes?|pass ?phrases?|passwd|pwd|pw|psw|passwort|kennwort|zugangsdaten|contraseñas?|mot de passe|mdp|senha|şifre|parola|wachtwoord|hasło|пароль|密码|密碼|パスワード|비밀번호|पासवर्ड`
const KEY = String.raw`(?:api|access|secret|private|priv|encryption|signing|master|license|licence|recovery|service[ _-]?role|consumer|client|bot|auth|bearer|refresh|personal access|session|deploy|webhook)[ _-]?(?:keys?|tokens?|secrets?)|credentials?|creds|seed(?: ?phrase)?|mnemonic|recovery phrase|private key`
/** "WLAN-Passwort", "db_password" and "the password for the VPN" too. */
const LABEL = String.raw`(?<!\p{L})(?:[\p{L}\p{N}]{1,30}[_-]){0,5}(?:${PASSWORD}|${KEY}|user(?:name)?[ \/]+pass(?:word)?|login[ \/]+pass(?:word)?|cvv2?|cvc)(?:[_-][\p{L}\p{N}]{1,30}){0,4}(?!\p{L})`
const MARKS = String.raw`["'\x60*_]{0,3}`
/** After a colon or an equals sign, on the same line or the next one, everything counts as the secret, whatever it looks like. */
const LABELLED = new RegExp(String.raw`(${LABEL}[^\n:=]{0,40}?${MARKS}[ \t]*(?::|=>?|：)${MARKS}[ \t]*(?:\n[ \t]*)?${MARKS})([^\s"'\x60<>]{3,})`, 'giu')
/** After "is" only what no sentence would go on with: "the password is wrong" stays. */
const TOLD = new RegExp(String.raw`(${LABEL}[^\n.:=]{0,40}?(?:(?<!\p{L})(?:is|was|to|as|ist|lautet|es|est|é|è)(?!\p{L})|[ \t][-–—>]+|\n)[ \t]*${MARKS})([^\s"'\x60<>]{4,})`, 'giu')
/** The same with quotes around it: then all of what is between them is the secret, also if it has spaces. */
const QUOTED = new RegExp(String.raw`(${LABEL}[^\n:="'\x60“”„«]{0,40}?[*_]{0,3}(?:[ \t]*(?::|=>?|：)|(?<!\p{L})(?:is|was|to|as|ist|lautet|es|est|é|è)(?!\p{L}))[*_]{0,3}[ \t]*)(?:"([^"\n]{3,100})"|'([^'\n]{3,100})'|\x60([^\x60\n]{3,100})\x60|[“„]([^“”„\n]{3,100})[“”]|«([^»\n]{3,100})»)`, 'giu')
/** Several words after a colon that end with the line or the sentence, such as "correct horse battery staple". */
const PHRASE = new RegExp(String.raw`(${LABEL}[^\n:=]{0,40}?${MARKS}[ \t]*(?::|=>?|：)${MARKS}[ \t]*(?:\n[ \t]*)?${MARKS})([\p{L}\p{M}\p{N}'’-]{1,20}(?:[ \t]+[\p{L}\p{M}\p{N}'’-]{1,20}){1,11})(?=[ \t]*(?:[.,;!)*_\n]|$))`, 'giu')
/** What a sentence has and a made-up phrase hardly. */
const SENTENCE = /(?<!\p{L})(?:a|an|the|this|that|it|its|is|are|was|were|be|been|to|of|for|from|in|on|at|by|with|via|and|or|but|if|not|no|as|same|so|too|very|i|we|you|he|she|they|me|us|my|our|your|his|her|their|can|could|will|would|should|must|may|please|see|ask|use|need|needs|have|has|had|do|does|did|don['’]t|get|got|sent|send|reset|forgot|changed?|wrong|below|above|thanks|der|die|das|den|dem|ein|eine|ist|sind|und|oder|für|von|mit|im|in|auf|an|nicht|bitte|siehe|ich|du|wir|sie|el|la|los|las|un|una|es|en|de|por|para|con|no|le|les|une|est|et|ou|pour|avec|dans)(?!\p{L})/iu
/** "pw hunter2", without anything in between. Only for what is called a password, because a key can have a version. */
const BARE = new RegExp(String.raw`((?<!\p{L})(?:${PASSWORD})[ \t]+${MARKS})([^\s"'\x60<>]{4,})`, 'giu')
/** API_KEY=..., also in a config file. */
const VARIABLE = /(\b[A-Z][A-Z0-9_]{0,60}?(?:KEY|SECRET|TOKEN|PASS(?:WORD|WD)?|PWD|CREDENTIALS?|MNEMONIC)[A-Z0-9_]{0,60}["']?[ \t]*[=:][ \t]*["']?)([^\s"']{3,})/g
const PIN = /((?<!\p{L})(?:pin|(?:door|gate|entry|alarm|safe|unlock|lock|access|garage) ?(?:code|pin|number))(?!\p{L})[^\n\d]{0,20})(\d(?:[ -]?\d){3,7})(?!\d)/giu
/** What people paste from a terminal: a header, and curl -u name:password. */
const HEADER = /(\b(?:bearer|basic)[ \t]+)(?=[\w.~+/-]*\d)([\w.~+/-]{16,}=*)/gi
const CURL = /(\bcurl\b[^\n]{0,300}?[ \t](?:-u|--user)[ \t]+["']?[^\s:"']{1,60}:)([^\s"']{3,})/g
/** "pass: hunter2" at the start of a line, and "Login: ada@orbit.example / hunter2". */
const SHORT = /((?:^|\n)[ \t>*•-]{0,5}pass[*_ \t]{0,3}[:=][*_ \t]{0,4}\x60?)([^\s"'\x60<>]{4,})/gi
const LOGIN = /(\b(?:log-?in|account|user)[*_ \t]{0,3}:[*_ \t]{0,3}[^\s/|,]{2,60}[ \t]*[/|,][ \t]*\x60?)([^\s"'\x60<>]{4,})/gi
/** https://name:password@host, and the parameters that let somebody in. */
const IN_URL = /(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@]{0,200}:)([^\s/@]+)(?=@)/gi
/** A password with a slash or another @ in it. A number before the slash is a port. */
const IN_URL_ODD = /(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@]{0,200}:)(?!\d{1,5}[/?#])(?!\[secret\]@)([^\s"'<>]{1,200}?)(?=@(?:[\w-]+\.)+[\w-]+(?![\w@-]))/gi
const PARAMETER = /([?&#;](?:[\w-]*(?:token|secret|password|passwd|api[_-]?key|access[_-]?key|signature|credential)|pwd|pass|sig|auth|code|otp|invite|jwt|sid|session(?:id)?)=)(?!\[secret\])([^\s&#"'<>)\]]{4,})/gi
const PLACEHOLDER = /^(?:\[?secret\]?|\*+|x{3,}|\.{3,}|<.*|\$\{?\w+\}?,?|https?:\/\/\S*|none|null|undefined|true|false|string|your\S*|here\S*)[.,;)]*$/i

const kinds = (s: string) => [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\p{M}\d\s]/u].filter((k) => k.test(s)).length
/** Not a word: "Sommer2024", "hunter2", "a!b?c", but not "wrong." or "2024". */
function lookedUp(value: string) {
  const bare = value.replace(/[.,;:!?)]+$/, '')
  return bare.length >= 4 && !/^\d{1,2}[:.]\d\d/.test(bare) && (/\p{L}/u.test(bare) && /\d/.test(bare) || /\p{Ll}\p{Lu}/u.test(bare) || /\p{L}[@#$%^&*!?=+~]+[\p{L}\d]/u.test(bare) || /^\d{4,}$/.test(bare) || /^[\p{L}\d]+[@#$%^&*+=~]$/u.test(value))
}
/** Stricter, for what only follows the word "password": "password LastPass" and "the password 1Password made" say nothing. */
function mixed(value: string) {
  const bare = value.replace(/[.,;:!?)]+$/, '')
  if (/^1password|^[/~.\\]|^[^@]+@[\w-]+(?:\.[\w-]+)+$|^v?\d+(?:\.\d+)*$/iu.test(bare)) return /^\d{6,}$/.test(bare)
  return bare.length >= 4 && ((/\p{L}/u.test(bare) && /\d/.test(bare)) || /\p{L}[@#$%^&*!?=+~]+[\p{L}\d]/u.test(bare))
}
/** Somebody answering "what is the password?" with nothing else. */
function isBarePassword(line: string) {
  if (line.length < 8 || line.length > 64 || /\s/.test(line)) return false
  if (/^(?:https?:|www\.|[@#/])|^\[[^\]]*\]\(https?:\/\/[^\s)]+\)$|^[^@]+@[\w-]+(?:\.[\w-]+)+$|^[\w.-]+\.[a-z]{2,6}(?:\/.*)?$|\p{Extended_Pictographic}/iu.test(line)) return false
  // Ends of sentences don't count as a sign.
  const bare = line.replace(/[.,!?…)]+$/, '')
  return bare.length >= 8 && /\d/.test(bare) && /\p{L}/u.test(bare) && kinds(line) === 4 && !/^[\d.,:€$£%/+-]+\p{L}{1,4}$/u.test(bare)
}

const WORDS = new Set(wordlist)
const PHRASE_WORDS = 12
/** A wallet's recovery phrase: twelve or more words in a row that are all on the list such phrases are made of. */
function hidePhrases(text: string) {
  let run: { start: number; end: number; word: string }[] = []
  const found: { start: number; end: number }[] = []
  const close = () => {
    // Not the same few words over and over.
    if (run.length >= PHRASE_WORDS && new Set(run.map((w) => w.word)).size >= PHRASE_WORDS * 0.75) found.push({ start: run[0].start, end: run.at(-1)!.end })
    run = []
  }
  let last = 0
  for (const { 0: word, index } of text.matchAll(/[\p{L}'’]+/gu)) {
    // Numbers, commas and line breaks may stand between them, but not the end of a sentence.
    if (!/^[\s\d.,;:)|*•-]*$/.test(text.slice(last, index)) || index - last > 12) close()
    if (WORDS.has(word.toLowerCase())) run.push({ start: index, end: index + word.length, word: word.toLowerCase() })
    else close()
    last = index + word.length
  }
  close()
  return found.reverse().reduce((out, { start, end }) => out.slice(0, start) + HIDDEN_SECRET + out.slice(end), text)
}

/** Whether the digits of a card number add up, so that an order number isn't taken for one. */
export function isCard(text: string) {
  const digits = text.replace(/\D/g, '')
  if (!/^(?:4|5[1-5]|2[2-7]|3[47]|6[025])/.test(digits)) return false
  const sum = [...digits].reverse().reduce((s, c, i) => s + (i % 2 ? (Number(c) * 2 > 9 ? Number(c) * 2 - 9 : Number(c) * 2) : Number(c)), 0)
  return sum % 10 === 0 && new Set(digits).size > 1
}
export const CARD = /(?<![\w.,/+-])\d{4}(?:[ -]?\d){9,15}(?![\w/-])/g

/**
 * Replaces passwords, access keys, private keys, recovery phrases and card numbers, and keeps the rest of the text.
 * Everything that is imported goes through this before it is stored, so they are never in the database, a file
 * we write, a search or a request to a model. When in doubt it hides. It can't know a password that looks like
 * a normal word and isn't called one.
 */
export function hideSecrets(text: string): string {
  let out = text
  // What is left can look different once something is gone. Rarely more than once.
  for (let i = 0; i < 4; i++) {
    const next = hideOnce(out)
    if (next === out) break
    out = next
  }
  return out
}

function hideOnce(text: string) {
  if (text.length < 4) return text
  const hide = (_: string, before: string, value: string) => (PLACEHOLDER.test(value) ? before + value : before + HIDDEN_SECRET)
  const onlyLookedUp = (all: string, before: string, value: string) => (lookedUp(value) && !PLACEHOLDER.test(value) ? before + HIDDEN_SECRET : all)
  const allOfThem = (all: string, before: string, value: string) => (SENTENCE.test(value) ? all : before + HIDDEN_SECRET)
  const quoted = (all: string, before: string, ...found: (string | undefined)[]) => {
    const value = found.slice(0, 5).find((v) => v !== undefined)!
    // After a colon it is always one, after "is" only if it doesn't read like a sentence: "the password is "wrong"".
    const given = /[:=：][*_ \t]*$/.test(before)
    if (PLACEHOLDER.test(value) || (!given && !(lookedUp(value) || (/\s/.test(value) && !SENTENCE.test(value))))) return all
    return before + all[before.length] + HIDDEN_SECRET + all.at(-1)
  }
  let out = hidePhrases(text)
  for (const key of KEYS) out = out.replace(key, HIDDEN_SECRET)
  for (const key of [HEX_KEY, BASE58_KEY])
    out = out.replace(key, (found, at: number, all: string) => (PUBLIC_ID.test(all.slice(Math.max(0, at - 24), at)) || key === BASE58_KEY && !(/\d/.test(found) && /[a-z]/.test(found) && /[A-Z]/.test(found)) ? found : HIDDEN_SECRET))
  out = out
    .replace(IN_URL_ODD, `$1${HIDDEN_SECRET}`)
    .replace(IN_URL, `$1${HIDDEN_SECRET}`)
    .replace(PARAMETER, `$1${HIDDEN_SECRET}`)
    .replace(HEADER, hide)
    .replace(CURL, hide)
    .replace(QUOTED, quoted)
    .replace(PHRASE, allOfThem)
    .replace(VARIABLE, hide)
    .replace(LABELLED, hide)
    .replace(TOLD, onlyLookedUp)
    .replace(BARE, (all, before: string, value: string) => (mixed(value) && !PLACEHOLDER.test(value) ? before + HIDDEN_SECRET : all))
    .replace(SHORT, onlyLookedUp)
    .replace(LOGIN, onlyLookedUp)
    .replace(PIN, `$1${HIDDEN_SECRET}`)
    .replace(CARD, (found) => (isCard(found) ? HIDDEN_SECRET : found))
  if (/\d/.test(out)) out = out.split('\n').map((line) => (isBarePassword(line.trim()) ? line.replace(line.trim(), HIDDEN_SECRET) : line)).join('\n')
  return out
}

/** The same for every text inside a value, such as the parts of a chat answer. */
export function hideSecretsIn<T>(value: T): T {
  if (typeof value === 'string') return hideSecrets(value) as T
  if (Array.isArray(value)) return value.map(hideSecretsIn) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hideSecretsIn(v)])) as T
}

const ONLY_LABEL = new RegExp(String.raw`^\P{L}*(?:[\p{L}\p{N}]+ ){0,2}${LABEL}\P{L}*$`, 'iu')
/** Whether a column, a property or a heading is called "Password", "API key" and the like, so that all of what is in it is one. */
export const namesSecret = (label: string) => label.length <= 60 && ONLY_LABEL.test(label.trim()) && !/^\P{L}*seed\P{L}*$/iu.test(label) // which is also a round of funding
