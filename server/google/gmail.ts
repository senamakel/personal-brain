import { DeviceError } from '../device/snapshot.ts'
import { Mailbox, type Place } from '../mail/mailbox.ts'
import { readMbox } from './mbox.ts'
import { Mail } from '../mail/mime.ts'
import type { Entry } from './zip.ts'

// A word that is missing here is no loss with --me, except that trash and drafts can't be told from other mail.
const SENT = ['sent', 'sent mail', 'gesendet', 'messages envoyés', 'enviados', 'posta inviata', 'inviati', 'verzonden', 'wysłane', 'skickat', 'sendt', 'lähetetyt', 'odeslaná pošta', 'odeslané', 'gönderilmiş postalar', 'gönderilenler', 'отправленные', 'надіслані', '送信済み', '送信済みメール', '已发送', '已发送邮件', '寄件備份', '보낸편지함']
const TRASH = ['trash', 'bin', 'papierkorb', 'corbeille', 'papelera', 'lixeira', 'cestino', 'prullenbak', 'kosz', 'papperskorgen', 'papirkurv', 'papirkurven', 'roskakori', 'koš', 'çöp kutusu', 'корзина', 'кошик', 'ゴミ箱', '已删除邮件', '垃圾桶', '휴지통']
const DRAFTS = ['drafts', 'draft', 'entwürfe', 'brouillons', 'borradores', 'rascunhos', 'bozze', 'concepten', 'wersje robocze', 'utkast', 'kladder', 'luonnokset', 'koncepty', 'taslaklar', 'черновики', 'чернетки', '下書き', '草稿', '임시보관함']
/** Where Gmail had it. Takeout writes labels in English, or in the language of the account. */
export function placeOf(mail: Mail): Place {
  const labels = new Set(mail.text('x-gmail-labels').split(',').map((l) => l.trim().replace(/^"|"$/g, '').toLowerCase()))
  const any = (...names: string[]) => names.some((n) => labels.has(n))
  return {
    leftOut: any('spam') ? 'spam'
      : any(...TRASH) ? 'trash'
      : any(...DRAFTS) ? 'draft' : undefined,
    sent: any(...SENT),
    // "Personal" is the one for people.
    automatic: [...labels].some((l) => /^(?:category|kategorie|catégorie|categoría|categoria)\b/.test(l) && !/(?:personal|allgemein|principale?|primary|personnel)\b/.test(l)),
  }
}

/** Nothing says whose mail it is. */
export class NoOwner extends DeviceError {}

/** `me` are addresses you gave, for a mailbox in a language whose word for "Sent" is not known here. */
export async function readGmail(files: Entry[], onProgress?: (share: number) => void, me: string[] = []) {
  const box = new Mailbox()
  const size = files.reduce((sum, f) => sum + f.size, 0)
  let before = 0
  let sent = 0
  for (const file of files) {
    for await (const { bytes, receivedAt, offset } of readMbox(file.stream())) {
      const mail = new Mail(bytes)
      const place = placeOf(mail)
      if (place.sent) sent++
      box.add(mail, receivedAt, place)
      if (box.total % 500 === 0) onProgress?.((before + offset) / size)
    }
    before += file.size
  }
  if (box.total && !box.own(me).size) throw new NoOwner('No mail in there is marked as sent, so it is not clear which address is yours. Add it with --me.')
  return { box, /** Whether the labels are in a language that is known, or there is nothing to know */ labelled: !box.total || sent > 0 }
}
