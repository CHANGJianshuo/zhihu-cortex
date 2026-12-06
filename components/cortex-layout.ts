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
  anatomicalSamples,
  patches,
  position,
  separateAnswers,
  stemCore,
  cerebellarCore,
  normalize,
  type Chart,
} from './connectome-surface'
import { neuralTracts, insightTract } from './connectome-tracts'

export type TargetKind = 'node' | 'cluster' | 'insight'
export type { Lens } from '../lib/insight-lens'
export interface Site {
  id: string
  kind: TargetKind
  p: Vec
  depth: number
  tangent: Vec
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
  kind: 'trunk' | 'dendrite' | 'gyral' | 'insight'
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

// The offline preview has no article content. Spread illustrative bridges
// across distinct cortical domains so their stars do not all meet at the midline.
function previewInsights(sites: Site[]): Insight[] {
  const groups = new Map<string, Site[]>()
  for (const site of sites) {
    if (site.kind !== 'node' || site.locus || !site.domain) continue
    const group = groups.get(site.domain)
    if (group) group.push(site)
    else groups.set(site.domain, [site])
  }
  const regions = [...groups.values()]
  return Array.from({ length: 18 }, (_, i) => {
    const a = regions[i % regions.length]
    const b = regions[(i + 2 + Math.floor(i / regions.length) * 2) % regions.length]
    return {
      id: 'preview/insight/' + i, title: '', kind: a[0].side !== b[0].side ? 'bridge' : 'conflict',
      sources: [a[sourceSeed('a/' + i) % a.length].id, b[sourceSeed('b/' + i) % b.length].id],
      quotes: ['', ''], bias: '', explanation: '',
    }
  })
}

function buildLayout(
  graph: Graph | null,
  basis: ReturnType<typeof timelineBasis>,
) {
  const sites: Site[] = [],
    byId = new Map<string, Site>()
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
  // A single topic still occupies both cerebellar wings. Source order can
  // change on refresh, so split the stable IDs rather than the input array.
  const rightWing = new Set(
    cbTopics.length === 1
      ? [...routed]
          .filter(([, a]) => a.domain === cerebellumDomain)
          .map(([id]) => id)
          .sort()
          .filter((_, i) => i % 2 === 1)
      : [],
  )
  for (const src of sources) {
    const posterior = routed.get(src.id)
    const region = posterior?.domain.region ?? corticalRegion(src)
    const topic = posterior?.topic ?? src.cluster
    const side = domainOf(region)?.side ?? src.side
    const part =
      posterior?.domain === brainstemDomain
        ? 4
        : posterior
          ? 2 +
            (cbTopics.length === 1
              ? Number(rightWing.has(src.id))
              : cbTopics.indexOf(topic) % 2)
          : side === 'left'
            ? 0
            : 1
    const topics = groups[part].get(region) ?? new Map<string, Source[]>()
    groups[part].set(region, topics)
    const members = topics.get(topic)
    if (members) members.push(src)
    else topics.set(topic, [src])
  }
  const reserved = new Set(domains.map((d) => d.region))
  for (const s of sources) {
    reserved.add(corticalRegion(s))
    reserved.add(s.id)
  }
  for (const i of graph?.insights ?? []) reserved.add(i.id)
  function availableId(preferred: string, fallback: string) {
    let id = preferred
    for (let i = 0; reserved.has(id) || byId.has(id); i++)
      id = i === 0 ? fallback : fallback + '/' + i
    return id
  }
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
  for (const [part, chart] of charts.entries()) {
    const groupsByRegion = groups[part]
    const canonical = domains
      .filter((d) =>
        chart.locus
          ? d.locus === chart.locus
          : !d.locus && (d.side === 'left') === chart.side < 0,
      )
      .map((d) => d.region)
    const names = graph
      ? [...new Set([...canonical, ...groupsByRegion.keys()])].sort()
      : canonical
    const floor = chart.locus === 'brainstem' ? 36 : chart.locus ? 34 : 52
    const specs = names.map((domain) => {
      const grouped = groupsByRegion.get(domain)
      if (grouped) {
        const topics = [...grouped].sort(([a], [b]) => a.localeCompare(b))
        const total = topics.reduce((n, [, posts]) => n + posts.length, 0)
        const extra = Math.max(0, floor - total)
        return topics.map(([name, sources], k) => ({
          name,
          sources,
          count:
            sources.length +
            Math.floor(((k + 1) * extra) / topics.length) -
            Math.floor((k * extra) / topics.length),
        }))
      }
      const topics = chart.locus ? 2 : 3
      const budget = graph
        ? floor
        : chart.locus === 'brainstem'
          ? 60
          : chart.locus
            ? 60
            : Math.round(720 / names.length)
      return Array.from({ length: topics }, (_, k) => ({
        name:
          (graph ? 'scaffold/' : 'preview/') + part + '/' + domain + '/' + k,
        sources: [] as Source[],
        count:
          Math.floor(((k + 1) * budget) / topics) -
          Math.floor((k * budget) / topics),
      }))
    })
    const counts = specs.map((group) =>
      group.reduce((sum, t) => sum + t.count, 0),
    )
    const seeds = names.map(
      (name, i) =>
        domainOf(name) ?? { u: (2 * (i + 0.5)) / names.length - 1, v: 0.5 },
    )
    const samples = anatomicalSamples(
      chart,
      counts.reduce((a, b) => a + b, 0),
      sourceSeed('MRI/' + part),
    )
    const regions = patches(samples, seeds, counts)
    names.forEach((domain, i) => {
      const anchor = seeds[i],
        region = regions[i]
      const previous = byId.get(domain)
      const id =
        previous && !chart.locus && previous.side !== chart.side
          ? JSON.stringify(['region', chart.side, domain])
          : domain
      let hub = byId.get(id)
      if (!hub) {
        hub = {
          ...position(chart, anchor, 0.52),
          id,
          domain,
          label: domainOf(domain)?.name ?? domain,
          kind: 'cluster',
          level: 1,
          p:
            chart.locus === 'brainstem'
              ? stemCore
              : chart.locus === 'cerebellum'
                ? cerebellarCore
                : surface(anchor.u, anchor.v, chart.side, 0.52),
        }
        register(hub)
      }
      const topics = specs[i],
        angle = unit(sourceSeed(domain) / 4294967296)
      const centers = topics.map(
        (_, k) =>
          region[
            Math.floor(unit(angle + (k + 0.5) * 0.61803398875) * region.length)
          ],
      )
      const groups = patches(
        region,
        centers,
        topics.map((t) => t.count),
      )
      topics.forEach(({ name, sources: posts, count }, k) => {
        const group = groups[k],
          seed = sourceSeed(name) / 4294967296
        const center = {
          u: group.reduce((n, s) => n + s.u, 0) / count,
          v: group.reduce((n, s) => n + s.v, 0) / count,
        }
        // Mix the radial strata throughout this one patch so its interior is
        // populated on every side of the hub, independent of the partition axis.
        let order = sourceSeed(domain + '/' + name)
        for (let j = count - 1; j > 0; j--) {
          order = (Math.imul(order, 1664525) + 1013904223) >>> 0
          const pick = Math.floor((order / 4294967296) * (j + 1))
          const previous = group[j]
          group[j] = group[pick]
          group[pick] = previous
        }
        const depth = 0.66 + 0.12 * seed
        const topic: Site = {
          ...position(chart, center, depth),
          id: availableId(name, JSON.stringify(['topic', hub.id, name])),
          label: posts.length ? name : '',
          relay: !posts.length,
          kind: 'cluster',
          level: 2,
          cluster: hub,
          domain,
        }
        register(topic)
        const score = (src: Source) =>
          0.65 * Math.log1p(Math.max(0, src.votes ?? 0)) +
          Number(src.origin === 'personal') * 1.4 +
          (11 * sourceSeed(src.id)) / 4294967296
        const ordered = [...posts].sort(
          (a, b) => score(b) - score(a) || a.id.localeCompare(b.id),
        )
        const coreCount = Math.round(count * (graph ? 0.32 : 0.10))
        for (let j = 0; j < count; j++) {
          // Interleave sparse real answers with padding through both depth strata.
          const index = Math.floor((j * ordered.length) / count)
          const src =
            Math.floor(((j + 1) * ordered.length) / count) > index
              ? ordered[index]
              : undefined
          const slotId = 'synapse/' + part + '/' + i + '/' + k + '/' + j
          const id = src?.id ?? availableId(slotId, slotId + '/relay')
          const noise = sourceSeed('depth/' + id) / 4294967296,
            floor = Math.max(0.72, depth + 0.002)
          const fold =
            (1 + Math.sin(group[j].u * 11 + group[j].v * 19 + chart.side)) / 2
          const radial =
            j < coreCount
              ? floor + (0.8799 - floor) * noise
              : 0.89 + 0.12 * (0.76 * fold + 0.24 * noise)
          register({
            ...position(chart, group[j], radial),
            id,
            label: src?.title ?? '',
            kind: 'node',
            domain,
            cluster: topic,
            personal: graph ? src?.origin === 'personal' : sourceSeed(id) % 4 === 0,
            relay: !!graph && !src,
            votes: src?.votes,
            at: src ? timestamp(src) : undefined,
          })
        }
      })
    })
  }
  separateAnswers(sites.filter((s) => s.kind === 'node'))
  const fibers = neuralTracts(sites, false),
    personalFibers = neuralTracts(sites, true)
  const hasRelays = sites.some((s) => s.relay)
  // Padding can become a parent in the anatomical tree. Reconnect real
  // answers through real parents for the foreground of a padded account.
  const activeFibers =
    graph && hasRelays
      ? neuralTracts(
          sites.filter((s) => !s.relay),
          false,
        )
      : fibers
  for (const insight of graph?.insights ?? previewInsights(sites)) {
    const a = byId.get(insight.sources[0]),
      b = byId.get(insight.sources[1])
    if (
      a?.kind !== 'node' ||
      b?.kind !== 'node' ||
      a.relay ||
      b.relay ||
      a === b
    )
      continue
    const fiber = insightTract(a, b, insight)
    fibers.push(fiber)
    if (activeFibers !== fibers) activeFibers.push(fiber)
    if (a.personal && b.personal) personalFibers.push(fiber)
    register({
      id: insight.id,
      label: insight.title,
      kind: 'insight',
      insight,
      p: curvePoint(fiber.controls, 0.5),
      normal: normalize(a.normal.map((x, k) => x + b.normal[k]) as Vec),
      tangent: a.tangent,
      depth: (a.depth + b.depth) / 2,
      side: a.side,
      domain: a.domain,
      locus: a.locus === b.locus ? a.locus : undefined,
      at:
        a.at !== undefined && b.at !== undefined
          ? Math.max(a.at, b.at)
          : undefined,
    })
  }
  return {
    sites,
    byId,
    fibers,
    activeFibers,
    personalFibers,
    hasRelays,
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
