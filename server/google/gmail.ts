import { DeviceError } from '../device/snapshot.ts'
import { Mailbox, type Place } from '../mail/mailbox.ts'
import { readMbox } from './mbox.ts'
import { Mail } from '../mail/mime.ts'
import type { Entry } from './zip.ts'

/** Where Gmail had it. Takeout writes labels in English, or in the language of the account. */
export function placeOf(mail: Mail): Place {
  const labels = new Set(mail.text('x-gmail-labels').split(',').map((l) => l.trim().replace(/^"|"$/g, '').toLowerCase()))
  const any = (...names: string[]) => names.some((n) => labels.has(n))
  return {
    leftOut: any('spam') ? 'spam'
      : any('trash', 'bin', 'papierkorb', 'corbeille', 'papelera', 'lixeira', 'cestino') ? 'trash'
      : any('drafts', 'draft', 'entwürfe', 'brouillons', 'borradores', 'rascunhos', 'bozze') ? 'draft' : undefined,
    sent: any('sent', 'gesendet', 'messages envoyés', 'enviados', 'posta inviata'),
    // "Personal" is the one for people.
    automatic: [...labels].some((l) => /^(?:category|kategorie|catégorie|categoría|categoria)\b/.test(l) && !/(?:personal|allgemein|principale?|primary|personnel)\b/.test(l)),
  }
}

export async function readGmail(files: Entry[], onProgress?: (share: number) => void) {
  const box = new Mailbox()
  const size = files.reduce((sum, f) => sum + f.size, 0)
  let before = 0
  for (const file of files) {
    for await (const { bytes, receivedAt, offset } of readMbox(file.stream())) {
      const mail = new Mail(bytes)
      box.add(mail, receivedAt, placeOf(mail))
      if (box.total % 500 === 0) onProgress?.((before + offset) / size)
    }
    before += file.size
  }
  if (box.total && !box.own().size) throw new DeviceError('No mail in there is marked as sent, so it is not clear which address is yours.')
  return box
}
