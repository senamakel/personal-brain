import { Component, lazy, Suspense, type ReactNode } from 'react'

const LogoGalaxy = lazy(() => import('@/components/logo-galaxy'))

/** Without WebGL there is only the name. */
class WebGLBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  render = () => (this.state.failed ? null : this.props.children)
}

/** The logo, with the name below it. */
export const Brand = () => (
  <span className="flex flex-col items-center gap-1 pb-1 text-base font-semibold whitespace-nowrap">
    <span aria-hidden className="relative block h-28 w-full">
      <WebGLBoundary>
        <Suspense>
          <LogoGalaxy />
        </Suspense>
      </WebGLBoundary>
    </span>
    <span className="brand-name">Superbrain</span>
  </span>
)
