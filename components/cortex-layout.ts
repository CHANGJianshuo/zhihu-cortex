import {
  brainstemDomain,
  cerebellumDomain,
  domains,
  domainOf,
  type Locus,
} from '../lib/domains'
import { sourceTime, timelineBasis } from '../lib/insight-lens'
import type { Graph, Insight, Source } from '../lib/types'
import { surface, clamp, type Vec } from './cortex-geometry'
import {
  hubPosition,
  distanceSq,
  gabriel,
  normalize,
  projected,
  quotas,
  surfaceSlots,
  territories,
  topicSeeds,
  type Chart,
  type MeshEdge,
} from './connectome-surface'

export type TargetKind = 'node' | 'cluster' | 'insight'
export type { Lens } from '../lib/insight-lens'
export interface Site {
  id: string
  kind: TargetKind
  p: Vec
  normal: Vec
  u?: number
  v?: number
  relay?: boolean
  label: string
  side: number
  locus?: Locus
  domain?: string
  at?: number
  year?: number
  votes?: number
  personal?: boolean
  level?: 1 | 2
  cluster?: Site
  insight?: Insight
}
export interface Fiber {
  projection?: boolean
  local?: boolean
  core?: boolean
  domain?: string
  from: Site
  to: Site
  controls: [Vec, Vec, Vec, Vec]
  insight?: Insight
}
const unit = (n: number) => n - Math.floor(n)
function sourceSeed(id: string) {
  let hash = 2166136261
  for (let k = 0; k < id.length; k++)
    hash = Math.imul(hash ^ id.charCodeAt(k), 16777619)
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b)
  return (hash ^ (hash >>> 16)) >>> 0
}
const interpolate = (a: Vec, b: Vec, t: number): Vec =>
  a.map((v, j) => v + (b[j] - v) * t) as Vec
