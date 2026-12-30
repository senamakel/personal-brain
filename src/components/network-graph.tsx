import { useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph3D from 'react-force-graph-3d'
import { CanvasTexture, Group, Mesh, MeshLambertMaterial, SphereGeometry, Sprite, SpriteMaterial } from 'three'
import type { Person } from '@/lib/api'
import { useBrain } from '@/store'

const COLORS = ['#7dd3fc', '#c4b5fd', '#6ee7b7', '#fcd34d', '#fda4af', '#fdba74']

function colorFor(key: string) {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return COLORS[hash % COLORS.length]
}

function label(text: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = '500 40px sans-serif'
  ctx.font = font
  canvas.width = Math.ceil(ctx.measureText(text).width) + 16
  canvas.height = 56
  ctx.font = font // resizing the canvas resets its state
  ctx.fillStyle = '#e5e5e5'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 8, 28)
  const sprite = new Sprite(new SpriteMaterial({ map: new CanvasTexture(canvas), depthWrite: false }))
  sprite.scale.set(canvas.width / 10, canvas.height / 10, 1)
  sprite.position.y = 9
  return sprite
}

function personObject(person: Person) {
  const group = new Group()
  group.add(
    new Mesh(
      new SphereGeometry(4, 24, 24),
      new MeshLambertMaterial({ color: colorFor(person.company ?? person.source) }),
    ),
    label(person.name),
  )
  return group
}

export default function NetworkGraph() {
  const people = useBrain((s) => s.people)
  const connections = useBrain((s) => s.connections)
  const select = useBrain((s) => s.select)
  const container = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [])

  // The simulation mutates its input, so hand it copies rather than store objects.
  const graphData = useMemo(
    () => ({ nodes: people.map((p) => ({ ...p })), links: connections.map((c) => ({ ...c })) }),
    [people, connections],
  )

  return (
    <div ref={container} className="absolute inset-0 overflow-hidden">
      {size.width > 0 && (
        <ForceGraph3D
          {...size}
          graphData={graphData}
          backgroundColor="#0a0a0a"
          showNavInfo={false}
          // The built-in tooltip renders names as HTML; imported names aren't trusted.
          nodeLabel={() => ''}
          nodeThreeObject={personObject}
          linkColor={() => '#a3a3a3'}
          linkOpacity={0.5}
          linkWidth={(link) => link.strength / 2}
          onNodeClick={(node) => void select(node.id)}
          onBackgroundClick={() => void select(null)}
        />
      )}
    </div>
  )
}
