import {
  Briefcase, Building2, CalendarClock, CircleQuestionMark, Eye, Gift, Handshake, Heart, Link, Mail, MapPin, Phone, Reply, Users, Wrench, type LucideIcon,
} from 'lucide-react'
import { kindColor } from '@/lib/signals'
import { cn } from '@/lib/utils'

const FACTS: Record<string, LucideIcon> = {
  need: CircleQuestionMark, offer: Gift, plan: CalendarClock, relationship: Users, interest: Heart, skill: Wrench,
  location: MapPin, role: Briefcase, company: Building2, link: Link, email: Mail, phone: Phone,
}
/** Without a colour of their own: orange, green and pink already mean need, offer and plan. */
const INSIGHTS: Record<string, LucideIcon> = { matchmaker: Handshake, 'follow-up': Reply, 'second-look': Eye }

/** What kind of fact it is, in that kind's colour. Always next to the kind's name. */
export function KindIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = Object.hasOwn(FACTS, kind) && FACTS[kind]
  return Icon ? <Icon aria-hidden color={kindColor(kind)} className={cn('size-3.5 shrink-0', className)} /> : null
}

/** What an insight suggests, going by the agent that made it. */
export function InsightIcon({ createdBy }: { createdBy: string }) {
  const Icon = Object.hasOwn(INSIGHTS, createdBy) && INSIGHTS[createdBy]
  return Icon ? <Icon aria-hidden className="size-3 shrink-0" /> : null
}
