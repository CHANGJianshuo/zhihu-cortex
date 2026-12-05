/* Model coordinates: X increases toward anatomical right, Y superior, Z anterior.
   The medial wall and the lateral sheet meet at the dorsal and ventral rims. */
export type Vec = [number, number, number]
export interface Camera {
  yaw: number
  pitch: number
  zoom: number
}
export interface Projection {
  x: number
  y: number
  z: number
  scale: number
}
export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value))
const { sin, cos, exp, PI, sqrt } = Math
const sq = (n: number) => n * n
const gauss = (n: number, width: number) => exp(-sq(n / width))

function sculpt(u: number, v: number, side: number) {
  const a = (PI * u) / 2,
    b = PI * v
  const t = sin(a),
    s = Math.max(0, cos(a)),
    cv = cos(b),
    sv = sin(b)
  const envelope = s ** 0.91
  const z = 1.39 * t
  const x = 0.94 * envelope * sv * (1 - 0.11 * t - 0.1 * t * t)
  const floor =
    0.54 + 0.23 * gauss(t - 0.28, 0.48) - 0.14 * gauss(t - 0.86, 0.3)
  const y =
    0.035 + 0.035 * t + envelope * (cv >= 0 ? 0.94 - 0.075 * t : floor) * cv
  // The tapered lateral sulcus separates the projecting anterior temporal tip.
  const lateral =
    gauss(y + 0.065 + 0.26 * t - 0.05 * sin(4 * t), 0.09) *
    gauss(t - 0.23, 0.6) *
    sv ** 3
  const temporal = gauss(t - 0.56, 0.4) * gauss(y + 0.32, 0.2) * sv
  // Warped fields on physical coordinates keep the folds continuous at the poles.
  const sx = x + 0.018 * side,
    sy = y + 0.025 * sin(3 * z + side)
  const A =
    z +
    0.14 * sin(5.2 * sy - 1.9 * sx) +
    0.08 * sin(7 * sx + 4.3 * z) +
    0.045 * cos(9.8 * sy + 4.4 * z)
  const B =
    sy +
    0.13 * cos(3.8 * z + 2.9 * sx) +
    0.07 * sin(5.7 * sx + 4.4 * sy) +
    0.04 * sin(8.1 * z - 3.1 * sx)
  const C =
    sx + 0.125 * sin(4.2 * z - 3.6 * sy) + 0.06 * cos(7.5 * sy + 1.8 * z)
  const field =
    0.63 * sin(16.5 * A + 8 * B + 4.6 * C) +
    0.53 * cos(14.3 * B - 9.8 * C + 5.7 * A) +
    0.39 * sin(13.75 * C - 8.8 * A + 7.1 * B) +
    0.14 * cos(17 * A - 4 * B + 6 * C)
  const sulcus = exp(-sq(field / 0.25))
  const softFold = 1 - exp(-sq(field / 0.69))
  // A single central sulcus descends obliquely from the midline onto the lateral wall.
  const central =
    gauss(z - 0.16 + 0.42 * sx - 0.12 * sin(4 * sy), 0.058) *
    clamp((sy + 0.16) * 3, 0, 1) *
    (0.78 + 0.22 * sv)
  const fold =
    (0.035 * softFold - 0.041 * sulcus - 0.05 * central) *
    (0.4 + 0.6 * envelope)
  const dx = x - 0.18 * lateral + 0.065 * temporal + fold * sv * envelope
  const dy = y + fold * cv * envelope - 0.034 * temporal
  const dz =
    z +
    fold * t +
    0.24 * temporal +
    0.045 * gauss(t + 0.85, 0.2) * gauss(y - 0.16, 0.3) * t
  return {
    p: [side * (0.035 + dx), dy, dz] as Vec,
    groove: Math.min(1, sulcus * 0.74 + lateral * 0.82 + central * 0.68),
  }
}
export function surface(u: number, v: number, side: number, depth = 1): Vec {
  const p = sculpt(clamp(u, -0.997, 0.997), clamp(v, 0.002, 0.998), side).p
  return [
    side * 0.035 + (p[0] - side * 0.035) * depth,
    p[1] * depth,
    p[2] * depth,
  ]
}
export function transform(camera: Camera, width: number, height: number) {
  const ca = cos(camera.yaw),
    sa = sin(camera.yaw),
    cb = cos(camera.pitch),
    sb = sin(camera.pitch)
  const verticalExtent = Math.hypot(
    0.97 * cb,
    sb * Math.hypot(1.43 * ca, 0.99 * sa),
  )
  const size =
    Math.min(width * 0.307, (height * 0.39) / verticalExtent) * camera.zoom
  const centerX = width * 0.5,
    centerY = height * 0.5
  const view = (p: Vec): Vec => {
    const across = ca * p[0] - sa * p[2],
      front = sa * p[0] + ca * p[2]
    return [across, cb * p[1] - sb * front, sb * p[1] + cb * front]
  }
  const project = (p: Vec): Projection => {
    const [x, y, z] = view(p),
      scale = 5.7 / (5.7 - z)
    return {
      x: centerX + x * size * scale,
      y: centerY - y * size * scale,
      z,
      scale,
    }
  }
  return { ca, sa, cb, sb, size, centerX, centerY, view, project }
}
type Mesh = {
  vertices: Vec[]
  normals: Vec[]
  tones: number[]
  triangles: number[]
}
const shells = new Map<boolean, Mesh>()
export function anatomy(interactive = false) {
  const existing = shells.get(interactive)
  if (existing) return existing
  const vertices: Vec[] = [],
    normals: Vec[] = [],
    tones: number[] = [],
    triangles: number[] = []
  const nu = interactive ? 108 : 180,
    nv = interactive ? 66 : 108
  const add = (p: Vec, g: number) => {
    vertices.push(p)
    normals.push([0, 0, 0])
    tones.push(g)
  }
  for (const side of [-1, 1]) {
    const start = vertices.length
    for (let i = 0; i <= nu; i++)
      for (let j = 0; j <= nv; j++) {
        const { p, groove } = sculpt(-1 + (2 * i) / nu, j / nv, side)
        add(p, groove)
      }
    function face(a: number, b: number, c: number) {
      const A = vertices[a],
        B = vertices[b],
        C = vertices[c]
      const ba = B.map((v, k) => v - A[k]),
        ca = C.map((v, k) => v - A[k])
      const n: Vec = [
        ba[1] * ca[2] - ba[2] * ca[1],
        ba[2] * ca[0] - ba[0] * ca[2],
        ba[0] * ca[1] - ba[1] * ca[0],
      ]
      for (const k of [a, b, c])
        for (let d = 0; d < 3; d++) normals[k][d] += n[d]
      triangles.push(a, b, c)
    }
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = start + i * (nv + 1) + j,
          b = a + nv + 1
        if (side > 0) {
          face(a, b, a + 1)
          face(a + 1, b, b + 1)
        } else {
          face(a, a + 1, b)
          face(a + 1, b + 1, b)
        }
      }
    // Separate normals preserve the crisp silhouette of the interhemispheric fissure.
    const medial = vertices.length
    for (let i = 0; i <= nu; i++) {
      const top = vertices[start + i * (nv + 1)],
        base = vertices[start + i * (nv + 1) + nv]
      add(top, 0.24)
      add(base, 0.3)
    }
    for (let i = 0; i < nu; i++) {
      const a = medial + i * 2
      if (side > 0) {
        face(a, a + 1, a + 2)
        face(a + 1, a + 3, a + 2)
      } else {
        face(a, a + 2, a + 1)
        face(a + 1, a + 2, a + 3)
      }
    }
  }
  for (const n of normals) {
    const len = Math.hypot(...n) || 1
    n[0] /= len
    n[1] /= len
    n[2] /= len
  }
  const shell = { vertices, normals, tones, triangles }
  shells.set(interactive, shell)
  return shell
}

