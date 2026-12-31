import { lazy, Suspense } from 'react'
import { Boundary } from '@/components/boundary'

const LogoGalaxy = lazy(() => import('@/components/logo-galaxy'))

/** The logo, with the name below it. */
export const Brand = () => (
  <span className="flex flex-col items-center gap-1 pb-1 text-base font-semibold whitespace-nowrap">
    <span aria-hidden className="relative block h-28 w-full">
      {/* Without WebGL there is only the name. */}
      <Boundary fallback={() => null}>
        <Suspense>
          <LogoGalaxy />
        </Suspense>
      </Boundary>
    </span>
    <span className="brand-name">Superbrain</span>
  </span>
)
