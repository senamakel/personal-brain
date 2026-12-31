import type { ComponentProps } from 'react'
import { Switch as Radix } from 'radix-ui'
import { cn } from '@/lib/utils'

/** On or off, and takes effect at once. Needs a label: `aria-label`, or a <label> with its id. */
export const Switch = ({ className, ...props }: ComponentProps<typeof Radix.Root>) => (
  <Radix.Root
    className={cn(
      'inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-input p-0.5 transition-colors hover:border-foreground/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 data-[state=checked]:justify-end data-[state=checked]:border-star data-[state=checked]:bg-star',
      className,
    )}
    {...props}
  >
    <Radix.Thumb className="aspect-square h-full rounded-full bg-muted-foreground data-[state=checked]:bg-background" />
  </Radix.Root>
)
