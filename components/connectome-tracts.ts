import type { Fiber, Site } from './cortex-layout'
import {
  distanceSq,
  dot,
  minus,
  normalize,
  cross,
  neighborhood,
} from './connectome-surface'
import type { Vec } from './cortex-geometry'

const advance = (p: Vec, d: Vec, k: number): Vec => [
  p[0] + d[0] * k,
  p[1] + d[1] * k,
  p[2] + d[2] * k,
]
function tract(from: Site, to: Site, kind: Fiber['kind']): Fiber {
  const delta = minus(to.p, from.p),
    len = Math.hypot(...delta),
    direction = normalize(delta)
  const aligned = (s: Site) => (dot(s.tangent, direction) < 0 ? -1 : 1)
  let a: Vec, b: Vec
  if (kind === 'gyral') {
    const lift = normalize(from.normal.map((x, k) => x + to.normal[k]) as Vec)
    a = advance(
      advance(from.p, from.tangent, aligned(from) * len * 0.36),
      lift,
      len * 0.08,
    )
    b = advance(
      advance(to.p, to.tangent, -aligned(to) * len * 0.36),
      lift,
      len * 0.08,
    )
  } else if (kind === 'dendrite') {
    a = advance(
      advance(advance(from.p, direction, len * 0.2), from.normal, len * 0.18),
      from.tangent,
      aligned(from) * len * 0.18,
    )
    b = advance(
      advance(to.p, to.tangent, -aligned(to) * len * 0.34),
      to.normal,
      -len * 0.08,
    )
  } else {
    a = advance(advance(from.p, direction, len * 0.28), from.normal, -len * 0.2)
    b = advance(
      advance(to.p, direction, -len * 0.28),
      to.tangent,
      -aligned(to) * len * 0.23,
    )
    if (from.side !== to.side && !from.locus && !to.locus) {
      a = [a[0] * 0.6, a[1] + len * 0.22, a[2]]
      b = [b[0] * 0.6, b[1] + len * 0.22, b[2]]
    }
  }
  // Parallel tangents on a slender tract still need a small lateral bow.
  if (
    Math.hypot(...cross(minus(a, from.p), direction)) +
      Math.hypot(...cross(minus(b, from.p), direction)) <
    len * 0.025
  ) {
    const lateral = normalize(
      cross(direction, Math.abs(direction[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]),
    )
    a = advance(a, lateral, len * 0.12)
  }
  return { from, to, kind, controls: [from.p, a, b, to.p] }
}
export function insightTract(
  a: Site,
  b: Site,
  insight: NonNullable<Site['insight']>,
): Fiber {
  return { ...tract(a, b, 'insight'), insight }
}

export function neuralTracts(sites: Site[], personalOnly: boolean): Fiber[] {
  const nodes = sites.filter(
    (s) => s.kind === 'node' && (!personalOnly || (s.personal && !s.relay)),
  )
  const members = new Map<Site, Site[]>()
  for (const node of nodes) {
    const topic = node.cluster!
    const group = members.get(topic)
    if (group) group.push(node)
    else members.set(topic, [node])
  }
  const regions = [
    ...new Set([...members.keys()].map((topic) => topic.cluster!)),
  ]
  const links: Fiber[] = [],
    adjacent = new Map<Site, Set<Site>>()
  function neighbors(site: Site) {
    let set = adjacent.get(site)
    if (!set) {
      set = new Set()
      adjacent.set(site, set)
    }
    return set
  }
  function link(a: Site, b: Site, kind: Fiber['kind']) {
    neighbors(a).add(b)
    neighbors(b).add(a)
    const edge = tract(a, b, kind)
    links.push(edge)
    return edge
  }
  function trunk(a: Site, b: Site) {
    if (a !== b && !neighbors(a).has(b)) link(a, b, 'trunk')
  }
  const stem = regions.find((s) => s.locus === 'brainstem'),
    cerebellum = regions.find((s) => s.locus === 'cerebellum')
  const roots: Site[] = []
  for (const side of [-1, 1]) {
    const path = regions
      .filter((r) => !r.locus && r.side === side)
      .sort((a, b) => a.p[2] - b.p[2])
    if (!path.length) continue
    const first = path.shift()!
    roots.push(first)
    let last = first
    while (path.length) {
      path.sort((a, b) => distanceSq(a.p, last.p) - distanceSq(b.p, last.p))
      const next = path.shift()!
      trunk(last, next)
      last = next
    }
    trunk(last, first)
    if (stem || cerebellum) trunk((stem ?? cerebellum)!, first)
  }
  if (stem && cerebellum) trunk(stem, cerebellum)
  if (roots.length === 2) trunk(roots[0], roots[1])
  // Give each tangent two oriented ports. Continuing through opposite ports
  // winds a ribbon along the fold without triangulating the cortical sheet.
  const outer = nodes.filter((s) => s.depth >= 0.87)
  const candidates: {
    a: Site
    b: Site
    portA: number
    portB: number
    score: number
  }[] = []
  const local = neighborhood<Site>(0.16)
  for (const a of outer) {
    for (const b of local.near(a.p)) {
      if (a.side !== b.side || a.locus !== b.locus || neighbors(a).has(b))
        continue
      const d2 = distanceSq(a.p, b.p)
      if (d2 < 0.022 ** 2 || d2 > 0.16 ** 2 || dot(a.normal, b.normal) < 0.2)
        continue
      const delta = normalize(minus(b.p, a.p)),
        ta = dot(delta, a.tangent),
        tb = dot(delta, b.tangent)
      const alignment = Math.abs(ta) + Math.abs(tb)
      if (
        Math.max(Math.abs(ta), Math.abs(tb)) < 0.45 ||
        (a.domain !== b.domain && alignment < 1.55)
      )
        continue
      candidates.push({
        a,
        b,
        portA: ta >= 0 ? 1 : 2,
        portB: tb >= 0 ? 2 : 1,
        score:
          alignment - 3 * Math.sqrt(d2) + (a.domain === b.domain ? 0.5 : 0),
      })
    }
    local.add(a)
  }
  candidates.sort((a, b) => b.score - a.score)
  const ports = new Map<Site, number>()
  const ribbons = new Map<Site, Fiber[]>(),
    removed = new Set<Fiber>()
  for (const { a, b, portA, portB } of candidates) {
    const aUsed = ports.get(a) ?? 0,
      bUsed = ports.get(b) ?? 0
    if (aUsed & portA || bUsed & portB) continue
    if ([...neighbors(a)].some((s) => neighbors(b).has(s))) continue
    const edge = link(a, b, 'gyral')
    for (const site of [a, b]) {
      const group = ribbons.get(site)
      if (group) group.push(edge)
      else ribbons.set(site, [edge])
    }
    ports.set(a, aUsed | portA)
    ports.set(b, bUsed | portB)
  }
  for (const [hub, group] of members) {
    trunk(hub.cluster!, hub)
    group.sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id))
    const parentOf = new Map<Site, Fiber>()
    const parents = [{ site: hub, remaining: 6 }]
    for (const child of group) {
      let best = -1,
        min = Infinity,
        fallback = 0,
        nearest = Infinity
      for (let i = 0; i < parents.length; i++) {
        const d = distanceSq(parents[i].site.p, child.p)
        if (d < nearest) {
          fallback = i
          nearest = d
        }
        if (
          d >= min ||
          neighbors(child).has(parents[i].site) ||
          [...neighbors(child)].some((s) => neighbors(parents[i].site).has(s))
        )
          continue
        min = d
        best = i
      }
      if (best < 0) {
        // In a tiny fan every available parent can already border a ribbon.
        // Keep the tree connected and release just the conflicting ribbon edge.
        best = fallback
        const parent = parents[best].site
        for (const edge of ribbons.get(child) ?? []) {
          const peer = edge.from === child ? edge.to : edge.from
          if (peer !== parent && !neighbors(parent).has(peer)) continue
          removed.add(edge)
          neighbors(child).delete(peer)
          neighbors(peer).delete(child)
        }
      }
      const parent = parents[best]
      parentOf.set(child, link(parent.site, child, 'dendrite'))
      if (--parent.remaining === 0) parents.splice(best, 1)
      parents.push({ site: child, remaining: 3 })
    }
    // An interior synapse with no continuing axon can take over a nearby
    // outward branch from a fork. Preserve the tree, depth ordering, and
    // the existing parent's second connection while minimizing extra length.
    for (const tip of group) {
      if (neighbors(tip).size !== 1) continue
      const upstream = parentOf.get(tip)!.from
      let best: Fiber | undefined,
        cost = Infinity
      for (const edge of parentOf.values()) {
        const child = edge.to
        if (
          child.depth <= tip.depth ||
          neighbors(edge.from).size < 3 ||
          neighbors(tip).has(child)
        )
          continue
        if (neighbors(upstream).has(child) && upstream !== edge.from) continue
        const length = Math.sqrt(distanceSq(tip.p, child.p)),
          oldLength = Math.sqrt(distanceSq(edge.from.p, child.p))
        const extra = length - oldLength
        if (length > Math.max(0.28, 1.7 * oldLength) || extra >= cost) continue
        best = edge
        cost = extra
      }
      if (!best) continue
      neighbors(best.from).delete(best.to)
      neighbors(best.to).delete(best.from)
      neighbors(tip).add(best.to)
      neighbors(best.to).add(tip)
      Object.assign(best, tract(tip, best.to, 'dendrite'))
    }
  }

  return links.filter((e) => !removed.has(e))
}
