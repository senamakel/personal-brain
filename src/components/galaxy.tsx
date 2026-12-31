import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Color } from 'three'
import { createScene, type Intro } from '@/components/galaxy-scene'
import { SourceIcon, sourceName } from '@/components/source-icon'
import type { NameCount } from '@/lib/api'
import type { Lead } from '@/pages/map'
import { ago, plural } from '@/lib/format'
import { inTouch, layOut, orbit, type Star } from '@/lib/galaxy'
import { hrefTo, openPerson, useRoute } from '@/lib/router'
import { isSignal, SIGNALS, type SignalKind } from '@/lib/signals'
import { isStill, useAppearance } from '@/lib/appearance'
import { cn } from '@/lib/utils'
import { useBrain, useFocus, useNetwork } from '@/store'

const CALM_LABELS = 14
const MAX_LABELS = 40
const LOGO = 'pointer-events-auto flex cursor-pointer items-center justify-center border border-white/30 bg-[#0c0c0c] shadow-[0_0_18px_rgb(255_255_255/0.22)] transition hover:border-white hover:shadow-[0_0_26px_rgb(255_255_255/0.45)] focus-visible:outline-2 focus-visible:outline-ring'
/** A phone has less room for the logos. */
const wide = matchMedia('(min-width: 768px)').matches

/** Said as well, because the colour of a star alone isn't enough. */
const HAS: Record<SignalKind, string> = { need: 'needs something', offer: 'offers something', plan: 'plans something' }

type Spot = { x: number; y: number; z: number }
/** Earlier ones win when two would overlap. */
type Tag = { key: string; at: Spot; lift: number; content: ReactNode }

