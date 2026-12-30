const CODE_LINE =
  /^\s*(?:import [\w.]+(?: as \w+)?|from [\w.]+ import .+|(?:import|export|const|let|var|function|def|class|return|if|for|while|elif|else|try|catch|except|public|private|fn|func|package|#include|SELECT|INSERT|UPDATE)\b.*[;:{}()=]|at \S+ ?\(.*\)|File ".*", line \d+|\$ \S+|[{}()[\];,]+|.*[;{}]|<\/?\w+[^>]*>)\s*$/

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g,
  /\b(?:0x)?[a-fA-F0-9]{64}\b/g,
]

/** Replaces code, stack traces and markup with short placeholders, leaving the prose. */
export function stripCode(text: string) {
  const unfenced = text
    .replace(/```[\s\S]*?(?:```|$)/g, '\n[code]\n')
    .replace(/`[^`\n]{40,}`/g, '[code]')

  // Unfenced code: three or more code-looking lines in a row.
  const out: string[] = []
  let run: string[] = []
  const flush = () => {
    if (run.filter((l) => l.trim()).length >= 3) out.push('[code]')
    else out.push(...run)
    run = []
  }
  for (const line of unfenced.split(/\r?\n/)) {
    if (CODE_LINE.test(line) || (run.length > 0 && !line.trim())) run.push(line)
    else {
      flush()
      out.push(line)
    }
  }
  flush()

  return out
    .join('\n')
    .replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][a-z0-9]*(?:\s[^>]*)?\/?>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Final pass before the LLM: hides credentials, shortens links and drops blobs. */
export function compact(text: string) {
  let out = text
  for (const pattern of SECRETS) out = out.replace(pattern, '[secret]')
  return out
    .replace(/https?:\/\/\S+/g, (url) => url.replace(/[?#].*$/, ''))
    .replace(/\S{200,}/g, '[blob]')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}
