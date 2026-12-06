import type { Locus } from '../lib/domains'
import {
  axes,
  pivot,
  corticalFibers,
  placeOnBrainstem,
  placeOnCerebellum,
  placeOnGyrus,
  posteriorPoint,
} from './anatomy/model'
import { clamp, surface, type Vec } from './cortex-geometry'

export interface Chart {
  side: number
  locus?: Locus
}
export interface UV {
  u: number
  v: number
}
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const minus = (a: Vec, b: Vec): Vec => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
export const distanceSq = (a: Vec, b: Vec) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
export function normalize(p: Vec): Vec {
  const r = Math.hypot(...p) || 1
  return [p[0] / r, p[1] / r, p[2] / r]
}
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const stemCore: Vec = [0, -0.66, -0.37]
export const cerebellarCore: Vec = [0, -0.61, -0.79]

export function position(chart: Chart, uv: UV, depth: number) {
  const { side, locus } = chart,
    { u, v } = uv
  const hit =
    locus === 'brainstem'
      ? placeOnBrainstem(u, v, depth, 0.8)
      : locus === 'cerebellum'
        ? placeOnCerebellum(u, v, side, depth, 0.8)
        : placeOnGyrus(
            surface(u, v, side),
            side,
            depth,
            depth < 0.89 ? 0.35 : 0.8,
          )
  const { p } = hit
  let radial: Vec = [
    (p[0] - side * pivot) / axes[0] ** 2,
    p[1] / axes[1] ** 2,
    p[2] / axes[2] ** 2,
  ]
  if (locus === 'cerebellum') radial = minus(p, [side * 0.42, -0.56, -0.78])
  if (locus === 'brainstem')
    radial = minus(p, posteriorPoint(2, (1 - u) / 2, v + 0.5))
  const normal = normalize(radial)
  const tangent =
    hit.tangent ??
    normalize(cross(normal, Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
  return { side, locus, u, v, p, depth, normal, tangent }
}

// Sample short runs along registered gyral banks. Only the sampled coordinates
// survive into the layout. A curve is created later only when two sites join it.
function cerebralStrands() {
  const data = corticalFibers(),
    strands: { start: number; end: number }[][] = [[], []]
  let start = 0
  for (const [i, length] of data.lengths.entries()) {
    if (start >= data.cerebralVertices) break
    if (data.banks[i] < 4 && length >= 4)
      strands[Number(start >= data.leftVertices)].push({
        start,
        end: start + length,
      })
    start += length
  }
  return strands
}
let banks: ReturnType<typeof cerebralStrands> | undefined
export function anatomicalSamples(
  chart: Chart,
  count: number,
  seed: number,
): UV[] {
  let state = seed
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
  const points: UV[] = []
  const strands = (banks ??= cerebralStrands())[Number(chart.side > 0)]
  const xyz = corticalFibers().positions
  while (points.length < count) {
    if (chart.locus || random() < 0.52 || !strands.length) {
      const t = 2 * random() - 1
      points.push({
        u: 0.96 * (chart.locus ? t : (2 * Math.asin(t)) / Math.PI),
        v: 0.025 + 0.95 * random(),
      })
      continue
    }
    const strand = strands[Math.floor(random() * strands.length)]
    let k = strand.start + Math.floor(random() * (strand.end - strand.start))
    let distance = 1
    const direction = k < (strand.start + strand.end) / 2 ? 1 : -1
    for (
      let n = 0;
      k >= strand.start && k < strand.end && n < 11 && points.length < count;
      k += direction
    ) {
      const j = k * 3
      if (distance >= 0.049) {
        const x = (xyz[j] * chart.side - pivot) / axes[0],
          y = xyz[j + 1] / axes[1],
          z = xyz[j + 2] / axes[2]
        points.push({
          u: clamp(
            (2 * Math.atan2(z, Math.hypot(x, y))) / Math.PI +
              (random() - 0.5) * 0.013,
            -0.96,
            0.96,
          ),
          v: clamp(
            Math.atan2(x, y) / Math.PI + (random() - 0.5) * 0.012,
            0.025,
            0.975,
          ),
        })
        n++
        distance = 0
      }
      const next = (k + direction) * 3
      if (next >= strand.start * 3 && next < strand.end * 3)
        distance += Math.hypot(
          xyz[j] - xyz[next],
          xyz[j + 1] - xyz[next + 1],
          xyz[j + 2] - xyz[next + 2],
        )
    }
  }
  return points
}

// Bisect the sampled coordinates by seed direction and exact membership counts.
// The underlying MRI positions are never relaxed toward a regular lattice.
export function patches(points: UV[], seeds: UV[], sizes: number[]): UV[][] {
  const result: UV[][] = seeds.map(() => [])
  function split(local: UV[], ids: number[]) {
    if (ids.length === 1) {
      result[ids[0]] = local
      return
    }
    const spread = (axis: 'u' | 'v') =>
      Math.max(...ids.map((i) => seeds[i][axis])) -
      Math.min(...ids.map((i) => seeds[i][axis]))
    const axis = spread('u') > 1.5 * spread('v') ? 'u' : 'v'
    ids.sort((a, b) => seeds[a][axis] - seeds[b][axis] || a - b)
    const mid = Math.ceil(ids.length / 2),
      left = ids.slice(0, mid),
      right = ids.slice(mid)
    const mean = (group: number[], k: 'u' | 'v') =>
      group.reduce((n, i) => n + seeds[i][k], 0) / group.length
    const du = mean(right, 'u') - mean(left, 'u'),
      dv = 2.4 * (mean(right, 'v') - mean(left, 'v'))
    local.sort((a, b) => du * (a.u - b.u) + dv * (a.v - b.v))
    const cut = left.reduce((n, i) => n + sizes[i], 0)
    split(local.slice(0, cut), left)
    split(local.slice(cut), right)
  }
  if (seeds.length)
    split(
      points,
      seeds.map((_, i) => i),
    )
  return result
}

// Both searches only need the current cell and its immediate neighbours.
export function neighborhood<T extends { p: Vec }>(width: number) {
  const cells = new Map<string, T[]>()
  const cell = (v: number) => Math.floor(v / width)
  return {
    add(item: T) {
      const key = item.p.map(cell).join(',')
      const bin = cells.get(key)
      if (bin) bin.push(item)
      else cells.set(key, [item])
    },
    *near(p: Vec) {
      const [x, y, z] = p.map(cell)
      for (let i = x - 1; i <= x + 1; i++)
        for (let j = y - 1; j <= y + 1; j++)
          for (let k = z - 1; k <= z + 1; k++) {
            const bin = cells.get(i + ',' + j + ',' + k)
            if (bin) yield* bin
          }
    },
  }
}

// Only colliding answer centres move. The input remains on its original
// gyral strand everywhere the minimum picking distance is already met.
export function separateAnswers(
  nodes: { p: Vec; normal: Vec; tangent: Vec }[],
) {
  const gap = 0.016,
    grid = neighborhood<{ p: Vec }>(gap)
  for (const node of nodes) {
    const original = node.p
    const axis = normalize(
      cross(
        node.normal,
        Math.abs(node.normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0],
      ),
    )
    const other = cross(node.normal, axis)
    for (let attempt = 0; ; attempt++) {
      let overlaps = false
      for (const other of grid.near(node.p)) {
        if (distanceSq(node.p, other.p) < gap * gap) {
          overlaps = true
          break
        }
      }
      if (!overlaps) {
        grid.add(node)
        break
      }
      const angle = (attempt + 1) * 2.4,
        r = gap * Math.sqrt(attempt + 1) * 0.7
      node.p = original.map(
        (v, k) =>
          v + r * (axis[k] * Math.cos(angle) + other[k] * Math.sin(angle)),
      ) as Vec
    }
  }
}
