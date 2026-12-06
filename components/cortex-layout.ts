import {
  brainstemDomain,
  cerebellumDomain,
  domains,
  domainOf,
  type Locus,
} from '../lib/domains'
import { sourceYear, timelineBasis } from '../lib/insight-lens'
import type { Graph, Insight, Source } from '../lib/types'
import {
  placeOnBrainstem,
  placeOnCerebellum,
  placeOnGyrus,
} from './anatomy/model'
import { surface, clamp, type Vec } from './cortex-geometry'

export type TargetKind = 'node' | 'cluster' | 'insight'
export type { Lens } from '../lib/insight-lens'
export interface Site {
  id: string
  kind: TargetKind
  p: Vec
  label: string
  side: number
  locus?: Locus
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
  projection?: boolean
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
  route: 'cortical' | 'bridge' = 'cortical',
  origin: Vec = [0, 0, 0],
): Fiber['controls'] {
  const b = stem?.[0] ?? target
  const innerA = interpolate(origin, interpolate(a, b, 0.18), tangent ? 0.98 : 0.7)
  const innerB = interpolate(origin, interpolate(a, b, 0.82), tangent ? 0.93 : 0.74)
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
  if (route === 'bridge' && a[0] * b[0] < 0) {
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
  tangent?: Vec,
  stem?: Fiber['controls'],
): Fiber {
  return {
    from,
    to,
    controls: linkControls(
      from.p,
      to.p,
      tangent,
      stem,
      'cortical',
      localOrigin(from.locus),
    ),
    stem,
    domain: from.domain,
    color: from.color,
  }
}
function insightFiber(
  from: Site,
  to: Site,
  insight: Insight,
  bend?: Vec,
): Fiber {
  const controls: Fiber['controls'] = bend
    ? [
        from.p,
        interpolate(from.p, bend, 2 / 3),
        interpolate(to.p, bend, 2 / 3),
        to.p,
      ]
    : linkControls(
        from.p,
        to.p,
        undefined,
        undefined,
        from.locus || to.locus ? 'cortical' : 'bridge',
        from.locus === to.locus ? localOrigin(from.locus) : undefined,
      )
  return {
    from,
    to,
    insight,
    controls,
    arc: Array.from({ length: 25 }, (_, i) => curvePoint(controls, i / 24)),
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
type PosteriorDomain = typeof brainstemDomain | typeof cerebellumDomain
const dailyTopic = /睡懒觉|睡眠|作息|饮食|日常|身体|健康|精力|观察/
const dailyContext = /情绪|上班|通勤|起居|生活习惯/
const practicalTopic = /实操|技艺|手工|手艺|工艺|烘焙|烹饪|练习|维修|制作|编织|雕刻|做饭|饺子|馒头/
const marketTopic = /超市|消费|购物|市场|房[地产价屋租子]|租房|零售|古董/
type Assignment = { domain: PosteriorDomain; topic: string }

// Partition once, before the time and origin filters. Only display membership changes.
function posteriorAssignments(sources: Source[]) {
  const assigned = new Map<string, Assignment>()
  const ordered = [...sources].sort((a, b) => sourceSeed(a.id) - sourceSeed(b.id) || a.id.localeCompare(b.id))
  const minimum = Math.min(8, Math.floor(sources.length / 2))
  // Reserve the other locus's minimum even when every topic matches the first.
  const capacity = Math.min(60, sources.length - minimum)
  for (const domain of [brainstemDomain, cerebellumDomain]) {
    const stem = domain === brainstemDomain
    const primary = stem ? dailyTopic : practicalTopic
    const topicLimit = stem ? 3 : 2
    const floor = stem ? Math.min(8, Math.ceil(sources.length / 2)) : minimum
    const groups = new Map<string, { score: number; members: Source[] }>()
    for (const source of ordered) {
      if (assigned.has(source.id)) continue
      const topic = source.cluster
      const name = topic.split(' · ').pop() ?? topic
      const score = primary.test(name) ? 3 : stem && dailyContext.test(name) ? 2
        : !stem && source.region === domain.region ? 1 : 0
      if (!score) continue
      const group = groups.get(topic) ?? { score, members: [] }
      group.members.push(source)
      groups.set(topic, group)
    }
    const ranked = [...groups.entries()].sort(([a, x], [b, y]) =>
      y.score - x.score || y.members.length - x.members.length || a.localeCompare(b, 'zh-CN'))
    let chosen = ranked.slice(0, topicLimit)
    if (chosen.length === topicLimit && chosen.reduce((n, [, g]) => n + g.members.length, 0) < floor)
      chosen = chosen.slice(0, -1) // Keep a topic slot for the small-graph fallback.
    for (const [, g] of chosen)
      g.members.sort((a, b) => Number(primary.test(b.title)) - Number(primary.test(a.title)))
    let count = 0
    // Round-robin keeps one large topic from consuming the entire anatomical surface.
    for (let i = 0; count < capacity && chosen.some(([, g]) => i < g.members.length); i++) {
      for (const [topic, g] of chosen) {
        if (i >= g.members.length || count >= capacity) continue
        assigned.set(g.members[i].id, { domain, topic })
        count++
      }
    }
    if (count < floor) {
      const remaining = ordered.filter(s => !assigned.has(s.id))
      remaining.sort((a, b) => Number(primary.test(b.title)) - Number(primary.test(a.title)))
      const fallback = remaining.slice(0, floor - count)
      const topic = new Set(fallback.map(s => s.cluster)).size === 1 ? fallback[0].cluster : domain.name
      for (const s of fallback) assigned.set(s.id, { domain, topic })
    }
  }
  return assigned
}

function corticalRegion(source: Source) {
  const region = source.region ?? source.cluster
  if (region === brainstemDomain.region || region === cerebellumDomain.region)
    return marketTopic.test(source.cluster) ? '市场与资本' : '心理与选择'
  return region
}

const stemCore: Vec = [0, -0.66, -0.37]
const cerebellarCore: Vec = [0, -0.61, -0.79]
const localOrigin = (locus?: Locus) =>
  locus === 'brainstem' ? stemCore : locus === 'cerebellum' ? cerebellarCore : undefined

function projectionControls(
  from: Vec,
  to: Vec,
  peduncle = false,
): Fiber['controls'] {
  return peduncle
    ? [from, [from[0] * 0.6, -0.55, -0.64], [to[0], -0.49, -0.43], to]
    : [from, [0, -0.42, -0.3], [to[0] * 0.56, 0.07, -0.06], to]
}

export function makeLayout(graph: Graph | null, basis = timelineBasis(graph?.sources ?? [])) {
  const sites: Site[] = [],
    fibers: Fiber[] = [],
    byId = new Map<string, Site>()
  const sources = graph?.sources ?? []
  const routed = posteriorAssignments(sources)
  const groups = new Map<string, Source[]>()
  const corticalSide = (s: Source) =>
    corticalRegion(s) !== (s.region ?? s.cluster) ? 'right' : s.side
  for (const src of sources) {
    if (routed.has(src.id)) continue
    const key = JSON.stringify([corticalSide(src), corticalRegion(src), src.cluster])
    const group = groups.get(key)
    if (group) group.push(src)
    else groups.set(key, [src])
  }
  const reserved = new Set<string>([
    brainstemDomain.region,
    cerebellumDomain.region,
  ])
  for (const s of graph?.sources ?? []) {
    reserved.add(corticalRegion(s))
    reserved.add(s.id)
  }
  for (const i of graph?.insights ?? []) reserved.add(i.id)
  const topicId = (name: string, parent: string) =>
    reserved.has(name) || byId.has(name)
      ? JSON.stringify(['topic', parent, name])
      : name
  const register = (site: Site) => {
    sites.push(site)
    byId.set(site.id, site)
  }
  for (const side of [-1, 1]) {
    const sorted = Array.from(groups.values())
      .filter((g) => corticalSide(g[0]) === (side === 1 ? 'right' : 'left'))
      .sort((a, b) => a[0].cluster.localeCompare(b[0].cluster, 'zh-CN'))
    const regions = new Map<string, Site>()
    const regionNames = [...new Set(sorted.map(g => corticalRegion(g[0])))]
    regionNames.forEach((name, j) => {
      const u = -0.76 + (1.52 * (j + 0.5)) / regionNames.length,
        v = 0.18 + 0.61 * unit(j * 0.618 + 0.32)
      const region: Site = {
        id: byId.has(name) ? JSON.stringify(['region', side, name]) : name,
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
      const region = corticalRegion(group[0])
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
        id: topicId(group[0].cluster, regions.get(region)!.id),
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
            0.23 +
              2.6 * Math.sqrt(group.length / (graph?.sources.length || 1)),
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
        const year = sourceYear(src, basis)
        const depthYear = year ?? sourceYear(src, 'content')
        const depth =
          0.91 +
          0.08 *
            (depthYear
              ? clamp(
                  (depthYear - 2015) / Math.max(1, new Date().getFullYear() - 2015),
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
          side: src.side === 'left' ? -1 : 1,
          cluster,
          phase: pu * 5 + pv * 4,
          personal: src.origin === 'personal',
        }
        register(node)
        fibers.push(
          bundle(
            node,
            cluster,
            tangent,
            stems[Math.floor((theta * branches) / (2 * Math.PI))],
          ),
        )
      })
    })
  }
  for (const domain of [brainstemDomain, cerebellumDomain]) {
    const sources =
      graph?.sources.filter((s) => routed.get(s.id)?.domain === domain) ?? []
    if (!sources.length) continue
    const topics = new Map<string, Source[]>()
    for (const s of sources) {
      const name = routed.get(s.id)!.topic
      const topic = topics.get(name)
      if (topic) topic.push(s)
      else topics.set(name, [s])
    }
    const stem = domain.locus === 'brainstem'
    const common = {
      locus: domain.locus,
      domain: domain.region,
      color: domain.color,
    }
    const hub: Site = {
      ...common,
      id: domain.region,
      kind: 'cluster',
      level: 1,
      label: domain.name,
      side: stem ? 1 : -1,
      p: stem ? stemCore : cerebellarCore,
    }
    register(hub)
    const names = [...topics.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN'))
    names.forEach((name, i) => {
      const t = names.length === 1 ? 0.5 : i / (names.length - 1)
      const u = 0.59 - 1.27 * t
      const v = unit(0.25 + i * 0.618)
      const side = i % 2 ? 1 : -1
      const place = (u: number, v: number, depth: number) =>
        stem
          ? placeOnBrainstem(u, v, depth)
          : placeOnCerebellum(u, v, side, depth)
      const topic: Site = {
        ...common,
        kind: 'cluster',
        level: 2,
        label: name,
        side,
        id: topicId(name, domain.region),
        p: place(u, v, 0.6).p,
        cluster: hub,
      }
      register(topic)
      fibers.push(bundle(hub, topic))
      for (const src of topics
        .get(name)!
        .slice()
        .sort((a, b) => sourceSeed(a.id) - sourceSeed(b.id))) {
        const seed = sourceSeed(src.id)
        const height = clamp(
          u * 0.78 + 0.95 * ((seed & 0xffff) / 65535 - 0.5),
          -1,
          1,
        )
        const azimuth = unit(v + (seed >>> 16) / 65536)
        const { p, tangent } = place(
          height,
          azimuth,
          0.92 + 0.07 * unit(seed * 0.414),
        )
        const node: Site = {
          ...common,
          id: src.id,
          kind: 'node',
          p,
          label: src.title,
          side: src.side === 'left' ? -1 : 1,
          cluster: topic,
          year: sourceYear(src, basis),
          personal: src.origin === 'personal',
          phase: azimuth * 6,
        }
        register(node)
        fibers.push(bundle(node, topic, tangent))
      }
    })
  }
  const stemHub = byId.get(brainstemDomain.region)
  if (stemHub) {
    // Use the largest populated region on each side as its cortical relay.
    const sizes = new Map<Site, number>()
    for (const s of sites) {
      const hub = s.cluster?.cluster
      if (s.kind === 'node' && hub && !hub.locus)
        sizes.set(hub, (sizes.get(hub) ?? 0) + 1)
    }
    const hubs = [...sizes].sort((a, b) => b[1] - a[1]).map(([hub]) => hub)
    for (const side of [-1, 1]) {
      const hub = hubs.find((h) => h.side === side)
      if (hub)
        fibers.push({
          ...bundle(stemHub, hub),
          projection: true,
          controls: projectionControls(stemHub.p, hub.p),
        })
    }
    const cb = byId.get(cerebellumDomain.region)
    if (cb)
      fibers.push({
        ...bundle(cb, stemHub),
        projection: true,
        controls: projectionControls(cb.p, stemHub.p, true),
      })
  }
  for (const [i, insight] of (graph?.insights ?? []).entries()) {
    const a = byId.get(insight.sources[0]),
      b = byId.get(insight.sources[1])
    if (!a || !b) continue
    if (insight.kind === 'bridge' && a.side === b.side) continue
    const bridge =
      insight.kind === 'bridge' ? insightFiber(a, b, insight) : null
    let p = interpolate(a.p, b.p, 0.5)
    if (bridge) {
      p = curvePoint(bridge.controls, 0.5)
    } else if (insight.kind === 'live') {
      p = surface(
        0.84 - 0.1 * unit(i * 0.618),
        0.22 + 0.12 * unit(i * 0.414),
        a.side,
        0.46,
      )
    } else {
      const span = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2])
      p[1] += Math.min(0.1, span * 0.2)
      p[0] += Math.min(0.03, span * 0.06) * a.side
    }
    const beacon: Site = {
      id: insight.id,
      kind: 'insight',
      p,
      label: insight.title,
      domain: a.domain,
      locus:
        insight.kind !== 'live' && a.locus === b.locus ? a.locus : undefined,
      color: a.color,
      side: a.side,
      insight,
    }
    register(beacon)
    if (bridge) {
      fibers.push(bridge)
    } else {
      for (const [end, opposite] of [
        [a, b],
        [b, a],
      ]) {
        // Use a shared tangent at the beacon so its two arms read as a single arc.
        const bend = p.map((v, j) => v + (end.p[j] - opposite.p[j]) / 4) as Vec
        fibers.push(insightFiber(beacon, end, insight, bend))
      }
    }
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
  const nuclei: { locus?: Locus; p: Vec; color: string; radius: number }[] = []
  const tracts: {
    controls: Fiber['controls']
    colors: [string, string]
    callosal: boolean
    locus?: Locus
    projection?: boolean
  }[] = []
  const anchors = domains
    .filter((d) => !d.locus || d.locus === 'cerebrum')
    .map((domain, i) => {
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
      return { domain, anchor, core, locus: domain.locus }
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
  for (const domain of [brainstemDomain, cerebellumDomain]) {
    const { locus, color } = domain
    const stem = locus === 'brainstem'
    const core = stem ? stemCore : cerebellarCore
    anchors.push({ domain, core, anchor: core, locus })
    const count = stem ? 9 : 8
    for (let j = 0; j < count; j++) {
      const u = 0.73 - (1.7 * j) / (count - 1)
      const v = unit(0.5 + j * 0.618)
      const { p, tangent } = stem
        ? placeOnBrainstem(u, v)
        : placeOnCerebellum(u, v, j % 2 ? 1 : -1)
      nuclei.push({ locus, p, color, radius: 1.65 })
      tracts.push({
        locus,
        colors: [color, color],
        controls: linkControls(p, core, tangent, undefined, 'cortical', localOrigin(locus)),
        callosal: false,
      })
    }
  }
  for (const target of [left[0], right[0]]) {
    tracts.push({
      locus: 'brainstem',
      projection: true,
      callosal: false,
      colors: [brainstemDomain.color, target.domain.color],
      controls: projectionControls(stemCore, target.core),
    })
  }
  tracts.push({
    locus: 'cerebellum',
    projection: true,
    callosal: false,
    colors: [cerebellumDomain.color, brainstemDomain.color],
    controls: projectionControls(cerebellarCore, stemCore, true),
  })
  return {
    nuclei,
    tracts,
    anchors,
    projections: tracts.filter((t) => t.projection),
  }
}
export const resting = restingLayout()