export default function Galaxy({ leads, intros, notes }: { leads: Lead[]; intros: Intro[]; notes: NameCount[] }) {
  const network = useNetwork()
  const { people, connections } = network
  const topics = useBrain((s) => s.topics)
  const scopes = useBrain((s) => s.scopes)
  const scope = useBrain((s) => s.scope)
  const setScope = useBrain((s) => s.setScope)
  const found = useFocus(network)
  const selected = useRoute().params.get('person')
  const [chosen, setTopic] = useState<string | null>(null)
  const [hovered, setHovered] = useState<Star | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const scene = useRef<ReturnType<typeof createScene> | null>(null)
  const place = useRef(() => {})
  const pressed = useRef<{ x: number; y: number } | null>(null)

  const white = useAppearance((s) => s.galaxy === 'white')
  const galaxy = useMemo(() => layOut(people, topics), [people, topics])
  // A search or an open person comes before the constellation picked earlier.
  const constellation = found ? undefined : galaxy.constellations.find((c) => c.name === chosen)
  const topic = constellation?.name ?? null
  const lit = useMemo(() => found ?? (constellation ? new Set(constellation.people) : null), [found, constellation])

  // Highest weight first, so each person takes the colour of the one that matters most.
  const signalOf = useMemo(() => {
    const map = new Map<string, SignalKind>()
    for (const lead of leads) if (isSignal(lead.kind) && !map.has(lead.person.id)) map.set(lead.person.id, lead.kind)
    return map
  }, [leads])

  useEffect(() => {
    const view = createScene(canvas.current!, isStill(), () => place.current())
    scene.current = view
    const resized = new ResizeObserver(([{ contentRect: r }]) => r.width && r.height && view.resize(r.width, r.height))
    // Nothing to draw while it is scrolled out of sight.
    const seen = new IntersectionObserver(([entry]) => view.setRunning(entry.isIntersecting))
    resized.observe(box.current!)
    seen.observe(box.current!)
    return () => {
      resized.disconnect()
      seen.disconnect()
      view.dispose()
      scene.current = null
    }
  }, [])

  useEffect(() => {
    // A handful of stars can be bigger than thousands.
    const scale = people.length < 400 ? 1.5 : 1
    const hues = new Map(galaxy.constellations.map((c) => [c.name, new Color(white ? '#e6e6e6' : c.color)]))
    // Fainter for those you never answered. Needs, offers and plans are bigger, so they still stand out.
    const tint = (topic: string, strength: number) => `#${hues.get(topic)!.clone().multiplyScalar(strength).getHexString()}`
    scene.current?.setGalaxy(galaxy, (s) => {
      if (s.place === 'me') return { color: '#ffffff', size: 19 }
      const signal = signalOf.get(s.id)
      if (s.place === 'quiet') return { color: s.topic ? tint(s.topic, 0.5) : '#6a6a6a', size: 0.95 * scale }
      const talk = Math.min(Math.log2(1 + people[s.index].messageCount), 6)
      const size = (s.place === 'heard' ? 1.7 : 2.2 + 0.75 * talk) * scale
      return signal ? { color: SIGNALS[signal].color, size: size + 1.6 } : { color: s.topic ? tint(s.topic, s.place === 'heard' ? 0.6 : 1) : s.place === 'heard' ? '#7c7c7c' : '#a8a8a8', size }
    })
  }, [galaxy, signalOf, people, white])

  useEffect(() => {
    const friends = selected ? connections.flatMap((c) => (c.source === selected ? [c.target] : c.target === selected ? [c.source] : [])) : []
    scene.current?.setFocus({ lit, selected, topic }, intros, friends)
    // After every setGalaxy, which lights everybody up again.
  }, [galaxy, signalOf, people, white, lit, selected, topic, intros, connections])

  useEffect(() => scene.current?.visit(selected), [galaxy, selected])

  const planets = useMemo(
    () => orbit([
      ...scopes.filter((s) => s.people > 0 && s.name !== 'manual').map((s) => ({ source: s.name, count: s.people, notes: false })),
      ...notes.filter((n) => n.count > 0 && !scopes.some((s) => s.name === n.name && s.people > 0)).map((n) => ({ source: n.name, count: n.count, notes: true })),
    ]),
    [scopes, notes],
  )

  const labels = useMemo((): Tag[] => {
    // Pages of notes are many more than people, so each is compared with its own kind.
    const most = (notes: boolean) => Math.max(...planets.filter((p) => p.notes === notes).map((p) => p.count))
    const name = (id: string, strong = false): Tag[] => {
      const star = galaxy.byId.get(id)
      if (!star) return []
      const { isMe, name, source } = people[star.index]
      return [{ key: id, at: star, lift: isMe ? 16 : 11, content: <span className={cn('text-[11px] text-[#cfcfcf]', (strong || isMe) && 'text-[13px] font-medium text-white')}>{isMe ? 'You' : <><SourceIcon source={source} className="mr-1 size-2.5 align-[-0.1em]" />{name}</>}</span> }]
    }
    const me = galaxy.stars.find((s) => s.place === 'me')
    // Those with the most messages are the ones you'd recognise.
    const known = [...(constellation ? constellation.people : signalOf.keys())]
      .flatMap((id) => galaxy.byId.get(id) ?? [])
      .sort((a, b) => people[b.index].messageCount - people[a.index].messageCount)
      .map((s) => s.id)
    const names = found ? [...found].filter((id) => id !== selected && id !== me?.id).slice(0, MAX_LABELS) : known.slice(0, constellation ? MAX_LABELS : CALM_LABELS)
    return [
      ...(selected ? name(selected, true) : []),
      ...(me ? name(me.id) : []),
      ...(selected || lit ? [] : planets.map((p): Tag => {
        const label = `${sourceName(p.source)}, ${p.notes ? plural(p.count, 'note') : plural(p.count, 'person', 'people')}`
        // The more it brought, the bigger, but none gets lost.
        const size = Math.round((wide ? 30 : 22) + (wide ? 16 : 8) * Math.sqrt(p.count / most(p.notes)))
        const look = cn(LOGO, scope && scope !== p.source && 'opacity-40', scope === p.source && 'border-foreground')
        return {
          key: `source ${p.source}`,
          at: p.at,
          lift: 0,
          content: p.notes ? (
            <a href={hrefTo('notes', { source: p.source })} aria-label={label} title={label} className={look} style={{ width: size, height: size }}><SourceIcon source={p.source} className="size-[62%]" /></a>
          ) : (
            <button type="button" aria-pressed={scope === p.source} aria-label={label} title={label} onClick={() => setScope(scope === p.source ? null : p.source)} className={look} style={{ width: size, height: size }}>
              <SourceIcon source={p.source} className="size-[62%]" />
            </button>
          ),
        }
      })),
      ...(lit ? [] : galaxy.rings.map((r): Tag => ({
        key: r.label,
        // On the side that faces the camera at first.
        at: { x: r.radius * 0.3, y: 0, z: r.radius * 0.954 },
        lift: 0,
        content: <span className="text-[10px] text-[#8f8f8f]">{r.label}</span>,
      }))),
      ...(selected ? [] : galaxy.constellations.map((c): Tag => ({
        key: `topic ${c.name}`,
        at: c.label,
        lift: 0,
        content: (
          <button
            type="button"
            aria-pressed={topic === c.name}
            onClick={() => setTopic(topic === c.name ? null : c.name)}
            className={cn(
              'pointer-events-auto cursor-pointer bg-[#060606]/70 px-2 py-0.5 text-xs font-medium tracking-wide text-[#ededed] transition-colors hover:bg-white/10 hover:text-white',
              topic === c.name && 'bg-white/10 text-white',
              topic && topic !== c.name && 'text-[#ededed]/45',
            )}
          >
            {c.name} <span className="font-normal opacity-60">{c.people.length}</span>
          </button>
        ),
      }))),
      ...names.flatMap((id) => name(id)),
    ]
  }, [galaxy, people, signalOf, found, constellation, topic, selected, lit, planets, scope, setScope])

  // Moves the labels along with the stars, without React rendering every frame.
  useLayoutEffect(() => {
    const nodes = [...(overlay.current?.children ?? [])] as HTMLElement[]
    const sizes = nodes.map((n) => ({ w: n.offsetWidth, h: n.offsetHeight }))
    place.current = () => {
      const view = scene.current
      const [width, height] = [box.current?.clientWidth ?? 0, box.current?.clientHeight ?? 0]
      if (!view) return
      const taken: { x: number; y: number; w: number; h: number }[] = []
      labels.forEach(({ at, lift }, i) => {
        const p = view.project(at)
        const { w, h } = sizes[i]
        const spot = p && { x: p.x - w / 2, y: p.y - lift - h / 2, w, h }
        const free =
          spot && spot.x > 2 && spot.y > 2 && spot.x + w < width - 2 && spot.y + h < height - 2 &&
          !taken.some((t) => spot.x < t.x + t.w + 4 && t.x < spot.x + w + 4 && spot.y < t.y + t.h && t.y < spot.y + h)
        if (free) taken.push(spot)
        const { style } = nodes[i]
        style.visibility = free ? 'visible' : 'hidden'
        style.opacity = free ? '1' : '0'
        if (free) style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`
      })
    }
  }, [labels])

  const starAt = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    return scene.current?.pick(e.clientX - r.left, e.clientY - r.top, e.pointerType === 'touch' ? 24 : 12) ?? null
  }
  const setZoom = (on: boolean) => {
    if (scene.current) scene.current.controls.enableZoom = on
  }
  const tip = hovered && galaxy.byId.get(hovered.id) === hovered ? people[hovered.index] : null
  const tipAt = tip && scene.current?.project(hovered!)

  return (
    // Dragging sideways turns the galaxy; up and down still scrolls the page on a phone. The wheel
    // scrolls the page too, until the galaxy is clicked.
    <div ref={box} className="absolute inset-0 overflow-hidden" onPointerLeave={() => (setZoom(false), setHovered(null))}>
      <canvas
        ref={canvas}
        className={cn('size-full touch-pan-y!', hovered && 'cursor-pointer')}
        onPointerDown={(e) => {
          setZoom(true)
          pressed.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          if (e.buttons === 0 && e.pointerType === 'mouse') setHovered(starAt(e))
        }}
        onPointerUp={(e) => {
          const from = pressed.current
          pressed.current = null
          // Turning the galaxy isn't a click.
          if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) return
          const star = starAt(e)
          setHovered(null)
          if (star && star.place !== 'me') return openPerson(star.id)
          openPerson(null)
          setTopic(null)
        }}
      />
      <div ref={overlay} className="pointer-events-none absolute inset-0 select-none [text-shadow:0_0_3px_#060606,0_0_3px_#060606,0_0_8px_#060606]">
        {labels.map((l) => (
          <div key={l.key} className="invisible absolute top-0 left-0 whitespace-nowrap opacity-0 transition-[opacity,visibility] duration-300 motion-reduce:transition-none">
            {l.content}
          </div>
        ))}
      </div>
      {tip && tipAt && !tip.isMe && (
        <p
          className="pointer-events-none absolute top-0 left-0 rounded-md border border-border bg-popover/95 px-2.5 py-1.5 text-xs whitespace-nowrap"
          style={{ transform: `translate(${tipAt.x}px, ${tipAt.y}px) translate(-50%, calc(-100% - 12px))` }}
        >
          <span className="block font-medium">{tip.name}</span>
          <span className="text-muted-foreground">
            {[signalOf.has(tip.id) && HAS[signalOf.get(tip.id)!], hovered!.topic, tip.lastContactAt ? `${inTouch(tip) ? 'talked' : 'wrote to you'} ${ago(tip.lastContactAt)}` : 'no messages'].filter(Boolean).join(', ')}
          </span>
        </p>
      )}
    </div>
  )
}
