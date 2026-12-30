import type { Activity } from '@/lib/api'

export type Bucket = { label: string; sent: number; received: number }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LABELS = {
  month: (year: string, month: number) => `${MONTHS[month - 1]} ${year}`,
  quarter: (year: string, month: number) => `Q${Math.ceil(month / 3)} ${year}`,
  year: (year: string) => year,
}
export type Unit = keyof typeof LABELS

/** Adds months up into quarters or years when there are more than `most` columns to draw. */
export function groupActivity(months: Activity[], most: number): { unit: Unit; buckets: Bucket[] } {
  const unit: Unit = months.length <= most ? 'month' : months.length / 3 <= most ? 'quarter' : 'year'
  const buckets: Bucket[] = []
  for (const { month, sent, received } of months) {
    const [year, m] = month.split('-')
    const label = LABELS[unit](year, Number(m))
    const last = buckets.at(-1)
    if (last?.label === label) {
      last.sent += sent
      last.received += received
    } else buckets.push({ label, sent, received })
  }
  return { unit, buckets }
}
