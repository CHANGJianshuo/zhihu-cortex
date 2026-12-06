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
    cerebralVertices: data.cerebralVertices,
    cerebellumVertices: data.cerebellumVertices,
  }
}
let fibers: ReturnType<typeof decodeFibers> | undefined
export const corticalFibers = () => (fibers ??= decodeFibers())

const cell = (x: number) => Math.floor(x / 0.14)
const key = (x: number, y: number, z: number) =>
  (x + 32) * 4096 + (y + 32) * 64 + z + 32

function indexSegments() {
  const { positions: p, lengths, banks, cerebralVertices } = corticalFibers()
  const grid = new Map<number, number[]>()
  let start = 0
  for (const [strand, count] of lengths.entries()) {
    if (start >= cerebralVertices) break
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
function* gyralCandidates(target: Vec, side: number) {
  const grid = (segments ??= indexSegments())
  const { leftVertices, cerebralVertices } = corticalFibers()
  const [x, y, z] = target
  const ix = cell(x),
    iy = cell(y),
    iz = cell(z)
  for (let a = ix - 1; a <= ix + 1; a++) {
    for (let b = iy - 1; b <= iy + 1; b++) {
      for (let c = iz - 1; c <= iz + 1; c++) {
        const candidates = grid.get(key(a, b, c))
        if (!candidates) continue
        for (const i of candidates) {
          if (i >= cerebralVertices || i < leftVertices !== side < 0) continue
          yield i
        }
      }
    }
  }
}

function settle(
  target: Vec,
  candidates: Iterable<number>,
  radius: number,
  attraction: number,
) {
  const { positions: p } = corticalFibers()
  const [x, y, z] = target
  let best = radius * radius,
    nearest = -1,
    along = 0
  for (const i of candidates) {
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
      position[j] +=
        attraction * (p[nearest + j] + along * tangent[j] - position[j])
      tangent[j] /= length
    }
  }
  return { p: position, tangent }
}

export function placeOnGyrus(target: Vec, side: number, depth: number, attraction = 0.48) {
  const hit = settle(target, gyralCandidates(target, side), 0.14, attraction)
  hit.p[0] = side * pivot + (hit.p[0] - side * pivot) * depth
  hit.p[1] *= depth
  hit.p[2] *= depth
  return hit
}

// The smaller posterior surfaces have separate compact segment lists. An exact
// nearest-segment search also works across gaps at the end of the medulla.
function posteriorSegments() {
  const f = corticalFibers()
  const left: number[] = [],
    right: number[] = [],
    stem: number[] = []
  let start = 0
  for (const [strand, length] of f.lengths.entries()) {
    const end = start + length
    if (start >= f.cerebralVertices && f.banks[strand] < 4) {
      for (let i = start; i + 1 < end; i++) {
        const list =
          start >= f.cerebellumVertices
            ? stem
            : f.positions[i * 3] + f.positions[(i + 1) * 3] < 0
              ? left
              : right
        list.push(i)
      }
    }
    start = end
  }
  return { left, right, stem }
}
let posterior: ReturnType<typeof posteriorSegments> | undefined

const posteriorGrid = new Int16Array(unpack(data.posteriorGrid.positions))

// Bilinear interpolation of the registered left, right and stem surfaces in the bake.
export function posteriorPoint(part: number, latitude: number, longitude: number): Vec {
  const { rows, columns } = data.posteriorGrid
  const row = Math.max(0, Math.min(1, latitude)) * (rows - 1)
  const col = (longitude - Math.floor(longitude)) * columns
  const i = Math.min(Math.floor(row), rows - 2)
  const j = Math.floor(col)
  const t = col - j
  const start = ((part * rows + i) * columns + j) * 3
  const next = start + (((j + 1) % columns) - j) * 3
  const stride = columns * 3
  const result: Vec = [0, 0, 0]
  for (let k = 0; k < 3; k++) {
    const a = posteriorGrid[start + k] * (1 - t) + posteriorGrid[next + k] * t
    const b = posteriorGrid[start + stride + k] * (1 - t) + posteriorGrid[next + stride + k] * t
    result[k] = (a + (b - a) * (row - i)) / 16384
  }
  return result
}

export function placeOnBrainstem(u: number, v: number, depth = 1, attraction = 0.48) {
  const row = (1 - u) / 2
  const target = posteriorPoint(2, row, v)
  const opposite = posteriorPoint(2, row, v + 0.5)
  const hit = settle(target, (posterior ??= posteriorSegments()).stem, Infinity, attraction)
  for (const k of [0, 2]) {
    const center = (target[k] + opposite[k]) / 2
    hit.p[k] = center + (hit.p[k] - center) * depth
  }
  return hit
}

export function placeOnCerebellum(u: number, v: number, side: number, depth = 1, attraction = 0.48) {
  const center: Vec = [side * 0.42, -0.56, -0.78]
  const target = posteriorPoint(side < 0 ? 0 : 1, (u + 1) / 2, 0.75 - v)
  const index = (posterior ??= posteriorSegments())
  const hit = settle(target, side < 0 ? index.left : index.right, Infinity, attraction)
  for (let i = 0; i < 3; i++)
    hit.p[i] = center[i] + (hit.p[i] - center[i]) * depth
  return hit
}
