import type { Graph, Insight } from '../lib/types'
import { surface, clamp, type Vec } from './cortex-geometry'

export type TargetKind = 'node' | 'cluster' | 'insight'
export type Lens = 'all' | 'conflict' | 'detox' | 'bridge'
export interface Site {
  id: string
  kind: TargetKind
  p: Vec
  label: string
  side: number
  year?: number
  personal?: boolean
  level?: 1 | 2
  cluster?: Site
  insight?: Insight
}
export interface Fiber {
  from: Site
  to: Site
  controls: [Vec, Vec, Vec, Vec]
  arc?: Vec[]
  insight?: Insight
}
const unit = (n: number) => n - Math.floor(n)
// Derive the angular coordinates from the immutable source ID so inserting one
// new answer does not rotate all older answers within the same nucleus.
function sourceSeed(id: string) {
  let hash = 2166136261
  for (let k = 0; k < id.length; k++)
    hash = Math.imul(hash ^ id.charCodeAt(k), 16777619)
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b)
  return (hash ^ (hash >>> 16)) >>> 0
}
const scale = (p: Vec, n: number): Vec => [p[0] * n, p[1] * n, p[2] * n]
const interpolate = (a: Vec, b: Vec, t: number): Vec =>
  a.map((v, j) => v + (b[j] - v) * t) as Vec
function bundle(from: Site, to: Site, insight?: Insight): Fiber {
  const a = from.p,
    b = to.p,
    crossing = a[0] * b[0] < 0
  const innerA = scale(interpolate(a, b, 0.18), 0.7),
    innerB = scale(interpolate(a, b, 0.82), 0.74)
  if (crossing && insight?.kind === 'bridge') {
    // The callosal tract bends medially and arches over the longitudinal fissure.
    innerA[0] = a[0] * 0.36
    innerB[0] = b[0] * 0.36
    innerA[1] = 0.84
    innerB[1] = 0.84
  }
  const controls: [Vec, Vec, Vec, Vec] = [a, innerA, innerB, b]
  const arc = insight
    ? Array.from({ length: 25 }, (_, i) => curvePoint(controls, i / 24))
    : undefined
  return { from, to, controls, arc, insight }
}
export function curvePoint(p: Fiber['controls'], t: number): Vec {
  const s = 1 - t
  return [0, 1, 2].map(
    (k) =>
      s * s * s * p[0][k] +
      3 * s * s * t * p[1][k] +
      3 * s * t * t * p[2][k] +
      t * t * t * p[3][k],
  ) as Vec
}
export function makeLayout(graph: Graph | null) {
  const sites: Site[] = [],
    fibers: Fiber[] = [],
    byId = new Map<string, Site>()
  const groups = new Map<string, NonNullable<typeof graph>['sources']>()
  for (const src of graph?.sources ?? []) {
    const key = src.side + '\u0000' + src.cluster
    const group = groups.get(key)
    if (group) group.push(src)
    else groups.set(key, [src])
  }
  const register = (site: Site) => {
    sites.push(site)
    byId.set(site.id, site)
  }
  for (const side of [-1, 1]) {
    const sorted = Array.from(groups.values())
      .filter((g) => g[0].side === (side === 1 ? 'right' : 'left'))
      .sort((a, b) => a[0].cluster.localeCompare(b[0].cluster, 'zh-CN'))
    const regions = new Map<string, Site>()
    const regionNames = [
      ...new Set(
        sorted.map((g) => g[0].region).filter((name): name is string => !!name),
      ),
    ]
    regionNames.forEach((name, j) => {
      const u = -0.76 + (1.52 * (j + 0.5)) / regionNames.length,
        v = 0.18 + 0.61 * unit(j * 0.618 + 0.32)
      const region: Site = {
        id: name,
        kind: 'cluster',
        p: surface(u, v, side, 0.45),
        label: name,
        side,
        level: 1,
      }
      regions.set(name, region)
      register(region)
    })
    sorted.forEach((group, g) => {
      const u =
        sorted.length > 1 ? -0.76 + (1.52 * (g + 0.5)) / sorted.length : 0
      const v = 0.16 + 0.63 * unit(g * 0.618 + 0.33)
      const cluster: Site = {
        id: group[0].cluster,
        kind: 'cluster',
        p: surface(u, v, side, 0.69),
        label: group[0].cluster,
        side,
        level: 2,
        cluster: regions.get(group[0].region ?? ''),
      }
      register(cluster)
      if (cluster.cluster) fibers.push(bundle(cluster.cluster, cluster))
      const spread = Math.min(
        1.75,
        0.23 + 2.6 * Math.sqrt(group.length / (graph?.sources.length || 1)),
      )
      group.forEach((src) => {
        const seed = sourceSeed(src.id)
        const r = Math.sqrt(((seed & 0xffff) + 0.5) / 65536),
          theta = ((seed >>> 16) * 2 * Math.PI) / 65536
        // Reflect at the parametric boundaries to keep density smooth at a lobe's tip.
        const fold = (x: number, lo: number, hi: number) =>
          lo +
          Math.abs(((x - lo + 2 * (hi - lo)) % (2 * (hi - lo))) - (hi - lo))
        const pu = fold(u + spread * r * Math.cos(theta), -0.975, 0.975) * -1
        const pv =
          1 - fold(v + spread * r * Math.sin(theta) * 0.68, 0.012, 0.988)
        const time =
          src.saved && src.saved <= Date.now() / 1000
            ? src.saved
            : (src.created ?? src.edited)
        const year = time ? new Date(time * 1000).getUTCFullYear() : undefined
        const node: Site = {
          id: src.id,
          kind: 'node',
          label: src.title,
          p: surface(
            pu,
            pv,
            side,
            0.88 +
              0.12 *
                (year
                  ? clamp(
                      (year - 2015) /
                        Math.max(1, new Date().getFullYear() - 2015),
                      0,
                      1,
                    )
                  : unit(seed * 0.4142)),
          ),
          year,
          side,
          cluster,
          personal: src.origin === 'personal',
        }
        register(node)
        fibers.push(bundle(node, cluster))
      })
    })
  }
  for (const [i, insight] of (graph?.insights ?? []).entries()) {
    const a = byId.get(insight.sources[0]),
      b = byId.get(insight.sources[1])
    if (!a || !b) continue
    let p = interpolate(a.p, b.p, 0.48)
    if (insight.kind === 'bridge') {
      if (a.side === b.side) continue
      p = curvePoint(bundle(a, b, insight).controls, 0.5)
    } else if (insight.kind === 'live') {
      p = surface(
        0.84 - 0.1 * unit(i * 0.618),
        0.22 + 0.12 * unit(i * 0.414),
        a.side,
        0.46,
      )
    } else {
      p[1] += 0.055 + 0.09 * unit(i * 0.618)
      p[0] += 0.035 * a.side
    }
    const beacon: Site = {
      id: insight.id,
      kind: 'insight',
      p,
      label: insight.title,
      side: a.side,
      insight,
    }
    register(beacon)
    if (insight.kind === 'bridge') fibers.push(bundle(a, b, insight))
    else fibers.push(bundle(beacon, a, insight), bundle(beacon, b, insight))
  }
  return { sites, fibers, byId }
}
export function shortestAngle(target: number, current: number) {
  return (
    current + Math.atan2(Math.sin(target - current), Math.cos(target - current))
  )
}
export function focusAngles(p: Vec) {
  const length = Math.hypot(...p) || 1
  return {
    yaw: Math.atan2(p[0], p[2]),
    pitch: clamp(Math.asin(p[1] / length), -1.27, 1.27),
  }
}
