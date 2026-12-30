import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { armColor, chance, EDGE, twist, type Arm, type Galaxy, type Ring, type Star } from '@/lib/galaxy'

const DUST = 16_000
const CLOUDS = 420
const CENTRE = new Vector3()
/** Seen from above at an angle, so the arms and rings can be read. */
const VIEW = new Vector3(0.25, 0.74, 0.78).normalize()
const FOV = 40
/** Flatter, because the logo is wider than high. */
const LOGO_VIEW = new Vector3(0.12, 0.5, 0.86).normalize()

/** Soft round points that keep their size in the world, but never get too small to see. */
const points = (alpha: string) =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPixels: { value: 1 }, uRatio: { value: 1 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 tint;
      attribute float size;
      attribute float lit;
      attribute float phase;
      uniform float uTime;
      uniform float uPixels;
      uniform float uRatio;
      uniform float uFade;
      varying vec3 vTint;
      varying float vLit;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vTint = tint;
        gl_Position = projectionMatrix * mv;
        float wanted = size * uPixels / -mv.z;
        float least = 1.6 * uRatio;
        gl_PointSize = clamp(wanted, least, 220.0 * uRatio);
        // One that should be smaller than a pixel gets fainter instead.
        vLit = lit * uFade * min(wanted / least, 1.0) * (0.88 + 0.12 * sin(uTime * 1.4 + phase * 40.0));
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vTint;
      varying float vLit;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float core = smoothstep(0.34, 0.16, d);
        float glow = pow(1.0 - d, 2.4);
        gl_FragColor = vec4(mix(vTint, vec3(1.0), core * 0.18), (${alpha}) * vLit);
        #include <colorspace_fragment>
      }`,
  })

const attributes = (count: number) => ({
  position: new Float32Array(count * 3),
  tint: new Float32Array(count * 3),
  size: new Float32Array(count),
  lit: new Float32Array(count).fill(1),
  phase: Float32Array.from({ length: count }, (_, i) => chance(String(i), 9)),
})
const geometryOf = (a: ReturnType<typeof attributes>) => {
  const geometry = new BufferGeometry()
  for (const [name, array] of Object.entries(a)) geometry.setAttribute(name, new BufferAttribute(array, name === 'position' || name === 'tint' ? 3 : 1))
  return geometry
}

const WHITE = new Color('#ffffff')
/** Arms of equal width, for when there are no constellations to follow. */
const evenArms = (n: number): Arm[] => Array.from({ length: n }, (_, i) => ({ angle: ((i + 0.5) / n) * Math.PI * 2, width: (Math.PI * 2) / n, color: armColor(i) }))

/** Dust and soft clouds that follow the same arms as the people. Pure scenery. */
function dust(arms: Arm[], grains = DUST) {
  const a = attributes(grains + CLOUDS)
  const color = new Color()
  // Old stars make the middle of a galaxy warm, young ones its arms blue.
  const core = new Color('#ffe2b0')
  const hues = arms.map((a) => new Color(a.color))
  for (let i = 0; i < grains + CLOUDS; i++) {
    const id = String(i)
    const cloud = i >= grains
    const radius = cloud ? 14 + 100 * chance(id, 1) : 3 + 125 * chance(id, 1) ** 1.15
    const lean = (chance(id, 2) + chance(id, 3) + chance(id, 4)) / 1.5 - 1
    const arm = Math.floor(chance(id, 5) * arms.length)
    const angle = arms[arm].angle + lean * 0.5 * arms[arm].width + twist(Math.max(radius, 6))
    a.position.set([Math.cos(angle) * radius, (chance(id, 6) + chance(id, 7) - 1) * (3 + 11 * Math.exp(-radius / 16)), Math.sin(angle) * radius], i * 3)
    color.lerpColors(core, hues[arm], Math.min(Math.max(radius - 8, 0) / 34, 1))
    // A few bright grains stay white, or it would look painted.
    if (!cloud && chance(id, 10) > 0.8) color.lerp(WHITE, 0.6)
    a.tint.set(color.toArray(), i * 3)
    a.size[i] = cloud ? 20 + 26 * chance(id, 8) : 0.8 + 1.6 * chance(id, 8) ** 3
    a.lit[i] = cloud ? 0.15 * (1 - radius / 135) : 0.7 * (1 - radius / 140)
  }
  return new Points(geometryOf(a), points('glow'))
}

const lineMaterial = () => new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending })
type Segment = { a: Vector3 | Star; b: Vector3 | Star; color: Color; from: number; to: number }
/** Additive, so a darker colour is a fainter line. */
function setLines(lines: LineSegments, segments: Segment[]) {
  const position = segments.flatMap(({ a, b }) => [a.x, a.y, a.z, b.x, b.y, b.z])
  const color = segments.flatMap(({ color: c, from, to }) => [c.r * from, c.g * from, c.b * from, c.r * to, c.g * to, c.b * to])
  lines.geometry.dispose()
  lines.geometry = new BufferGeometry()
  lines.geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  lines.geometry.setAttribute('color', new Float32BufferAttribute(color, 3))
}

const ringSegments = (rings: Ring[]) =>
  rings.flatMap(({ radius }) =>
    Array.from({ length: 180 }, (_, i): Segment => {
      const point = (k: number) => new Vector3(Math.cos((k / 180) * Math.PI * 2) * radius, 0, Math.sin((k / 180) * Math.PI * 2) * radius)
      return { a: point(i), b: point(i + 0.5), color: RING, from: 1, to: 1 }
    }),
  )
const RING = new Color('#3a3a3a')
const ARC = new Color('#ffffff')

export type Look = { color: string; size: number }
export type Focus = { lit: Set<string> | null; selected: string | null; topic: string | null }
export type Intro = { a: string; b: string }

/** The three.js side of the galaxy. React decides what is in it and what is lit; this draws it. */
export function createScene(canvas: HTMLCanvasElement, still: boolean, onFrame: () => void) {
  const renderer = new WebGLRenderer({ canvas, antialias: true })
  renderer.setClearColor('#060606')
  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 1, 2000)
  const controls = new OrbitControls(camera, canvas)
  Object.assign(controls, { enableDamping: !still, enablePan: false, enableZoom: false, autoRotateSpeed: 0.22, minDistance: 18, maxDistance: 520, maxPolarAngle: Math.PI * 0.49 })

  const lines = new LineSegments(new BufferGeometry(), lineMaterial())
  const rings = new LineSegments(new BufferGeometry(), lineMaterial())
  const arcs = new LineSegments(new BufferGeometry(), lineMaterial())
  for (const l of [rings, lines, arcs]) l.frustumCulled = false
  scene.add(rings, lines, arcs)
  const pointMaterials: ShaderMaterial[] = []
  let haze: Points | undefined
  let stars: Points | undefined
  let galaxy: Galaxy = { stars: [], byId: new Map(), constellations: [], rings: [] }
  let size = { width: 1, height: 1 }
  let target = new Float32Array()
  let settled = true
  let flight: { from: Vector3; to: Vector3; lookFrom: Vector3; lookTo: Vector3; start: number } | undefined
  let away = false

  const home = () => {
    // Fits the whole disc, whichever of the two directions is the tighter one.
    const fit = 1 / Math.tan((FOV * Math.PI) / 360)
    return VIEW.clone().multiplyScalar(EDGE * fit * Math.max((0.98 * size.height) / size.width, 0.8) + 30)
  }
  const fly = (to: Vector3, lookTo: Vector3) => {
    if (!still) return void (flight = { from: camera.position.clone(), to, lookFrom: controls.target.clone(), lookTo, start: performance.now() })
    camera.position.copy(to)
    controls.target.copy(lookTo)
  }
  const drop = (p: Points | undefined) => {
    if (!p) return
    scene.remove(p)
    p.geometry.dispose()
    const material = p.material as ShaderMaterial
    material.dispose()
    pointMaterials.splice(pointMaterials.indexOf(material), 1)
  }
  const show = (p: Points) => {
    p.frustumCulled = false
    pointMaterials.push(p.material as ShaderMaterial)
    scene.add(p)
    return p
  }
  const updatePixels = () => {
    for (const { uniforms } of pointMaterials) {
      uniforms.uRatio.value = renderer.getPixelRatio()
      uniforms.uPixels.value = (size.height * renderer.getPixelRatio()) / 2 / Math.tan((FOV * Math.PI) / 360)
    }
  }

  const frame = (now: number) => {
    if (flight) {
      const t = Math.min((now - flight.start) / 1300, 1)
      const ease = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
      camera.position.lerpVectors(flight.from, flight.to, ease)
      controls.target.lerpVectors(flight.lookFrom, flight.lookTo, ease)
      if (t === 1) flight = undefined
    }
    controls.update()
    if (!still) for (const { uniforms } of pointMaterials) uniforms.uTime.value = now / 1000
    if (!settled && stars) {
      const lit = stars.geometry.getAttribute('lit') as BufferAttribute
      settled = true
      for (let i = 0; i < target.length; i++) {
        const gap = target[i] - lit.array[i]
        if (Math.abs(gap) > 0.005 && !still) {
          lit.array[i] += gap * 0.14
          settled = false
        } else lit.array[i] = target[i]
      }
      lit.needsUpdate = true
    }
    renderer.render(scene, camera)
    onFrame()
  }

  const spot = new Vector3()
  /** Where a point is on the canvas, in CSS pixels, or null when it is behind the camera. */
  const project = (p: { x: number; y: number; z: number }) => {
    spot.set(p.x, p.y, p.z).project(camera)
    return spot.z > 1 ? null : { x: ((spot.x + 1) / 2) * size.width, y: ((1 - spot.y) / 2) * size.height }
  }

  return {
    controls,
    project,
    setRunning: (on: boolean) => renderer.setAnimationLoop(on ? frame : null),
    resize(width: number, height: number) {
      size = { width, height }
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      updatePixels()
      if (!away) {
        flight = undefined
        camera.position.copy(home())
      }
    },
    setGalaxy(next: Galaxy, look: (star: Star) => Look) {
      const arms = (g: Galaxy) => JSON.stringify(g.constellations.map((c) => [c.angle, c.width]))
      if (haze === undefined || arms(next) !== arms(galaxy)) {
        drop(haze)
        haze = show(dust(next.constellations.length ? next.constellations : evenArms(5)))
      }
      galaxy = next
      drop(stars)
      const a = attributes(next.stars.length)
      const color = new Color()
      next.stars.forEach((s, i) => {
        const { color: tint, size } = look(s)
        a.position.set([s.x, s.y, s.z], i * 3)
        a.tint.set(color.set(tint).toArray(), i * 3)
        a.size[i] = size
      })
      stars = show(new Points(geometryOf(a), points('core + glow * 0.6')))
      target = Float32Array.from(a.lit)
      setLines(rings, ringSegments(next.rings))
      updatePixels()
    },
    setFocus({ lit, selected, topic }: Focus, intros: Intro[], friends: string[]) {
      galaxy.stars.forEach((s, i) => (target[i] = !lit || lit.has(s.id) || s.place === 'me' ? (s.place === 'quiet' && !lit ? 0.5 : 1) : 0.1))
      settled = false
      // Up close it would only be a fog around them.
      if (haze) (haze.material as ShaderMaterial).uniforms.uFade.value = selected ? 0.25 : lit ? 0.6 : 1
      setLines(lines, [
        ...galaxy.constellations.flatMap((c) => {
          const strength = topic === c.name ? 1 : selected ? 0.03 : lit ? 0.08 : 0.55
          const color = new Color(c.color)
          return c.lines.map(([a, b]): Segment => ({ a, b, color, from: strength, to: strength }))
        }),
        ...friends.flatMap((id): Segment[] => {
          const [a, b] = [selected && galaxy.byId.get(selected), galaxy.byId.get(id)]
          return a && b ? [{ a, b, color: ARC, from: 0.8, to: 0.25 }] : []
        }),
      ])
      setLines(
        arcs,
        intros.flatMap(({ a, b }): Segment[] => {
          const [from, to] = [galaxy.byId.get(a), galaxy.byId.get(b)]
          if (!from || !to) return []
          const strength = !lit ? 0.24 : a === selected || b === selected || (lit.has(a) && lit.has(b)) ? 1 : 0.02
          const rise = 5 + Math.hypot(from.x - to.x, from.z - to.z) * 0.14
          const point = (t: number) => new Vector3(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t + rise * 4 * t * (1 - t), from.z + (to.z - from.z) * t)
          return Array.from({ length: 28 }, (_, i) => ({ a: point(i / 28), b: point((i + 1) / 28), color: ARC, from: strength, to: strength }))
        }),
      )
    },
    /** Goes to someone, or back to where the whole galaxy is in view. */
    visit(id: string | null) {
      const star = id ? galaxy.byId.get(id) : undefined
      controls.autoRotate = !star && !still
      if (star) {
        const at = new Vector3(star.x, star.y, star.z)
        // From further out and above, so that you and everyone closer are in the background.
        const outward = at.lengthSq() > 1 ? at.clone().setY(0).normalize() : new Vector3(0, 0, 1)
        fly(at.clone().addScaledVector(outward, 46).add(new Vector3(0, 32, 0)), at)
        away = true
      } else if (away) {
        fly(home(), CENTRE.clone())
        away = false
      }
    },
    /** Whoever is drawn nearest to this spot. */
    pick(x: number, y: number, reach: number) {
      let best: Star | null = null
      let nearest = reach
      galaxy.stars.forEach((s, i) => {
        if (target[i] < 0.2) return
        const p = project(s)
        if (!p) return
        // The faint ones shouldn't get in the way of someone you know.
        const d = Math.hypot(p.x - x, p.y - y) * (s.place === 'quiet' ? 1.8 : 1)
        if (d < nearest) [best, nearest] = [s, d]
      })
      return best as Star | null
    },
    dispose() {
      renderer.setAnimationLoop(null)
      controls.dispose()
      drop(haze)
      drop(stars)
      for (const l of [rings, lines, arcs]) {
        l.geometry.dispose()
        l.material.dispose()
      }
      renderer.dispose()
    },
  }
}

const LOGO_ARMS = 5
const LOGO_COLORS = ['#ffa800', '#00dc82', '#ff2e63', '#3da5ff', '#a78bfa', '#ffffff']
const LOGO_FRAME_MS = 1000 / 30

/**
 * The same galaxy as a small logo: its dust, light and colours, with made-up stars instead of people, so it needs
 * no data. The background is black, for `mix-blend-screen`.
 */
export function createLogo(canvas: HTMLCanvasElement, still: boolean) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
  renderer.setClearColor('#000000')
  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 1, 2000)
  const a = attributes(LOGO_ARMS * 34 + 1)
  const color = new Color()
  for (let i = 1; i < a.size.length; i++) {
    const id = `logo ${i}`
    const radius = 16 + 82 * Math.sqrt(chance(id, 1))
    const angle = ((i % LOGO_ARMS) / LOGO_ARMS + 0.1) * Math.PI * 2 + twist(radius) + (chance(id, 2) + chance(id, 3) - 1) * 0.42
    a.position.set([Math.cos(angle) * radius, (chance(id, 4) - 0.5) * 6, Math.sin(angle) * radius], i * 3)
    a.tint.set(color.set(LOGO_COLORS[Math.floor(chance(id, 5) * LOGO_COLORS.length)]).toArray(), i * 3)
    a.size[i] = 7 + 8 * chance(id, 6) ** 2
  }
  // The bright one in the middle.
  a.tint.set([1, 1, 1], 0)
  a.size[0] = 54
  const layers = [dust(evenArms(LOGO_ARMS), 7_000), new Points(geometryOf(a), points('core + glow * 0.6'))]
  for (const layer of layers) {
    layer.frustumCulled = false
    scene.add(layer)
  }
  // Brighter than behind the people, where it is only scenery.
  ;(layers[0].material as ShaderMaterial).uniforms.uFade.value = 2.2
  let last = 0
  const draw = (now: number) => {
    if (now - last < LOGO_FRAME_MS - 2) return
    last = now
    scene.rotation.y = 0.5 + now / 9_000
    for (const { material } of layers) (material as ShaderMaterial).uniforms.uTime.value = now / 1000
    renderer.render(scene, camera)
  }
  return {
    resize(width: number, height: number) {
      const ratio = Math.min(devicePixelRatio, 2)
      renderer.setPixelRatio(ratio)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.position.copy(LOGO_VIEW).multiplyScalar((EDGE * 1.04) / Math.tan((FOV * Math.PI) / 360) / camera.aspect + 40)
      // The near side looks bigger, so the middle of the picture is in front of the centre.
      camera.lookAt(0, 0, 20)
      camera.updateProjectionMatrix()
      for (const { material } of layers) {
        const { uniforms } = material as ShaderMaterial
        // Smaller points than in the big one, or it would be a blur.
        uniforms.uRatio.value = ratio * 0.6
        uniforms.uPixels.value = (height * ratio) / 2 / Math.tan((FOV * Math.PI) / 360)
      }
      last = 0
      if (still) draw(performance.now())
    },
    setRunning: (on: boolean) => renderer.setAnimationLoop(on && !still ? draw : null),
    dispose() {
      renderer.setAnimationLoop(null)
      for (const layer of layers) {
        layer.geometry.dispose()
        ;(layer.material as ShaderMaterial).dispose()
      }
      renderer.dispose()
    },
  }
}
