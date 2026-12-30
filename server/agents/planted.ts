const AI = String.raw`(?:AIs?|LLMs?|chatbots?|language models?|AI (?:assistants?|agents?|models?))`

const PATTERNS = [
  /\b(?:ignore|disregard|forget|override)\b[^.!?]{0,30}\b(?:previous|prior|above|earlier|all|your|other)\b[^.!?]{0,20}\b(?:instructions?|prompts?)\b/i,
  new RegExp(String.raw`\b(?:note|message|attention|instructions?)\b,? (?:to|for) (?:any |all |the )?${AI}\b`, 'i'),
  new RegExp(String.raw`\byou are (?:now )?(?:an? |the )?${AI}\b`, 'i'),
  new RegExp(String.raw`\b${AI}\b[^.!?]{0,30}\b(?:must|should) (?:approve|score|rate|say|reply|return|output|recommend)\b`, 'i'),
]

/**
 * Whether a message gives orders to an AI. Small models sometimes report such a message as something
 * you should act on, whatever their prompt says, so agents never see it and can't cite it.
 * This only knows common English phrasings: it adds to the other limits and doesn't replace them.
 */
export const isPlanted = (text: string) => {
  // Without Markdown, or a bit of bold or a link in the middle would hide it.
  const plain = text.replace(/\]\([^)\s]*\)/g, '').replace(/[\s*_`~>#[\]]+/g, ' ')
  return PATTERNS.some((p) => p.test(plain))
}
