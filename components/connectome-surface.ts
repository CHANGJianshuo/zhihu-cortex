import type { Locus } from '../lib/domains'
import {
  axes,
  pivot,
  placeOnBrainstem,
  placeOnCerebellum,
  placeOnGyrus,
  posteriorPoint,
} from './anatomy/model'
import { clamp, surface, type Vec } from './cortex-geometry'
import type { Site } from './cortex-layout'

export interface Chart {
  side: number
  locus?: Locus
}
export interface UV {
  u: number
  v: number
}
export interface Slot extends UV {
  p: Vec
  normal: Vec
}

export const distanceSq = (a: Vec, b: Vec) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export function normalize(p: Vec): Vec {
  const length = Math.hypot(...p) || 1
  return [p[0] / length, p[1] / length, p[2] / length]
}
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const wrap = (n: number) => n - Math.floor(n)

function envelope(chart: Chart, u: number, v: number): Vec {
  if (chart.locus === 'brainstem') return posteriorPoint(2, (1 - u) / 2, v)
  if (chart.locus === 'cerebellum')
    return posteriorPoint(chart.side < 0 ? 0 : 1, (u + 1) / 2, 0.75 - v)
  return surface(u, v, chart.side)
}

// The chart derivatives convert tangential model-space displacement back to (u,v).
function frame(chart: Chart, u: number, v: number) {
  const du = minus(envelope(chart, u + 0.002, v), envelope(chart, u - 0.002, v))
  const dv = minus(envelope(chart, u, v + 0.002), envelope(chart, u, v - 0.002))
  return { du, dv }
}

export function projected(chart: Chart, uv: UV, depth: number): Slot {
  const { u, v } = uv
  const { side, locus } = chart
  const { p } =
    locus === 'brainstem'
      ? placeOnBrainstem(u, v, depth)
      : locus === 'cerebellum'
        ? placeOnCerebellum(u, v, side, depth)
        : placeOnGyrus(surface(u, v, side), side, depth)
  // Use the envelope normal for lighting; the direction of the nearest gyral line
  // is a tangent and would produce alternating light and dark vertices on one ridge.
  let normal: Vec
  if (!locus) {
    normal = normalize([
      (p[0] - side * pivot) / axes[0] ** 2,
      p[1] / axes[1] ** 2,
      p[2] / axes[2] ** 2,
    ])
  } else {
    const opposite = envelope(chart, u, v + 0.5)
    const radial: Vec =
      locus === 'cerebellum'
        ? minus(p, [side * 0.42, -0.56, -0.78])
        : minus(p, opposite)
    const { du, dv } = frame(chart, u, v)
    const n: Vec = [
      du[1] * dv[2] - du[2] * dv[1],
      du[2] * dv[0] - du[0] * dv[2],
      du[0] * dv[1] - du[1] * dv[0],
    ]
    normal = normalize(
      Math.hypot(...n) < 1e-8
        ? radial
        : dot(n, radial) < 0
          ? [-n[0], -n[1], -n[2]]
          : n,
    )
  }
  return { u, v, p, normal }
}

// Local buckets are shared by the relaxation and Gabriel neighbourhood searches.
function cells(points: { p: Vec }[], width: number) {
  const bins = new Map<number, number[]>()
  const key = (x: number, y: number, z: number) =>
    (x + 128) * 262144 + (y + 128) * 512 + z + 128
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i].p
    const k = key(
      Math.floor(x / width),
      Math.floor(y / width),
      Math.floor(z / width),
    )
    const bucket = bins.get(k)
    if (bucket) bucket.push(i)
    else bins.set(k, [i])
  }
  return (p: Vec, visit: (j: number) => void) => {
    const x = Math.floor(p[0] / width),
      y = Math.floor(p[1] / width),
      z = Math.floor(p[2] / width)
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++)
        for (let k = z - 1; k <= z + 1; k++) {
          const bucket = bins.get(key(i, j, k))
          if (bucket) for (const index of bucket) visit(index)
        }
  }
}

export function surfaceSlots(chart: Chart, count: number): Slot[] {
  const posterior = !!chart.locus
  const slots = Array.from({ length: count }, (_, i) => {
    const t = (i + 0.5) / count,
      angle = wrap((i + 0.5) * 0.618033988749895)
    const u = posterior
      ? 1.94 * (t - 0.5)
      : 0.95 *
        (((0.77 * 2) / Math.PI) * Math.asin(2 * t - 1) + 0.23 * (2 * t - 1))
    const v = posterior
      ? angle
      : 0.045 + 0.91 * (angle + 0.025 * Math.sin(2 * Math.PI * angle))
    return { u, v, p: envelope(chart, u, v) }
  })
  const spacing = Math.sqrt(
    (chart.locus === 'brainstem' ? 0.65 : posterior ? 1.1 : 6.3) / count,
  )
  for (let pass = 0; pass < 16; pass++) {
    const settled = pass >= 12
    const gap = settled ? 0.034 : spacing
    if (pass === 12)
      for (const slot of slots) slot.p = projected(chart, slot, 0.985).p
    const neighbors = cells(slots, gap)
    const shifts: Vec[] = slots.map(() => [0, 0, 0])
    slots.forEach(({ p }, i) =>
      neighbors(p, (j) => {
        if (j <= i) return
        const delta = minus(p, slots[j].p),
          dist = Math.hypot(...delta)
        if (dist >= gap || dist === 0) return
        const force = ((gap - dist) * (settled ? 0.59 : 0.32)) / dist
        for (let k = 0; k < 3; k++) {
          shifts[i][k] += delta[k] * force
          shifts[j][k] -= delta[k] * force
        }
      }),
    )
    slots.forEach((slot, i) => {
      const move = shifts[i]
      if (!move.some(Boolean)) return
      const { du, dv } = frame(chart, slot.u, slot.v)
      const a = dot(du, du),
        b = dot(du, dv),
        c = dot(dv, dv)
      const det = Math.max(1e-14, a * c - b * b),
        x = dot(move, du),
        y = dot(move, dv)
      slot.u = clamp(
        slot.u + clamp((0.004 * (c * x - b * y)) / det, -0.035, 0.035),
        posterior ? -0.98 : -0.95,
        posterior ? 0.98 : 0.95,
      )
      const v = slot.v + clamp((0.004 * (a * y - b * x)) / det, -0.055, 0.055)
      slot.v = posterior ? wrap(v) : clamp(v, 0.045, 0.955)
      slot.p = settled
        ? projected(chart, slot, 0.985).p
        : envelope(chart, slot.u, slot.v)
    })
  }
  return slots.map((s) => projected(chart, s, 0.985))
}

