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
import { pivot, posteriorPoint } from './anatomy/model'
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
function regionOf(source: Source) {
  const key = source.region ?? source.cluster
  return domainOf(key)?.region ?? key
}

// Dense patches sample the same anatomical surfaces directly. Looking up the
// nearest MRI strand separately for thousands of adjacent posts stalls picking.
function densePosition(chart: Chart, uv: { u: number; v: number }, depth: number) {
  const { side, locus } = chart, { u, v } = uv
  let p: Vec
  let center: Vec = [side * pivot, 0, 0]
  if (locus === 'brainstem') {
    p = posteriorPoint(2, (1 - u) / 2, v)
    const opposite = posteriorPoint(2, (1 - u) / 2, v + .5)
    center = [(p[0] + opposite[0]) / 2, p[1], (p[2] + opposite[2]) / 2]
  } else if (locus === 'cerebellum') {
    p = posteriorPoint(side < 0 ? 0 : 1, (u + 1) / 2, .75 - v)
    center = [side * .42, -.56, -.78]
  } else p = surface(u, v, side)
  const normal = normalize([p[0] - center[0], p[1] - center[1], p[2] - center[2]])
  for (let k = 0; k < 3; k++) p[k] = center[k] + (p[k] - center[k]) * depth
  return { side, locus, u, v, depth, p, normal, tangent: normalize([normal[2], 0, -normal[0]]) }
}

function denseTracts(sites: Site[], personalOnly: boolean) {
  const members = new Map<Site, Site[]>()
  for (const s of sites) {
    if (s.kind !== 'node' || !s.cluster || (personalOnly && !s.personal)) continue
    const group = members.get(s.cluster)
    if (group) group.push(s)
    else members.set(s.cluster, [s])
  }
  // One representative per patch retains the inter-region anatomical tracts.
  const fibers = neuralTracts([...members.values()].map(group => group[0]), false)
  for (const [topic, group] of members) {
    for (let i = 1; i < group.length; i++) {
      const to = group[i], from = i < 4 ? topic : group[Math.floor((i - 1) / 3)]
      const middle: Vec = [(to.p[0] + from.p[0]) / 2, (to.p[1] + from.p[1]) / 2, (to.p[2] + from.p[2]) / 2]
      fibers.push({ kind: 'dendrite', from, to, controls: [from.p, from.p, middle, to.p] })
    }
  }
  return fibers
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
  let dense = sources.length > 2500
  const personalByRegion = new Map<string, number>()
  let savedCount = 0
  for (const src of sources) {
    const region = regionOf(src)
    const topic = src.cluster
    const domain = domainOf(region)
    if (src.origin === 'personal') {
      savedCount++
      personalByRegion.set(region, (personalByRegion.get(region) ?? 0) + 1)
    }
    const part = domain?.locus === 'brainstem' ? 4 : domain?.locus === 'cerebellum'
      ? 2 + sourceSeed(topic) % 2 : (domain?.side ?? src.side) === 'left' ? 0 : 1
    const topics = groups[part].get(region) ?? new Map<string, Source[]>()
    groups[part].set(region, topics)
    const members = topics.get(topic)
    if (members) {
      members.push(src)
      if (members.length > 250) dense = true
    } else topics.set(topic, [src])
  }
  const locate = dense ? densePosition : position
  const reserved = new Set(domains.map((d) => d.region))
  for (const s of sources) {
    reserved.add(regionOf(s))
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
          ...locate(chart, anchor, 0.52),
          id,
          domain,
          label: graph?.regionLabels?.[domain] ?? domainOf(domain)?.name ?? domain,
          personal: personalByRegion.has(domain),
          relay: savedCount >= 3 && !personalByRegion.has(domain),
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
          ...locate(chart, center, depth),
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
            ...locate(chart, group[j], radial),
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
  if (!dense) separateAnswers(sites.filter((s) => s.kind === 'node'))
  const tracts = dense ? denseTracts : neuralTracts
  const fibers = tracts(sites, false),
    personalFibers = tracts(sites, true)
  const hasRelays = sites.some((s) => s.relay)
  // Padding can become a parent in the anatomical tree. Reconnect real
  // answers through real parents for the foreground of a padded account.
  const activeFibers =
    graph && hasRelays
      ? tracts(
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
