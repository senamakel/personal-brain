import { useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph3D, { type ForceGraphMethods } from 'react-force-graph-3d'
import {
  AdditiveBlending,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { createBrainShell } from '@/components/brain-shell'
import type { Connection, FactWithPerson, Person } from '@/lib/api'
import { openPerson, useRoute } from '@/lib/router'
import { isSignal, SIGNALS, type SignalKind } from '@/lib/signals'
import { useFocus, useNetwork } from '@/store'

type Node = Person & { x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number; fx?: number; fy?: number; fz?: number }
type Link = Connection

const NEUTRAL = '#8fb8d8'
const ME = '#ffffff'
const ORIGIN = { x: 0, y: 0, z: 0 }
/** Above this many people, plain links are only drawn for the selected person. */
const MAX_LINKS_FOR = 400
const MAX_LABELS = 60
/** How many when nobody is picked out */
const CALM_LABELS = 16
const sphere = new SphereGeometry(1, 20, 14)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Links hold ids at first; the simulation swaps them for node objects. */
const idOf = (end: unknown) => (typeof end === 'object' && end ? (end as Node).id : String(end))

const glowTexture = (() => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, 'rgba(255,255,255,0.9)')
  gradient.addColorStop(0.25, 'rgba(255,255,255,0.35)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  return new CanvasTexture(canvas)
})()

function label(text: string, height: number) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = '500 44px "Geist Variable", sans-serif'
  ctx.font = font
  canvas.width = Math.ceil(ctx.measureText(text).width) + 24
  canvas.height = 64
  ctx.font = font // resizing the canvas resets its state
  ctx.textBaseline = 'middle'
  ctx.shadowColor = '#05080d'
  ctx.shadowBlur = 10
  ctx.fillStyle = '#eef6fb'
  ctx.fillText(text, 12, 32)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  const sprite = new Sprite(new SpriteMaterial({ map, depthTest: false, depthWrite: false }))
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1)
  sprite.renderOrder = 2
  sprite.raycast = () => {}
  return sprite
}

/** Pulls people back inside the brain when the layout pushes them out of it. */
function insideBrain(radius: number) {
  const [rx, ry, rz] = [radius * 0.55, radius * 0.45, radius * 0.78]
  const centerY = radius * 0.08
  let nodes: Node[] = []
  const force = () => {
    for (const n of nodes) {
      const y = n.y! - centerY
      const d = Math.hypot(n.x! / rx, y / ry, n.z! / rz)
      if (d <= 1) continue
      const pull = (1 / d - 1) * 0.35
      n.vx! += n.x! * pull
      n.vy! += y * pull
      n.vz! += n.z! * pull
    }
  }
  force.initialize = (next: Node[]) => void (nodes = next)
  return force
}

