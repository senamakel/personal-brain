export type Piece = { text: string; href?: string }

/** Cuts text at its web addresses. Only http and https, so that nothing in a message can run as code. */
export function splitLinks(text: string): Piece[] {
  const pieces: Piece[] = []
  let end = 0
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"]+|\bwww\.[^\s<>"/]+\.[^\s<>"]+/gi)) {
    // The end of a sentence, or a bracket around the address, is not part of it.
    let url = match[0]
    for (;;) {
      const count = (c: string) => url.split(c).length
      const shorter = url.replace(/[.,;:!?'*_»“”’…]+$/, '').replace(/[)\]]$/, (c) => (count(c) > count(c === ')' ? '(' : '[') ? '' : c))
      if (shorter === url) break
      url = shorter
    }
    const href = /^www/i.test(url) ? `https://${url}` : url
    if (!URL.canParse(href)) continue
    if (match.index > end) pieces.push({ text: text.slice(end, match.index) })
    pieces.push({ text: url, href })
    end = match.index + url.length
  }
  if (end < text.length) pieces.push({ text: text.slice(end) })
  return pieces
}
