import { useEffect, useRef } from 'react'
import { createLogo } from '@/components/galaxy-scene'

/** The galaxy from the overview, small and without people. Its size is that of the box it is in. */
export default function LogoGalaxy() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const logo = createLogo(canvas.current!, matchMedia('(prefers-reduced-motion: reduce)').matches)
    const box = canvas.current!.parentElement!
    const resized = new ResizeObserver(([{ contentRect: r }]) => r.width && r.height && logo.resize(r.width, r.height))
    const seen = new IntersectionObserver(([entry]) => logo.setRunning(entry.isIntersecting))
    resized.observe(box)
    seen.observe(box)
    return () => {
      resized.disconnect()
      seen.disconnect()
      logo.dispose()
    }
  }, [])
  return <canvas ref={canvas} className="absolute inset-0 size-full mask-radial-closest-side mask-radial-from-75% mask-radial-to-100% mix-blend-screen" />
}
