import { useSyncExternalStore } from 'react'

/** Deals items of these heights out to columns, each to the shortest so far. Returns the indexes in every column. */
export function stack(heights: number[], columns: number): number[][] {
  const stacks = Array.from({ length: columns }, () => ({ height: 0, items: [] as number[] }))
  heights.forEach((height, i) => {
    const shortest = stacks.reduce((a, b) => (b.height < a.height ? b : a))
    shortest.items.push(i)
    shortest.height += height
  })
  return stacks.map((s) => s.items)
}

/** One column on a phone, two from `md` and three from `xl`. */
const columnsNow = () => (matchMedia('(min-width: 80rem)').matches ? 3 : matchMedia('(min-width: 48rem)').matches ? 2 : 1)
const onResize = (changed: () => void) => {
  addEventListener('resize', changed)
  return () => removeEventListener('resize', changed)
}
export const useColumns = () => useSyncExternalStore(onResize, columnsNow)