export function centroid(slots: Slot[], periodic: boolean): UV {
  let u = 0,
    v = 0,
    x = 0,
    y = 0
  for (const s of slots) {
    u += s.u
    v += s.v
    if (periodic) {
      x += Math.cos(2 * Math.PI * s.v)
      y += Math.sin(2 * Math.PI * s.v)
    }
  }
  return {
    u: u / slots.length,
    v: periodic ? wrap(Math.atan2(y, x) / (2 * Math.PI)) : v / slots.length,
  }
}

// Project the spatial centre of a patch onto its own sampled cortical surface.
// The closest local neighbourhood also resolves the seam in posterior longitude.
export function hubPosition(chart: Chart, slots: Slot[], depth: number) {
  const mean: Vec = [0, 0, 0]
  for (const slot of slots)
    for (let k = 0; k < 3; k++) mean[k] += slot.p[k] / slots.length
  const near = slots
    .map((slot) => ({ slot, dist: distanceSq(slot.p, mean) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 5)
  return projected(
    chart,
    centroid(
      near.map((x) => x.slot),
      !!chart.locus,
    ),
    depth,
  )
}

export function quotas(counts: number[], total: number) {
  const sum = counts.reduce((a, b) => a + b, 0)
  let cumulative = 0,
    used = 0
  return counts.map((n) => {
    cumulative += n
    const end = Math.round((total * cumulative) / sum)
    const count = end - used
    used = end
    return count
  })
}

// Pairwise power bisectors. Each exchange minimizes the combined assignment cost
// for two territories while keeping both integer capacities exactly satisfied.
export function territories(
  slots: Slot[],
  seeds: UV[],
  capacities: number[],
  periodic: boolean,
  lloyd = false,
) {
  const metric = (a: UV, b: UV) => {
    const v = Math.abs(a.v - b.v)
    return (a.u - b.u) ** 2 + (periodic ? Math.min(v, 1 - v) : v) ** 2 * 2.4
  }
  let offset = 0
  const groups = capacities.map((n) => {
    const group = slots.slice(offset, offset + n)
    offset += n
    return group
  })
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const sorted = groups[i]
          .concat(groups[j])
          .map((s) => ({ s, cost: metric(s, seeds[i]) - metric(s, seeds[j]) }))
        sorted.sort((a, b) => a.cost - b.cost)
        groups[i] = sorted.slice(0, capacities[i]).map((x) => x.s)
        groups[j] = sorted.slice(capacities[i]).map((x) => x.s)
      }
    if (lloyd && pass < 5) seeds = groups.map((g) => centroid(g, periodic))
  }
  return groups
}

export function topicSeeds(slots: Slot[], count: number): Slot[] {
  const seeds = [slots[Math.floor(slots.length / 2)]]
  const distances = slots.map(() => Infinity)
  while (seeds.length < count) {
    const last = seeds[seeds.length - 1]
    let best = 0
    slots.forEach((s, i) => {
      distances[i] = Math.min(distances[i], distanceSq(s.p, last.p))
      if (distances[i] > distances[best]) best = i
    })
    seeds.push(slots[best])
  }
  return seeds
}

export interface MeshEdge {
  from: Site
  to: Site
  kind: 'intra' | 'lobe' | 'seam' | 'vermis'
}
export function gabriel(vertices: Site[], chord: number): MeshEdge[] {
  const edges: MeshEdge[] = []
  const neighbors = cells(vertices, chord)
  const seen = new Set<number>()
  vertices.forEach((a, i) => {
    const candidates: { j: number; d: number }[] = []
    neighbors(a.p, (j) => {
      if (i === j) return
      const b = vertices[j],
        d = distanceSq(a.p, b.p)
      if (d <= chord * chord && dot(a.normal, b.normal) > 0.25)
        candidates.push({ j, d })
    })
    candidates.sort((x, y) => x.d - y.d)
    for (const { j, d } of candidates.slice(0, 12)) {
      const key = Math.min(i, j) * vertices.length + Math.max(i, j)
      if (seen.has(key)) continue
      seen.add(key)
      const b = vertices[j]
      const mid: Vec = [
        (a.p[0] + b.p[0]) / 2,
        (a.p[1] + b.p[1]) / 2,
        (a.p[2] + b.p[2]) / 2,
      ]
      if (
        candidates.some(
          (m) =>
            m.j !== j && distanceSq(vertices[m.j].p, mid) < (0.94 ** 2 * d) / 4,
        )
      )
        continue
      edges.push({
        from: a,
        to: b,
        kind:
          (a.cluster?.level === 2 && a.cluster === b.cluster) ||
          (a.level === 2 && b.cluster === a) ||
          (b.level === 2 && a.cluster === b)
            ? 'intra'
            : a.domain === b.domain
              ? 'lobe'
              : 'seam',
      })
    }
  })
  return edges
}
