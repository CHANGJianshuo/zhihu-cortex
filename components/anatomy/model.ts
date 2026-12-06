import data from './pial.json'
import type { Vec } from '../cortex-geometry'

function unpack(base64: string) {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes.buffer
}

const radii = new Uint16Array(unpack(data.radii))
export const axes = data.axes
export const pivot = data.pivot

/** Bilinear sample of the outer pial envelope, measured on each hemisphere. */
export function surfaceRadius(u: number, v: number, side: number) {
  const row = ((u + 1) / 2) * (data.rows - 1)
  const col = v * (data.columns - 1)
  const i = Math.min(Math.floor(row), data.rows - 2)
  const j = Math.min(Math.floor(col), data.columns - 2)
  const k = ((side < 0 ? 0 : data.rows) + i) * data.columns + j
  const t = col - j
  const a = radii[k] * (1 - t) + radii[k + 1] * t
  const b = radii[k + data.columns] * (1 - t) + radii[k + data.columns + 1] * t
  return (a + (row - i) * (b - a)) / 16384
}

function decodeFibers() {
  return {
    positions: Float32Array.from(
      new Int16Array(unpack(data.positions)),
      (n) => n / 16384,
    ),
    normals: Float32Array.from(
      new Int8Array(unpack(data.normals)),
      (n) => n / 127,
    ),
    lengths: data.lengths,
    // Crown paths are 0, sulcal bank paths are 1–3, and short pial edges are 4–7 by shadow.
    banks: new Uint8Array(unpack(data.banks)),
    leftVertices: data.leftVertices,
  }
}
let fibers: ReturnType<typeof decodeFibers> | undefined
export const corticalFibers = () => (fibers ??= decodeFibers())

const cell = (x: number) => Math.floor(x / 0.14)
const key = (x: number, y: number, z: number) =>
  (x + 32) * 4096 + (y + 32) * 64 + z + 32

function indexSegments() {
  const { positions: p, lengths, banks } = corticalFibers()
  const grid = new Map<number, number[]>()
  let start = 0
  for (const [strand, count] of lengths.entries()) {
    if (banks[strand] >= 4) {
      start += count
      continue
    }
    for (let i = start; i + 1 < start + count; i++) {
      const k = i * 3
      const id = key(
        cell((p[k] + p[k + 3]) / 2),
        cell((p[k + 1] + p[k + 4]) / 2),
        cell((p[k + 2] + p[k + 5]) / 2),
      )
      const list = grid.get(id)
      if (list) list.push(i)
      else grid.set(id, [i])
    }
    start += count
  }
  return grid
}
let segments: ReturnType<typeof indexSegments> | undefined

/** Settle a post near a local gyral strand and route its first connection along the bank. */
export function placeOnGyrus(target: Vec, side: number, depth: number) {
  const grid = (segments ??= indexSegments())
  const { positions: p, leftVertices } = corticalFibers()
  const [x, y, z] = target
  const ix = cell(x),
    iy = cell(y),
    iz = cell(z)
  let best = 0.14 ** 2,
    nearest = -1,
    along = 0
  for (let a = ix - 1; a <= ix + 1; a++) {
    for (let b = iy - 1; b <= iy + 1; b++) {
      for (let c = iz - 1; c <= iz + 1; c++) {
        const candidates = grid.get(key(a, b, c))
        if (!candidates) continue
        for (const i of candidates) {
          if (i < leftVertices !== side < 0) continue
          const k = 3 * i,
            dx = p[k + 3] - p[k],
            dy = p[k + 4] - p[k + 1],
            dz = p[k + 5] - p[k + 2]
          const t = Math.max(
            0,
            Math.min(
              1,
              ((x - p[k]) * dx + (y - p[k + 1]) * dy + (z - p[k + 2]) * dz) /
                (dx * dx + dy * dy + dz * dz || 1),
            ),
          )
          const d =
            (x - p[k] - t * dx) ** 2 +
            (y - p[k + 1] - t * dy) ** 2 +
            (z - p[k + 2] - t * dz) ** 2
          if (d < best) {
            best = d
            nearest = k
            along = t
          }
        }
      }
    }
  }
  const position: Vec = [...target]
  let tangent: Vec | undefined
  if (nearest >= 0) {
    tangent = [
      p[nearest + 3] - p[nearest],
      p[nearest + 4] - p[nearest + 1],
      p[nearest + 5] - p[nearest + 2],
    ]
    const length = Math.hypot(...tangent) || 1
    for (let j = 0; j < 3; j++) {
      // A little of the original offset keeps adjacent posts separately pickable.
      position[j] += 0.79 * (p[nearest + j] + along * tangent[j] - position[j])
      tangent[j] /= length
    }
  }
  position[0] = side * pivot + (position[0] - side * pivot) * depth
  position[1] *= depth
  position[2] *= depth
  return { p: position, tangent }
}
