import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  PerspectiveCamera,
  Points,
  ShaderMaterial,
  Vector2,
} from 'three'

const POINTS = 26_000

/** Small seeded generator, so the brain looks the same on every load. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 0 in the grooves of the cortex, 1 on top of the folds. */
function fold(x: number, y: number, z: number) {
  const wx = x + 0.22 * Math.sin(5 * y + 2 * z)
  const wy = y + 0.22 * Math.sin(5 * z + 3 * x)
  const wz = z + 0.22 * Math.sin(4 * x + 4 * y)
  return Math.min(1, Math.abs(Math.sin(7 * wx + 3 * wz) + Math.sin(8 * wy) * Math.cos(6 * wz)) * 1.1)
}

function brainGeometry() {
  const rand = random(7)
  const position: number[] = []
  const normal: number[] = []
  const shade: number[] = []
  const add = (p: number[], n: number[], s: number) => {
    position.push(...p)
    normal.push(...n)
    shade.push(s)
  }
  const direction = () => {
    const y = rand() * 2 - 1
    const angle = rand() * Math.PI * 2
    const r = Math.sqrt(1 - y * y)
    return [Math.cos(angle) * r, y, Math.sin(angle) * r]
  }

  while (shade.length < POINTS) {
    const [dx, dy, dz] = direction()
    const part = rand()
    if (part < 0.86) {
      // Two hemispheres, flat where they meet, narrower at the front and flatter below.
      const side = dx < 0 ? -1 : 1
      const f = fold(dx, dy, dz)
      if (rand() > 0.12 + f) continue // sparse grooves make the folds readable
      const r = 0.93 + 0.07 * f
      const width = 0.7 * (1 - 0.16 * dz)
      const y = dy < 0 ? dy * 0.5 : dy * 0.74
      add([side * (0.035 + Math.abs(dx) * width) * r, y * r, dz * r], [dx, dy, dz], f)
    } else if (part < 0.97) {
      // Cerebellum: fine horizontal ridges at the lower back.
      const ridge = Math.abs(Math.sin(dy * 16))
      if (rand() > 0.15 + ridge) continue
      add([dx * 0.44, -0.47 + dy * 0.23, -0.6 + dz * 0.32], [dx, dy, dz], ridge)
    } else {
      const t = rand()
      const angle = rand() * Math.PI * 2
      const r = 0.13 - 0.05 * t
      const [nx, nz] = [Math.cos(angle), Math.sin(angle)]
      add([nx * r, -0.42 - t * 0.6, -0.28 - t * 0.14 + nz * r], [nx, 0, nz], 0.6)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3))
  geometry.setAttribute('shade', new Float32BufferAttribute(shade, 1))
  return geometry
}

const vertexShader = /* glsl */ `
  attribute float shade;
  uniform float uTime;
  uniform float uPixels;
  uniform vec3 uLow;
  uniform vec3 uHigh;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    // See-through facing the camera and bright at the silhouette, so people inside stay visible.
    float rim = pow(1.0 - abs(dot(n, normalize(mv.xyz))), 1.8);
    // A thought: a soft wave that travels from front to back.
    float wave = pow(0.5 + 0.5 * sin(position.z * 3.2 + position.y * 1.8 + uTime * 0.9), 10.0);
    vColor = mix(uLow, uHigh, clamp(rim * 0.7 + wave * 0.7, 0.0, 1.0));
    vAlpha = (0.10 + 0.75 * rim + 0.45 * wave) * (0.35 + 0.65 * shade);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(0.0085 * uPixels / -mv.z, 1.0, 7.0);
  }
`
const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.1, d));
    #include <colorspace_fragment>
  }
`

/** A brain made of points, with a length of about 2 * radius. */
export function createBrainShell(radius: number, animate: boolean) {
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixels: { value: 1 },
      uLow: { value: new Color('#2563a8') },
      uHigh: { value: new Color('#a5e3ff') },
    },
  })
  const shell = new Points(brainGeometry(), material)
  shell.scale.setScalar(radius)
  shell.raycast = () => {} // never in the way of clicking a person
  const size = new Vector2()
  shell.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(size)
    const fov = (camera as PerspectiveCamera).fov ?? 50
    material.uniforms.uPixels.value = (radius * size.y) / 2 / Math.tan((fov * Math.PI) / 360)
    if (animate) material.uniforms.uTime.value = performance.now() / 1000
  }
  return shell
}
