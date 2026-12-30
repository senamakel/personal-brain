import { appleMail } from './apple-mail.ts'
import { calendar } from './calendar.ts'
import { calls } from './calls.ts'
import { contacts } from './contacts.ts'
import { imessage } from './messages.ts'
import { notes } from './notes.ts'
import { notion } from './notion.ts'
import { reminders } from './reminders.ts'
import { telegram } from './telegram.ts'
import { whatsapp } from './whatsapp.ts'
import type { DeviceSource } from '../types.ts'

/** To support another app, add a reader here and to server/ingest/catalog.ts. */
export const deviceSources: DeviceSource[] = [contacts, whatsapp, telegram, notes, imessage, appleMail, calendar, reminders, calls, notion]
