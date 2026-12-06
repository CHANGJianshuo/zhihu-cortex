import { domains, domainOf } from '../lib/domains'
import type { Graph, Insight } from '../lib/types'
import { placeOnGyrus } from './anatomy/model'
import { surface, clamp, type Vec } from './cortex-geometry'

export type TargetKind = 'node' | 'cluster' | 'insight'
export type Lens = 'all' | 'conflict' | 'detox' | 'bridge'
export interface Site {
  id: string
  kind: TargetKind
  p: Vec
  label: string
  side: number
  domain?: string
  color?: string
  year?: number
  phase?: number
  personal?: boolean
  level?: 1 | 2
  cluster?: Site
  insight?: Insight
}
export interface Fiber {
  domain?: string
  color?: string
  from: Site
  to: Site
  controls: [Vec, Vec, Vec, Vec]
  stem?: [Vec, Vec, Vec, Vec]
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
function linkControls(
  a: Vec,
  target: Vec,
  tangent?: Vec,
  stem?: Fiber['controls'],
  bridge = false,
): Fiber['controls'] {
  const b = stem?.[0] ?? target
  const innerA = scale(interpolate(a, b, 0.18), tangent ? 0.98 : 0.7),
    innerB = scale(interpolate(a, b, 0.82), tangent ? 0.93 : 0.74)
  if (tangent) {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2]
    const direction =
      dx * tangent[0] + dy * tangent[1] + dz * tangent[2] >= 0 ? 1 : -1
    const reach = direction * Math.min(0.11, Math.hypot(dx, dy, dz) * 0.38)
    for (let j = 0; j < 3; j++) innerA[j] += reach * tangent[j]
  }
  if (stem) {
    const approach = Math.min(
      0.65,
      Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 2.8,
    )
    for (let j = 0; j < 3; j++)
      innerB[j] = b[j] + (b[j] - stem[1][j]) * approach
  }
  if (bridge && a[0] * b[0] < 0) {
    // The callosal tract bends medially and arches over the longitudinal fissure.
    innerA[0] = a[0] * 0.36
    innerB[0] = b[0] * 0.36
    innerA[1] = 0.84
    innerB[1] = 0.84
  }
  return [a, innerA, innerB, b]
}
function bundle(
  from: Site,
  to: Site,
  insight?: Insight,
  tangent?: Vec,
  stem?: Fiber['controls'],
): Fiber {
  const controls = linkControls(
    from.p,
    to.p,
    tangent,
    stem,
    insight?.kind === 'bridge',
  )
  const arc = insight
    ? Array.from({ length: 25 }, (_, i) => curvePoint(controls, i / 24))
    : undefined
  return {
    from,
    to,
    controls,
    stem,
    arc,
    insight,
    domain: from.domain,
    color: from.color,
  }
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
      ...new Set(sorted.map((g) => g[0].region ?? g[0].cluster)),
    ]
    regionNames.forEach((name, j) => {
      const u = -0.76 + (1.52 * (j + 0.5)) / regionNames.length,
        v = 0.18 + 0.61 * unit(j * 0.618 + 0.32)
      const region: Site = {
        id: name,
        kind: 'cluster',
        p: surface(domainOf(name)?.u ?? u, domainOf(name)?.v ?? v, side, 0.66),
        label: domainOf(name)?.name ?? name,
        domain: name,
        color: domainOf(name)?.color,
        side,
        level: 1,
      }
      regions.set(name, region)
      register(region)
    })
    sorted.forEach((group, g) => {
      const region = group[0].region ?? group[0].cluster
      const domain = domainOf(region)
      const u = domain
        ? domain.u + 0.34 * (unit(g * 0.618 + 0.24) - 0.5)
        : sorted.length > 1
          ? -0.76 + (1.52 * (g + 0.5)) / sorted.length
          : 0
      const v = domain
        ? domain.v + 0.24 * (unit(g * 0.414 + 0.13) - 0.5)
        : 0.16 + 0.63 * unit(g * 0.618 + 0.33)
      const cluster: Site = {
        id: group[0].cluster,
        kind: 'cluster',
        p: surface(u, v, side, 0.69),
        label: group[0].cluster,
        domain: region,
        color: domain?.color,
        side,
        level: 2,
        cluster: regions.get(region),
      }
      register(cluster)
      if (cluster.cluster) fibers.push(bundle(cluster.cluster, cluster))
      const spread = domain
        ? 0.31
        : Math.min(
            1.75,
            0.23 + 2.6 * Math.sqrt(group.length / (graph?.sources.length || 1)),
          )
      const branches = group.length < 12 ? 0 : group.length < 55 ? 3 : 4
      const stems: Fiber['controls'][] = Array.from(
        { length: branches },
        (_, i) => {
          const angle = (2 * Math.PI * (i + 0.5)) / branches
          const join = surface(
            u + spread * 0.46 * Math.cos(angle),
            v + spread * 0.32 * Math.sin(angle),
            side,
            0.83,
          )
          return [
            join,
            interpolate(join, cluster.p, 0.35),
            scale(interpolate(join, cluster.p, 0.77), 0.97),
            cluster.p,
          ]
        },
      )
      // A stable order also gives each topic a reproducible sample of links in the overview.
      const ordered = group
        .map((src) => ({
          src,
          seed: sourceSeed(src.id),
          order: sourceSeed('edge/' + src.id),
        }))
        .sort((a, b) => a.order - b.order || a.src.id.localeCompare(b.src.id))
      ordered.forEach(({ src, seed }) => {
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
        const depth =
          0.91 +
          0.08 *
            (year
              ? clamp(
                  (year - 2015) / Math.max(1, new Date().getFullYear() - 2015),
                  0,
                  1,
                )
              : unit(seed * 0.4142))
        const { p, tangent } = placeOnGyrus(surface(pu, pv, side), side, depth)
        const node: Site = {
          id: src.id,
          kind: 'node',
          label: src.title,
          domain: region,
          color: domain?.color,
          p,
          year,
          side,
          cluster,
          phase: pu * 5 + pv * 4,
          personal: src.origin === 'personal',
        }
        register(node)
        fibers.push(
          bundle(
            node,
            cluster,
            undefined,
            tangent,
            stems[Math.floor((theta * branches) / (2 * Math.PI))],
          ),
        )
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
      domain: a.domain,
      color: a.color,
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

// The signed-out preview uses the same gyral positions and local routing as the graph.
function restingLayout() {
  const nuclei: { p: Vec; color: string; radius: number }[] = []
  const tracts: {
    controls: Fiber['controls']
    colors: [string, string]
    callosal: boolean
  }[] = []
  const anchors = domains.map((domain, i) => {
    const side = domain.side === 'left' ? -1 : 1
    const { p: anchor, tangent } = placeOnGyrus(
      surface(domain.u, domain.v, side),
      side,
      0.985,
    )
    const core = surface(domain.u, domain.v, side, 0.69)
    const colors: [string, string] = [domain.color, domain.color]
    tracts.push({
      controls: linkControls(anchor, core, tangent),
      colors,
      callosal: false,
    })
    nuclei.push({ p: core, color: domain.color, radius: 2.15 })
    for (let j = 0; j < 6; j++) {
      const angle = 2 * Math.PI * unit((j + 1) * 0.618 + i * 0.414)
      const radius = 0.16 + 0.16 * unit(0.29 + j * 0.381 + i * 0.17)
      const tip = placeOnGyrus(
        surface(
          domain.u + radius * Math.cos(angle),
          domain.v + radius * 0.7 * Math.sin(angle),
          side,
        ),
        side,
        0.96,
      )
      tracts.push({
        controls: linkControls(tip.p, core, tip.tangent),
        colors,
        callosal: false,
      })
      nuclei.push({ p: tip.p, color: domain.color, radius: 1.55 })
    }
    return { domain, anchor, core }
  })
  const left = anchors
    .filter((a) => a.domain.side === 'left')
    .sort((a, b) => a.core[2] - b.core[2])
  const right = anchors
    .filter((a) => a.domain.side === 'right')
    .sort((a, b) => a.core[2] - b.core[2])
  left.forEach((a, i) => {
    const b = right[Math.round((i * (right.length - 1)) / (left.length - 1))]
    const innerA = scale(a.core, 0.5),
      innerB = scale(b.core, 0.53)
    innerA[1] += 0.23
    innerB[1] += 0.19
    tracts.push({
      controls: [a.core, innerA, innerB, b.core],
      colors: [a.domain.color, b.domain.color],
      callosal: true,
    })
  })
  return { nuclei, tracts, anchors }
}
export const resting = restingLayout()