/* Gouraud interpolation and a floating depth buffer keep the folds solid at all
   camera angles. The neutral tissue layer is cached independently of the axons. */
export function tissue(
  width: number,
  height: number,
  camera: Camera,
  rgba: Uint8ClampedArray,
  depth: Float32Array,
  interactive = false,
) {
  const { vertices, normals, tones, triangles } = anatomy(interactive)
  const T = transform(camera, width, height)
  const { ca, sa, cb, sb, size, centerX, centerY } = T
  const n = vertices.length
  const screen = new Float32Array(n * 4)
  rgba.fill(255)
  depth.fill(-Infinity)
  for (let i = 0; i < n; i++) {
    const p = vertices[i],
      normal = normals[i],
      k = i * 4
    const front = sa * p[0] + ca * p[2],
      z = sb * p[1] + cb * front
    const r = (size * 5.7) / (5.7 - z)
    screen[k] = centerX + (ca * p[0] - sa * p[2]) * r
    screen[k + 1] = centerY - (cb * p[1] - sb * front) * r
    screen[k + 2] = z
    const nz0 = sa * normal[0] + ca * normal[2],
      nz = sb * normal[1] + cb * nz0
    const nx = ca * normal[0] - sa * normal[2],
      ny = cb * normal[1] - sb * nz0
    const lambert = clamp(-0.45 * nx + 0.74 * ny + 0.49 * nz, -1, 1)
    const fog = clamp((1.4 - z) / 3.3, 0, 0.75)
    const warmth =
      192 + 40 * lambert + 15 * nz - 56 * tones[i] + 9 * (p[1] + 0.4)
    screen[k + 3] = clamp(warmth + (255 - warmth) * fog * 0.6, 111, 251)
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 4,
      b = triangles[i + 1] * 4,
      c = triangles[i + 2] * 4
    const ax = screen[a],
      ay = screen[a + 1],
      bx = screen[b],
      by = screen[b + 1],
      cx = screen[c],
      cy = screen[c + 1]
    const abx = bx - ax,
      aby = by - ay,
      acx = cx - ax,
      acy = cy - ay
    const det = abx * acy - aby * acx
    if (det >= -0.001) continue
    const x0 = clamp(Math.floor(Math.min(ax, bx, cx)), 0, width - 1),
      x1 = clamp(Math.ceil(Math.max(ax, bx, cx)), 0, width - 1)
    const y0 = clamp(Math.floor(Math.min(ay, by, cy)), 0, height - 1),
      y1 = clamp(Math.ceil(Math.max(ay, by, cy)), 0, height - 1)
    const q = 1 / det,
      az = screen[a + 2],
      bz = screen[b + 2] - az,
      cz = screen[c + 2] - az
    const ag = tones[a / 4],
      bg = tones[b / 4] - ag,
      cg = tones[c / 4] - ag
    const ac = screen[a + 3],
      bc = screen[b + 3] - ac,
      cc = screen[c + 3] - ac
    for (let y = y0; y <= y1; y++) {
      let u = ((x0 + 0.5 - ax) * acy - (y + 0.5 - ay) * acx) * q,
        v = (abx * (y + 0.5 - ay) - aby * (x0 + 0.5 - ax)) * q
      let pixel = y * width + x0
      for (let x = x0; x <= x1; x++, pixel++, u += acy * q, v -= aby * q) {
        if (u < 0 || v < 0 || u + v > 1) continue
        const z = az + bz * u + cz * v
        if (z <= depth[pixel]) continue
        depth[pixel] = z
        const g = ag + bg * u + cg * v
        const contour =
          Math.max(0, 1 - Math.abs(g - 0.35) * 26) +
          Math.max(0, 1 - Math.abs(g - 0.1) * 48)
        const grain =
          ((Math.imul(x + 913, 374761393) ^ Math.imul(y + 417, 668265263)) >>>
            29) *
          0.23
        const tone = ac + bc * u + cc * v - 6 * contour + grain
        const off = pixel * 4
        rgba[off] = tone - 2
        rgba[off + 1] = tone + 0.1
        rgba[off + 2] = tone + 2.1
      }
    }
  }
}