export default function NetworkGraph({ leads }: { leads: FactWithPerson[] }) {
  const network = useNetwork()
  const { people, connections } = network
  const selectedId = useRoute().params.get('person')
  const focus = useFocus(network)
  const container = useRef<HTMLDivElement>(null)
  const graph = useRef<ForceGraphMethods<Node, Link> | undefined>(undefined)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const ready = size.width > 0
  const large = people.length > MAX_LINKS_FOR
  const radius = 70 + 34 * Math.cbrt(people.length)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [])

  // Nothing to draw while it is scrolled out of sight.
  useEffect(() => {
    if (!ready) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) graph.current?.resumeAnimation()
      else graph.current?.pauseAnimation()
    })
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [ready])

  // The wheel scrolls the page until the brain is clicked.
  const setZoom = (on: boolean) => {
    const controls = graph.current?.controls() as { enableZoom: boolean } | undefined
    if (controls) controls.enableZoom = on
  }
  useEffect(() => void (ready && setZoom(false)), [ready])

  // Where the camera rests. Narrow screens need to stand further back to fit the brain.
  const distance = radius * Math.max(1, 1.1 / (size.width / size.height || 1))
  const homeRef = useRef(ORIGIN)
  homeRef.current = { x: distance * 1.75, y: distance * 0.46, z: distance * 0.92 }

  // The simulation mutates its input, so hand it copies rather than store objects.
  const graphData = useMemo(
    () => ({
      nodes: people.map((p): Node => (p.isMe ? { ...p, fx: 0, fy: radius * 0.08, fz: 0 } : { ...p })),
      links: connections.map((c): Link => ({ ...c })),
    }),
    [people, connections, radius],
  )

  // Keep people and names readable as the brain grows and the camera moves back.
  const scale = Math.max(1, radius / 195)
  // Names also have to make up for a short view.
  const nameScale = scale * Math.min(Math.max(1, 760 / (size.height || 760)), 1.9)

  const strength = useMemo(() => {
    const map = new Map<string, number>()
    for (const c of connections)
      for (const id of [c.source, c.target]) map.set(id, Math.max(map.get(id) ?? 0, c.strength))
    return map
  }, [connections])

  // Newest lead first, so each person takes the colour of their latest one.
  const signalOf = useMemo(() => {
    const map = new Map<string, SignalKind>()
    for (const lead of leads) if (isSignal(lead.kind) && !map.has(lead.person.id)) map.set(lead.person.id, lead.kind)
    return map
  }, [leads])

  const labelled = useMemo(() => {
    if (focus) return new Set([...focus].slice(0, MAX_LABELS))
    const ids = people.length <= CALM_LABELS ? people.map((p) => p.id) : [...signalOf.keys()]
    return new Set(ids.slice(0, CALM_LABELS))
  }, [focus, people, signalOf])

  const colorOf = (node: Person) => {
    if (node.isMe) return ME
    const signal = signalOf.get(node.id)
    return signal ? SIGNALS[signal].color : NEUTRAL
  }

  const nodeObject = useMemo(
    () => (node: Node) => {
      const lit = !focus || focus.has(node.id)
      const active = node.id === selectedId
      const color = colorOf(node)
      const bright = node.isMe || signalOf.has(node.id)
      const r = (node.isMe ? 5 : 1.6 + 0.5 * Math.min(strength.get(node.id) ?? 1, 5)) * (active ? 1.5 : 1) * (large && !bright && !active ? 0.6 : Math.sqrt(scale))

      const group = new Group()
      const core = new Mesh(sphere, new MeshBasicMaterial({ color, transparent: !lit, opacity: lit ? 1 : 0.15 }))
      core.scale.setScalar(r)
      group.add(core)
      // Thousands of faint glows cost half the frame rate and can't be told apart.
      if (lit && (!large || bright || active || focus)) {
        const glow = new Sprite(
          new SpriteMaterial({
            map: glowTexture,
            color,
            blending: AdditiveBlending,
            transparent: true,
            depthWrite: false,
            opacity: active ? 1 : bright ? 0.75 : 0.3,
          }),
        )
        glow.scale.setScalar(r * (active ? 7 : bright ? 9 : 6))
        glow.raycast = () => {}
        group.add(glow)
      }
      if (labelled.has(node.id) || active || node.isMe) {
        const text = label(node.name, (active ? 9 : 6.5) * nameScale)
        text.position.y = r + 6 * nameScale
        group.add(text)
      }
      return group
    },
    [focus, selectedId, signalOf, strength, labelled, scale, nameScale, large],
  )

  const touches = (link: Link, id: string | null) => id !== null && (idOf(link.source) === id || idOf(link.target) === id)
  const signalEnd = (link: Link) => signalOf.get(idOf(link.target)) ?? signalOf.get(idOf(link.source))

  // Scenery, forces and the opening shot.
  useEffect(() => {
    const fg = graph.current
    if (!ready || !fg) return
    const shell = createBrainShell(radius, !reducedMotion)
    fg.scene().add(shell)
    fg.d3Force('brain', insideBrain(radius) as never)
    fg.d3Force('charge')?.strength(-radius * 0.45 * Math.min(1, 50 / people.length))
    // Closer friends sit closer to you. The spread per person fills the brain instead of
    // leaving everyone with the same strength on one shell.
    fg.d3Force('link')?.distance((l: Link) => {
      const spread = (Number(idOf(l.target)) * 0.618034) % 1
      return radius * Math.max(0.2, (0.88 - 0.12 * l.strength) * (0.5 + 0.5 * Math.cbrt(spread)))
    })

    const camera = fg.camera() as PerspectiveCamera
    camera.far = radius * 40
    camera.updateProjectionMatrix()
    fg.cameraPosition(homeRef.current, ORIGIN)
    return () => {
      fg.scene().remove(shell)
      shell.geometry.dispose()
      shell.material.dispose()
    }
  }, [ready, radius, people.length])

  // Drift around slowly until someone is selected, then fly to them.
  useEffect(() => {
    const fg = graph.current
    if (!ready || !fg) return
    const controls = fg.controls() as { autoRotate: boolean; autoRotateSpeed: number }
    controls.autoRotate = !selectedId && !reducedMotion
    controls.autoRotateSpeed = 0.5
    const node = graphData.nodes.find((n) => n.id === selectedId)
    const ms = reducedMotion ? 0 : 1400
    if (node?.x !== undefined) {
      const target = { x: node.x, y: node.y!, z: node.z! }
      // Look from outside and a little to the side, so I'm not hidden right behind them.
      const direction = new Vector3(target.x, target.y, target.z)
      if (direction.length() < 1) direction.set(1, 0.2, 0.6)
      direction.normalize()
      const side = new Vector3(0, 1, 0).cross(direction).normalize()
      const position = direction.addScaledVector(side, 0.9).setY(direction.y + 0.25).setLength(radius * 0.95)
      position.add(target as Vector3)
      fg.cameraPosition(position, target, ms)
      return () => {
        fg.cameraPosition(homeRef.current, ORIGIN, ms)
      }
    }
  }, [ready, selectedId, graphData, radius])

  return (
    // Dragging sideways turns the brain; up and down still scrolls the page on a phone.
    <div ref={container} className="absolute inset-0 [&_canvas]:touch-pan-y!" onPointerLeave={() => setZoom(false)} onPointerDown={() => setZoom(true)}>
      {ready && (
        <ForceGraph3D<Node, Link>
          ref={graph}
          {...size}
          graphData={graphData}
          controlType="orbit"
          backgroundColor="#070c13"
          showNavInfo={false}
          enableNodeDrag={false}
          // Settles before it shows, but a big network would hold up the page for seconds.
          warmupTicks={large ? 12 : 60}
          cooldownTime={6000}
          // The tooltip renders HTML, and imported names aren't trusted.
          nodeLabel={(node) => (labelled.has(node.id) ? '' : escapeHtml(node.name))}
          nodeThreeObject={nodeObject}
          linkColor={(l) => {
            const kind = signalEnd(l)
            const lit = !focus || (focus.has(idOf(l.source)) && focus.has(idOf(l.target)))
            if (!lit) return '#0d1822'
            return touches(l, selectedId) ? '#d7f1ff' : kind ? SIGNALS[kind].color : '#3d6484'
          }}
          linkVisibility={(l) => !large || touches(l, selectedId) || (!selectedId && signalEnd(l) !== undefined)}
          linkOpacity={0.35}
          // Sparks run along the links that lead somewhere.
          linkDirectionalParticles={(l) => {
            if (reducedMotion) return 0
            if (selectedId) return touches(l, selectedId) ? 3 : 0
            return signalEnd(l) && (!focus || focus.has(idOf(l.target))) ? 1 : 0
          }}
          linkDirectionalParticleWidth={1.2 * Math.sqrt(scale)}
          linkDirectionalParticleResolution={10}
          linkDirectionalParticleSpeed={0.006}
          linkDirectionalParticleColor={(l) => {
            const kind = signalEnd(l)
            return kind ? SIGNALS[kind].color : '#d7f1ff'
          }}
          onNodeClick={(node) => openPerson(node.id)}
          onBackgroundClick={() => openPerson(null)}
        />
      )}
    </div>
  )
}
