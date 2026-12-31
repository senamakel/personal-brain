import {
  Briefcase, Building2, CircleQuestionMark, Eye, Flag, Gift, Handshake, Heart, Link, Mail, MapPin, Phone, Reply, Users, Wrench, type LucideIcon,
} from 'lucide-react'
import { kindColor } from '@/lib/signals'
import { cn } from '@/lib/utils'

const FACTS: Record<string, LucideIcon> = {
  need: CircleQuestionMark, offer: Gift, plan: Flag, relationship: Users, interest: Heart, skill: Wrench,
  location: MapPin, role: Briefcase, company: Building2, link: Link, email: Mail, phone: Phone,
}
/** The rest have theirs in signals.ts, which the charts and the galaxy share. */
const COLORS: Record<string, string> = {
  relationship: '#ffd02e', interest: '#e879f9', skill: '#22d3ee', location: '#ff7a6b', role: '#a78bfa', company: '#6d8bff', link: '#3da5ff', email: '#5ac8fa', phone: '#2dd4bf',
}
/** Not orange, green or pink, which mean need, offer and plan. */
const INSIGHTS: Record<string, [LucideIcon, string]> = { matchmaker: [Handshake, '#a78bfa'], 'follow-up': [Reply, '#3da5ff'], 'second-look': [Eye, '#22d3ee'] }

/** What kind of fact it is, in that kind's colour. Always next to the kind's name. */
export function KindIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = Object.hasOwn(FACTS, kind) && FACTS[kind]
  return Icon ? <Icon aria-hidden color={COLORS[kind] ?? kindColor(kind)} className={cn('size-3.5 shrink-0', className)} /> : null
}

/** What an insight suggests, going by the agent that made it. */
export function InsightIcon({ createdBy, className }: { createdBy: string; className?: string }) {
  if (!Object.hasOwn(INSIGHTS, createdBy)) return null
  const [Icon, color] = INSIGHTS[createdBy]
  return <Icon aria-hidden color={color} className={cn('size-3 shrink-0', className)} />
}