function bundle(from: Site, to: Site): Fiber {
  const a = interpolate(from.p, to.p, 0.32)
  const b = interpolate(from.p, to.p, 0.68)
  const rise = Math.min(0.1, Math.sqrt(distanceSq(from.p, to.p)) * 0.13)
  for (let k = 0; k < 3; k++) {
    a[k] += rise * from.normal[k]
    b[k] += rise * to.normal[k]
  }
  return { from, to, domain: from.domain, controls: [from.p, a, b, to.p] }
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
    : bundle(from, to).controls
  if (insight.kind === 'bridge' && from.side !== to.side) {
    controls[1] = [from.p[0] * 0.36, 0.84, from.p[2] * 0.6]
    controls[2] = [to.p[0] * 0.36, 0.84, to.p[2] * 0.6]
  }
  return { from, to, insight, controls }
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
const practicalTopic =
  /实操|技艺|手工|手艺|工艺|烘焙|烹饪|练习|维修|制作|编织|雕刻|做饭|饺子|馒头/
const marketTopic = /超市|消费|购物|市场|房[地产价屋租子]|租房|零售|古董/
type Assignment = { domain: PosteriorDomain; topic: string }

// Partition once, before the time and origin filters. Only display membership changes.
function posteriorAssignments(sources: Source[]) {
  const assigned = new Map<string, Assignment>()
  const ordered = [...sources].sort(
    (a, b) => sourceSeed(a.id) - sourceSeed(b.id) || a.id.localeCompare(b.id),
  )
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
      const score = primary.test(name)
        ? 3
        : stem && dailyContext.test(name)
          ? 2
          : !stem && source.region === domain.region
            ? 1
            : 0
      if (!score) continue
      const group = groups.get(topic) ?? { score, members: [] }
      group.members.push(source)
      groups.set(topic, group)
    }
    const ranked = [...groups.entries()].sort(
      ([a, x], [b, y]) =>
        y.score - x.score ||
        y.members.length - x.members.length ||
        a.localeCompare(b, 'zh-CN'),
    )
    let chosen = ranked.slice(0, topicLimit)
    if (
      chosen.length === topicLimit &&
      chosen.reduce((n, [, g]) => n + g.members.length, 0) < floor
    )
      chosen = chosen.slice(0, -1) // Keep a topic slot for the small-graph fallback.
    for (const [, g] of chosen)
      g.members.sort(
        (a, b) => Number(primary.test(b.title)) - Number(primary.test(a.title)),
      )
    let count = 0
    // Round-robin keeps one large topic from consuming the entire anatomical surface.
    for (
      let i = 0;
      count < capacity && chosen.some(([, g]) => i < g.members.length);
      i++
    ) {
      for (const [topic, g] of chosen) {
        if (i >= g.members.length || count >= capacity) continue
        assigned.set(g.members[i].id, { domain, topic })
        count++
      }
    }
    if (count < floor) {
      const remaining = ordered.filter((s) => !assigned.has(s.id))
      remaining.sort(
        (a, b) => Number(primary.test(b.title)) - Number(primary.test(a.title)),
      )
      const fallback = remaining.slice(0, floor - count)
      const topic =
        new Set(fallback.map((s) => s.cluster)).size === 1
          ? fallback[0].cluster
          : domain.name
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

function projectionControls(
  from: Vec,
  to: Vec,
  peduncle = false,
): Fiber['controls'] {
  return peduncle
    ? [from, [from[0] * 0.6, -0.55, -0.64], [to[0], -0.49, -0.43], to]
    : [from, [0, -0.42, -0.3], [to[0] * 0.56, 0.07, -0.06], to]
}

function buildLayout(
  graph: Graph | null,
  basis: ReturnType<typeof timelineBasis>,
) {
  const sites: Site[] = [],
    fibers: Fiber[] = [],
    byId = new Map<string, Site>()
  const meshEdges: MeshEdge[] = [],
    personalMeshEdges: MeshEdge[] = []
  const vertices: Site[] = []
  const charts: Chart[] = [
    { side: -1 },
    { side: 1 },
    { side: -1, locus: 'cerebellum' },
    { side: 1, locus: 'cerebellum' },
    { side: 1, locus: 'brainstem' },
  ]
  const groups = charts.map(() => new Map<string, Map<string, Source[]>>())
  const sources = graph?.sources ?? []
  const routed = posteriorAssignments(sources)
  const cbTopics = [
    ...new Set(
      [...routed.values()]
        .filter((a) => a.domain === cerebellumDomain)
        .map((a) => a.topic),
    ),
  ].sort()
  for (const src of sources) {
    const posterior = routed.get(src.id)
    const region = posterior?.domain.region ?? corticalRegion(src)
    const topic = posterior?.topic ?? src.cluster
    const side = domainOf(region)?.side ?? src.side
    const part =
      posterior?.domain === brainstemDomain
        ? 4
        : posterior
          ? 2 + (cbTopics.indexOf(topic) % 2)
          : side === 'left'
            ? 0
            : 1
    const topics = groups[part].get(region) ?? new Map<string, Source[]>()
    groups[part].set(region, topics)
    const members = topics.get(topic)
    if (members) members.push(src)
    else topics.set(topic, [src])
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
  let maxYear = 0
  function timestamp(src: Source) {
    const seconds = sourceTime(src, basis)
    if (seconds === undefined) return undefined
    const ms = seconds * 1000
    const year = new Date(ms).getUTCFullYear()
    const start = Date.UTC(year, 0, 1)
    return (
      year + clamp((ms - start) / (Date.UTC(year + 1, 0, 1) - start), 0, 0.998)
    )
  }
  const register = (site: Site) => {
    if (site.kind === 'node' && site.at !== undefined) {
      site.year = Math.floor(site.at)
      maxYear = Math.max(maxYear, site.year)
      if (site.cluster)
        site.cluster.at = Math.min(site.cluster.at ?? Infinity, site.at)
    }
    sites.push(site)
    byId.set(site.id, site)
  }
  const surfaces: Site[][] = []
  const priority = (s: Source) =>
    Number(s.origin === 'personal') * 2 + Math.log1p(Math.max(0, s.votes ?? 0))
  for (const [part, chart] of charts.entries()) {
    const { side, locus } = chart
    const topicsByRegion = groups[part]
    const names = [...topicsByRegion.keys()].sort()
    if (!names.length)
      names.push(
        ...domains
          .filter((d) =>
            locus
              ? d.locus === locus
              : !d.locus && (d.side === 'left') === side < 0,
          )
          .map((d) => d.region),
      )
    const counts = names.map((name) =>
      [...(topicsByRegion.get(name)?.values() ?? [])].reduce(
        (n, g) => n + g.length,
        0,
      ),
    )
    const real = counts.reduce((a, b) => a + b, 0)
    // Sparse posterior patches still need enough line endpoints to trace a lobule.
    const minimum = locus === 'cerebellum' && real < 48 ? 80 : locus ? 48 : 260
    const size = graph ? Math.max(real, minimum) : [151, 151, 44, 44, 18][part]
    const slots = surfaceSlots(chart, size)
    const seeds = names.map(
      (name, i) =>
        domainOf(name) ?? { u: (2 * (i + 0.5)) / names.length - 1, v: 0.5 },
    )
    const patches = territories(
      slots,
      seeds,
      quotas(
        counts.map((n) => n || 1),
        size,
      ),
      !!locus,
    )
    const local: Site[] = []
    let relayIndex = 0
    const addRelay = (
      slot: (typeof slots)[number],
      domain: string,
      cluster?: Site,
    ) => {
      local.push({
        ...chart,
        ...slot,
        domain,
        cluster,
        kind: 'cluster',
        relay: true,
        id: 'relay/' + part + '/' + relayIndex++,
        label: '',
      })
    }
    names.forEach((domain, i) => {
      const patch = patches[i]
      // Both cerebellar lobules share one logical major region in the atlas.
      const existing = byId.get(domain)
      const id =
        existing && !locus && existing.side !== side
          ? JSON.stringify(['region', side, domain])
          : domain
      let hub = byId.get(id)
      if (!hub && (counts[i] || !graph)) {
        hub = {
          ...chart,
          ...(counts[i]
            ? hubPosition(chart, patch, 1.005)
            : projected(chart, seeds[i], 1.005)),
          id,
          domain,
          kind: 'cluster',
          level: 1,
          label: domainOf(domain)?.name ?? domain,
        }
        register(hub)
        local.push(hub)
      }
      const topics = [...(topicsByRegion.get(domain) ?? [])].sort(([a], [b]) =>
        a.localeCompare(b, 'zh-CN'),
      )
      if (!topics.length || !hub) {
        for (const slot of patch) addRelay(slot, domain, hub)
        return
      }
      const sets = territories(
        patch,
        topicSeeds(patch, topics.length),
        quotas(
          topics.map(([, g]) => g.length),
          patch.length,
        ),
        !!locus,
        true,
      )
      topics.forEach(([label, members], k) => {
        const positions = sets[k]
        const topic: Site = {
          ...chart,
          ...hubPosition(chart, positions, 0.995),
          domain,
          cluster: hub,
          kind: 'cluster',
          level: 2,
          label,
          id: topicId(label, hub.id),
        }
        register(topic)
        local.push(topic)
        fibers.push(bundle(hub, topic))
        positions.sort(
          (a, b) => distanceSq(a.p, topic.p) - distanceSq(b.p, topic.p),
        )
        members.sort(
          (a, b) => priority(b) - priority(a) || a.id.localeCompare(b.id),
        )
        // Interleave the structural relays among real answers on sparse patches.
        // The highest-ranked member still takes the slot closest to the hub.
        let member = 0
        positions.forEach((slot, j) => {
          if (j !== Math.floor((member * positions.length) / members.length))
            return addRelay(slot, domain, topic)
          const src = members[member++]
          const node: Site = {
            ...chart,
            ...slot,
            domain,
            cluster: topic,
            kind: 'node',
            id: src.id,
            label: src.title,
            votes: src.votes,
            personal: src.origin === 'personal',
            at: timestamp(src),
          }
          register(node)
          local.push(node)
          fibers.push({ ...bundle(node, topic), core: member <= 5 })
        })
      })
    })
    const chord = locus ? 0.22 : 0.26
    meshEdges.push(...gabriel(local, chord))
    // Re-triangulate around the surviving bookmarks and their visible hubs.
    const personal = new Set<Site>()
    for (const node of local.filter((s) => s.personal)) {
      personal.add(node)
      if (node.cluster) personal.add(node.cluster)
      if (node.cluster?.cluster) personal.add(node.cluster.cluster)
    }
    personalMeshEdges.push(
      ...gabriel(
        local.filter((s) => personal.has(s)),
        chord,
      ),
    )
    surfaces.push(local)
    vertices.push(...local)
  }
  // The vermis is the only transverse surface adjacency. Keep its short
  // crossings apart along the midline, independently of topic membership.
  function vermis(left: Site[], right: Site[], edges: MeshEdge[]) {
    const pairs = left
      .filter((a) => Math.abs(a.p[0]) < 0.14)
      .flatMap((from) =>
        right
          .filter((b) => Math.abs(b.p[0]) < 0.14)
          .map((to) => ({ from, to, d: distanceSq(from.p, to.p) })),
      )
    pairs.sort((a, b) => a.d - b.d)
    const used: Site[] = []
    for (const { from, to, d } of pairs) {
      if (used.length === 8 || d > 0.22 ** 2) break
      if (
        used.some(
          (s) =>
            distanceSq(s.p, from.p) < 0.045 ** 2 ||
            distanceSq(s.p, to.p) < 0.045 ** 2,
        )
      )
        continue
      edges.push({ from, to, kind: 'vermis' })
      used.push(from, to)
    }
  }
  vermis(surfaces[2], surfaces[3], meshEdges)
  const personalVertex = (s: Site) => !s.relay && (!!s.personal || !!s.level)
  vermis(
    surfaces[2].filter(personalVertex),
    surfaces[3].filter(personalVertex),
    personalMeshEdges,
  )
  const stem = byId.get(brainstemDomain.region) ?? surfaces[4][0]
  for (const [i, local] of surfaces.slice(0, 4).entries()) {
    const nearest = (a: Site, b: Site) =>
      distanceSq(a.p, stem.p) - distanceSq(b.p, stem.p)
    const end =
      local.filter((s) => s.level === 1).sort(nearest)[0] ??
      [...local].sort(nearest)[0]
    fibers.push({
      ...bundle(stem, end),
      projection: true,
      controls: projectionControls(stem.p, end.p, i >= 2),
    })
  }
  // Sparse lobules can have a gap wider than a Gabriel chord. Complete the
  // local skeleton with short, surface-following tracts, keeping the mesh strict.
  const adjacent = new Map(vertices.map((site) => [site, new Set<Site>()]))
  function connect(from: Site, to: Site) {
    adjacent.get(from)!.add(to)
    adjacent.get(to)!.add(from)
  }
  for (const edge of [...meshEdges, ...fibers]) connect(edge.from, edge.to)
  for (const local of surfaces) {
    for (const site of local) {
      const neighbors = adjacent.get(site)!
      const degree = [...neighbors].filter((s) => site.relay || !s.relay).length
      if (degree >= 2) continue
      const aligned = (s: Site) =>
        s.normal.reduce((sum, n, k) => sum + n * site.normal[k], 0) > 0.25
      const candidates = local.filter(
        (s) => s !== site && !neighbors.has(s) && (site.relay || !s.relay),
      )
      candidates.sort(
        (a, b) =>
          Number(aligned(b)) - Number(aligned(a)) ||
          distanceSq(site.p, a.p) - distanceSq(site.p, b.p),
      )
      for (const other of candidates.slice(0, 2 - degree)) {
        const tract = bundle(site, other)
        if (!aligned(other)) {
          // A sparsely populated turn of the stem may have no real neighbor on
          // the same face. Route around its periodic surface through the midpoint.
          let dv = other.v! - site.v!
          if (site.locus) dv -= Math.round(dv)
          const middleV = site.v! + dv / 2
          const mid = projected(
            site,
            {
              u: (site.u! + other.u!) / 2,
              v: site.locus ? unit(middleV) : middleV,
            },
            0.99,
          ).p
          const control = mid.map(
            (v, k) => 2 * v - (site.p[k] + other.p[k]) / 2,
          ) as Vec
          tract.controls = [
            site.p,
            interpolate(site.p, control, 2 / 3),
            interpolate(other.p, control, 2 / 3),
            other.p,
          ]
        }
        fibers.push({ ...tract, local: true })
        connect(site, other)
      }
    }
  }
  for (const [i, insight] of (graph?.insights ?? []).entries()) {
    const a = byId.get(insight.sources[0]),
      b = byId.get(insight.sources[1])
    if (!a || !b) continue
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
      normal: normalize(interpolate(a.normal, b.normal, 0.5)),
      at:
        a.at !== undefined && b.at !== undefined
          ? Math.max(a.at, b.at)
          : undefined,
      p,
      label: insight.title,
      domain: a.domain,
      locus:
        insight.kind !== 'live' && a.locus === b.locus ? a.locus : undefined,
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
  return {
    sites,
    vertices,
    meshEdges,
    personalMeshEdges,
    fibers,
    byId,
    maxYear,
    preview: !graph,
  }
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

let preview: ReturnType<typeof buildLayout> | undefined
export function restingLayout() {
  return (preview ??= buildLayout(null, 'content'))
}
export function makeLayout(
  graph: Graph | null,
  basis = timelineBasis(graph?.sources ?? []),
) {
  return graph ? buildLayout(graph, basis) : restingLayout()
}
