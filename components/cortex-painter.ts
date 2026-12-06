import type { BrainHighlight } from '../lib/types'
import type { BrainView } from './Brain'
import { domains } from '../lib/domains'
import {
  clamp,
  transform,
  type Camera,
  type Projection,
} from './cortex-geometry'
import {
  makeLayout,
  resting,
  type Fiber,
  type Lens,
  type Site,
} from './cortex-layout'

type Layout = ReturnType<typeof makeLayout>
type View = ReturnType<typeof transform>
interface VisibleState {
  citations?: { rank: number; id: string }[]
  activeHighlight?: BrainHighlight | null
  view?: BrainView
  personalOnly?: boolean
  domainFilter?: string | null
  lens: Lens
  year?: number | null
  selectedId?: string | null
  winningId?: string | null
  focusId?: string | null
  hover?: Site | null
  shiftId?: string | null
  time: number
  motion: boolean
  boost?: number
}
const BLUE = domains[0].color,
  CORAL = '#FF92AC'
const linkStyles = {
  source: { width: 1.04, alpha: 0.56 },
  branch: { width: 1.42, alpha: 0.71 },
  expanded: { width: 1.05, alpha: 0.47 },
  focused: { width: 1.78, alpha: 0.88 },
}
const TAU = 2 * Math.PI
interface ProjectedStem {
  controls: Fiber['controls']
  a: Projection
  b: Projection
  c: Projection
  end: Projection
  color: string
  visible: boolean
  focused: boolean
}
const point = (): Projection => ({ x: 0, y: 0, z: 0, scale: 1 })
const fontStack =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'

function circle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) {
  ctx.moveTo(x + r, y)
  ctx.arc(x, y, r, 0, TAU)
}

// Paint a diffuse skirt and then the crisp core along exactly the same graph edge.
function strokeLight(ctx: CanvasRenderingContext2D) {
  const alpha = ctx.globalAlpha,
    width = ctx.lineWidth
  ctx.globalAlpha = alpha * 0.12
  ctx.lineWidth = width + 3
  ctx.stroke()
  ctx.globalAlpha = alpha
  ctx.lineWidth = width
  ctx.stroke()
}

function starSprite(color: string) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const ctx = sprite.getContext('2d')!
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  glow.addColorStop(0, '#f7fcff')
  glow.addColorStop(0.09, color)
  glow.addColorStop(0.24, color + '9c')
  glow.addColorStop(0.52, color + '2a')
  glow.addColorStop(1, color + '00')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 64, 64)
  ctx.translate(32, 32)
  ctx.rotate(0.18)
  ctx.fillStyle = '#e5f3ffdb'
  ctx.beginPath()
  ctx.moveTo(0, -17)
  ctx.quadraticCurveTo(1, -1, 12, 0)
  ctx.quadraticCurveTo(1, 1, 0, 17)
  ctx.quadraticCurveTo(-1, 1, -12, 0)
  ctx.quadraticCurveTo(-1, -1, 0, -17)
  ctx.fill()
  return sprite
}

function gradient(
  ctx: CanvasRenderingContext2D,
  a: Projection,
  b: Projection,
  from: string,
  to: string,
) {
  if (from === to) return from
  const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
  g.addColorStop(0, from)
  g.addColorStop(1, to)
  return g
}

function prepareScene(layout: Layout, state: VisibleState) {
  const allowed = new Set<Site>()
  const memberCounts = new Map<Site, number>()
  for (const s of layout.sites) {
    if (
      s.kind !== 'node' ||
      (state.personalOnly && !s.personal) ||
      (state.year != null && (!s.year || s.year > state.year))
    )
      continue
    allowed.add(s)
    if (s.cluster) {
      allowed.add(s.cluster)
      memberCounts.set(s.cluster, (memberCounts.get(s.cluster) ?? 0) + 1)
    }
    if (s.cluster?.cluster) allowed.add(s.cluster.cluster)
  }
  const lensIds = new Set<string>()
  const active = layout.byId.get(state.selectedId ?? '')?.insight
  for (const s of layout.sites) {
    const ins = s.insight
    if (!ins || !ins.sources.every((id) => allowed.has(layout.byId.get(id)!)))
      continue
    allowed.add(s)
    if (
      ins.kind !== state.lens &&
      !(state.lens === 'conflict' && ins.kind === 'live')
    )
      continue
    lensIds.add(s.id)
    for (const id of ins.sources) {
      lensIds.add(id)
      const cluster = layout.byId.get(id)?.cluster
      if (cluster) lensIds.add(cluster.id)
      if (state.view === 'top' && cluster?.cluster)
        lensIds.add(cluster.cluster.id)
    }
  }
  const ranks = new Map(state.citations?.map((c) => [c.id, c.rank]))
  const highlight = state.activeHighlight
  const sites = Array.from(allowed, (site) => {
    const inDomain =
      !state.domainFilter ||
      site.domain === state.domainFilter ||
      !!site.insight?.sources.some(
        (id) => layout.byId.get(id)?.domain === state.domainFilter,
      )
    const domainOpacity = !state.domainFilter ? 1 : inDomain ? 1.45 : 0.14
    const lensMatch = state.lens === 'all' || lensIds.has(site.id)
    const visible = inDomain && lensMatch
    const selected = site.id === state.selectedId || site.id === state.shiftId
    const rank = ranks.get(site.id)
    const lit =
      !highlight ||
      !!rank ||
      highlight.nodeIds.includes(site.id) ||
      highlight.domains.includes(site.domain ?? '') ||
      highlight.clusters.includes(site.id) ||
      highlight.clusters.includes(site.cluster?.id ?? site.id)
    const accent =
      !!rank || selected || site.id === state.focusId || site === state.hover
    const cited = active?.sources.includes(site.id) ?? false
    const winning = site.id === state.winningId
    const color =
      site.insight?.adopted || site.insight?.kind === 'bridge'
        ? BLUE
        : site.insight
          ? CORAL
          : (site.color ?? '#AAC8E3')
    const chars = Array.from(site.label)
    const limit =
      selected || site === state.hover ? 28 : site.kind === 'node' ? 16 : 18
    const title =
      chars.length > limit
        ? chars.slice(0, limit - 1).join('') + '…'
        : site.label
    return {
      site,
      title,
      rank,
      lit,
      badge: point(),
      memberCount: memberCounts.get(site) ?? 0,
      opacity:
        (lit ? 1 : 0.16) *
        domainOpacity *
        (lensMatch || accent || cited ? 1 : 0.14),
      p: point(),
      visible,
      selected,
      accent,
      cited,
      winning,
      inDomain,
      color,
      radius: 0,
      pickRadius:
        site.kind === 'insight' ? 12 : site.kind === 'node' && !accent ? 8 : 10,
    }
  })
  const bySite = new Map(sites.map((s) => [s.site, s]))
  const eligibleCount = Array.from(memberCounts.values()).reduce(
    (sum, n) => sum + n,
    0,
  )
  const sampled = new Map<Site, number>()
  const stems = new Map<Fiber['controls'], ProjectedStem>()
  const fibers = layout.fibers.flatMap((fiber) => {
    const from = bySite.get(fiber.from),
      to = bySite.get(fiber.to)
    if (!from || !to) return []
    const chosen = !!fiber.insight && fiber.insight.id === state.selectedId
    const winner =
      chosen &&
      (!state.winningId || fiber.insight?.kind === 'bridge' || to.winning)
    const focused = from.accent || from.cited || from.winning
    const expanded =
      to.accent ||
      (!!state.domainFilter && from.inDomain && to.inDomain) ||
      (!!highlight && from.lit && to.lit)
    const leaf = fiber.from.kind === 'node'
    const color = fiber.insight
      ? winner || fiber.insight.adopted || fiber.insight.kind === 'bridge'
        ? BLUE
        : CORAL
      : (fiber.color ?? '#8DAAC6')
    const visible =
      (from.lit || to.lit) &&
      (from.inDomain || to.inDomain) &&
      (state.lens === 'all' ||
        (fiber.insight ? lensIds.has(fiber.insight.id) : from.visible))
    if (!fiber.insight && leaf && !expanded && !focused) {
      if (!visible || !from.visible) return []
      const count = sampled.get(to.site) ?? 0
      const members = to.memberCount
      const budget =
        eligibleCount <= 200
          ? members
          : Math.max(4, Math.ceil(0.95 * Math.sqrt(members)))
      if (count >= budget) return []
      sampled.set(to.site, count + 1)
    }
    const style: keyof typeof linkStyles = focused
      ? 'focused'
      : !leaf
        ? 'branch'
        : expanded
          ? 'expanded'
          : 'source'
    let stem: ProjectedStem | undefined
    if (fiber.stem) {
      stem = stems.get(fiber.stem)
      if (!stem) {
        stem = {
          controls: fiber.stem,
          a: point(),
          b: point(),
          c: point(),
          end: to.p,
          color,
          visible,
          focused,
        }
        stems.set(fiber.stem, stem)
      } else {
        stem.visible ||= visible
        stem.focused ||= focused
      }
    }
    return [
      {
        fiber,
        from,
        to,
        visible,
        chosen,
        style,
        stem,
        winner,
        color,
        c1: point(),
        c2: point(),
        arc: fiber.arc?.map(point),
      },
    ]
  })
  const bundles = new Map<string, typeof fibers>()
  for (const f of fibers) {
    if (f.fiber.insight) continue
    const key = f.color + f.visible + f.style
    const group = bundles.get(key)
    if (group) group.push(f)
    else bundles.set(key, [f])
  }
  const dots = new Map<string, typeof sites>()
  const hubs: typeof sites = []
  for (const m of sites) {
    if (m.site.kind !== 'node' || m.accent || m.cited || m.winning) {
      hubs.push(m)
      continue
    }
    const key = m.color + m.opacity + !!m.site.personal
    const group = dots.get(key)
    if (group) group.push(m)
    else dots.set(key, [m])
  }
  return {
    sites,
    citations: sites.filter((m) => m.rank).sort((a, b) => a.rank! - b.rank!),
    fibers,
    stems,
    bundles,
    dots,
    hubs,
    insightFibers: fibers.filter((f) => f.fiber.insight),
    pulseFibers: fibers.filter((f) => f.visible),
    bridges: fibers.filter(
      (f) => f.visible && f.fiber.insight?.kind === 'bridge',
    ),
    chosenFibers: fibers.filter((f) => f.winner),
  }
}
type Scene = ReturnType<typeof prepareScene>
type Mark = Scene['sites'][number]
type Box = { x: number; y: number; right: number; bottom: number }

export class CortexPainter {
  private stars = new Map<string, HTMLCanvasElement>()
  private scene?: Scene
  private layout?: Layout
  private sceneKey = ''
  private staticKey = ''
  private amplitude = 0.008
  private time = 0
  private lastAnchorById = new Map<string, number>()
  private placedLabels: Box[] = []
  private textWidths = new Map<string, number>()
  constructor(private ctx: CanvasRenderingContext2D) {}

  private star(x: number, y: number, size: number, color: string) {
    let sprite = this.stars.get(color)
    if (!sprite) {
      sprite = starSprite(color)
      this.stars.set(color, sprite)
    }
    this.ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size)
  }

  pick(x: number, y: number, clusterOnly = false) {
    if (!clusterOnly) {
      for (const m of this.scene?.citations ?? [])
        if (Math.hypot(x - m.badge.x, y - m.badge.y) <= 11) return m.site
    }
    let closest: Site | undefined,
      best = Infinity
    for (const m of this.scene?.sites ?? []) {
      if (
        !m.inDomain ||
        (!m.visible && !m.accent && !m.cited) ||
        (clusterOnly && m.site.kind !== 'cluster')
      )
        continue
      const dx = x - m.p.x,
        dy = y - m.p.y
      if (Math.abs(dx) > m.pickRadius || Math.abs(dy) > m.pickRadius) continue
      const d = Math.hypot(dx, dy) / m.pickRadius
      const rank = d + (m.site.kind === 'node' ? 0.18 : 0)
      if (d <= 1 && rank < best) {
        best = rank
        closest = m.site
      }
    }
    return closest
  }

  draw(
    w: number,
    h: number,
    dpr: number,
    camera: Camera,
    layout: Layout,
    state: VisibleState,
  ) {
    const ctx = this.ctx
    const key = [
      state.citations?.map((c) => c.rank + ':' + c.id).join(','),
      state.activeHighlight?.domains.join(','),
      state.activeHighlight?.clusters.join(','),
      state.activeHighlight?.nodeIds.join(','),
      state.activeHighlight?.focusedId,
      state.view,
      state.personalOnly,
      state.domainFilter,
      state.lens,
      state.year,
      state.selectedId,
      state.focusId,
      state.winningId,
      state.shiftId,
      state.hover?.id,
    ].join('|')
    if (this.layout !== layout) {
      this.lastAnchorById.clear()
      this.textWidths.clear()
    }
    const changed = this.layout !== layout || this.sceneKey !== key
    if (changed || !this.scene) this.scene = prepareScene(layout, state)
    this.layout = layout
    this.sceneKey = key
    const staticKey = state.motion
      ? ''
      : [w, h, dpr, camera.yaw, camera.pitch, camera.zoom].join('|')
    if (staticKey && this.staticKey === staticKey && !changed) return
    this.staticKey = staticKey

    const T = transform(camera, w, h)
    const targetAmplitude =
      0.008 * (state.hover ? 0.15 : 1) * clamp(1 - (camera.zoom - 2.2), 0.18, 1)
    this.amplitude +=
      (targetAmplitude - this.amplitude) *
      (1 - Math.exp(-Math.min(state.time - this.time, 60) / 180))
    this.time = state.time
    const breathing = state.motion ? this.amplitude : 0
    const phase = state.time * 0.0014
    const ringReveal = clamp((camera.zoom - 1.65) / 0.26, 0, 1)
    for (const m of this.scene.sites) {
      const s = m.site
      T.project(
        s.p,
        s.phase === undefined ? 1 : 1 + breathing * Math.sin(phase + s.phase),
        m.p,
      )
      if (s.kind === 'node') {
        m.radius = s.personal
          ? clamp(2.65 * m.p.scale, 2.35, 2.95)
          : m.accent || m.cited || m.winning
            ? 2
            : 1.1 + 0.9 * ringReveal
      } else if (state.view === 'top')
        m.radius = s.kind === 'insight' ? 4.8 : s.level === 1 ? 5.2 : 3.8
      else m.radius = s.kind === 'insight' ? 4.5 : s.level === 1 ? 4.4 : 3.4
      if (w < 540 && !m.accent && !m.cited)
        m.radius *= s.kind === 'node' ? 0.76 : 0.87
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, w, h)
    if (!layout.sites.length) this.drawResting(T)
    this.drawFibers(T, this.scene)
    this.drawSites(this.scene, w, h, state, ringReveal)
    if (state.motion) this.dynamics(T, this.scene, state)
    this.placedLabels.length = 0
    this.drawCitations(T, this.scene, state)
    if (!layout.sites.length) {
      for (const { domain, anchor } of resting.anchors) {
        const p = T.project(anchor)
        if (state.view === 'top' || p.z > 0.05) {
          ctx.globalAlpha = 0.96
          this.star(p.x, p.y, 31 * p.scale, domain.color)
          this.label(
            domain.region,
            domain.name,
            p,
            2,
            13,
            1,
            w,
            h,
            camera.zoom < 1.3,
            state.view === 'top',
            true,
          )
        }
      }
    } else this.graphLabels(this.scene, state, camera.zoom, w, h)
    ctx.globalAlpha = 1
  }

  private drawResting(T: View) {
    const ctx = this.ctx
    for (const tract of resting.tracts) {
      const [a, b, c, d] = tract.controls.map((p) => T.project(p))
      ctx.strokeStyle = gradient(ctx, a, d, ...tract.colors)
      ctx.globalAlpha =
        (tract.callosal ? 0.5 : 0.66) * ((a.z + d.z) / 2 < -0.12 ? 0.44 : 1)
      ctx.lineWidth = tract.callosal ? 1.48 : 1.18
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y)
      strokeLight(ctx)
    }
    for (const nucleus of resting.nuclei) {
      const p = T.project(nucleus.p)
      ctx.globalAlpha = p.z < -0.12 ? 0.43 : 0.85
      this.star(p.x, p.y, nucleus.radius * 9 * p.scale, nucleus.color)
    }
  }

  private drawFibers(T: View, scene: Scene) {
    const ctx = this.ctx
    ctx.lineCap = 'round'
    for (const stem of scene.stems.values()) {
      const a = T.project(stem.controls[0], 1, stem.a)
      const b = T.project(stem.controls[1], 1, stem.b)
      const c = T.project(stem.controls[2], 1, stem.c)
      ctx.strokeStyle = stem.color
      ctx.globalAlpha =
        (stem.focused ? 0.88 : a.z >= -0.1 ? 0.58 : 0.29) *
        (stem.visible ? 1 : 0.1)
      ctx.lineWidth = stem.focused ? 1.8 : 1.25
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.bezierCurveTo(b.x, b.y, c.x, c.y, stem.end.x, stem.end.y)
      strokeLight(ctx)
    }
    for (const group of scene.bundles.values()) {
      const { style, visible, color } = group[0]
      const ink = linkStyles[style]
      ctx.strokeStyle = color
      for (const front of [false, true]) {
        ctx.globalAlpha =
          ink.alpha *
          (visible ? 1 : 0.1) *
          (front || style === 'focused' ? 1 : 0.47)
        ctx.lineWidth = ink.width * (front ? 1 : 0.86)
        ctx.beginPath()
        for (const f of group) {
          if ((f.from.p.z + f.to.p.z) / 2 >= -0.1 !== front) continue
          const b = T.project(f.fiber.controls[1], 1, f.c1),
            c = T.project(f.fiber.controls[2], 1, f.c2)
          ctx.moveTo(f.from.p.x, f.from.p.y)
          const end = f.stem?.a ?? f.to.p
          ctx.bezierCurveTo(b.x, b.y, c.x, c.y, end.x, end.y)
        }
        strokeLight(ctx)
      }
    }
    for (const f of scene.insightFibers) {
      const { fiber, from, to } = f
      const a = from.p,
        d = to.p
      const arc = f.arc
      if (!fiber.arc || !arc) continue
      ctx.strokeStyle =
        fiber.insight?.kind === 'bridge'
          ? gradient(ctx, a, d, from.color, to.color)
          : f.color
      ctx.lineWidth = f.winner ? 2.6 : 1.22
      ctx.globalAlpha =
        (f.winner ? 0.96 : f.chosen ? 0.44 : 0.34) * (f.visible ? 1 : 0.12)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      arc[0] = a
      arc[arc.length - 1] = d
      for (let i = 1; i < arc.length - 1; i++) {
        const p = T.project(fiber.arc[i], 1, arc[i])
        ctx.lineTo(p.x, p.y)
      }
      ctx.lineTo(d.x, d.y)
      strokeLight(ctx)
    }
  }

  private drawSites(
    scene: Scene,
    w: number,
    h: number,
    state: VisibleState,
    reveal: number,
  ) {
    const ctx = this.ctx
    for (const front of [false, true]) {
      for (const group of scene.dots.values()) {
        const { opacity, color, site } = group[0]
        ctx.beginPath()
        for (const { p, radius } of group) {
          if (
            p.z >= -0.12 !== front ||
            p.x < -4 ||
            p.x > w + 4 ||
            p.y < -4 ||
            p.y > h + 4
          )
            continue
          circle(ctx, p.x, p.y, radius)
        }
        if (site.personal) {
          ctx.globalAlpha = Math.min(
            1,
            (front || state.view === 'top' ? 0.88 : 0.25) * opacity,
          )
          ctx.strokeStyle = color
          ctx.lineWidth = 1.05
          ctx.fillStyle = '#EEF7FF'
          ctx.fill()
          ctx.stroke()
        } else {
          if (reveal < 1) {
            ctx.fillStyle = color
            ctx.globalAlpha = (front ? 0.6 : 0.19) * opacity * (1 - reveal)
            ctx.fill()
          }
          if (reveal > 0) {
            ctx.globalAlpha = Math.min(
              1,
              (front ? 0.79 : 0.35) * opacity * reveal,
            )
            ctx.fillStyle = '#0B111E'
            ctx.fill()
            ctx.lineWidth = 0.85
            ctx.strokeStyle = color
            ctx.stroke()
          }
        }
      }
    }
    const hubs = scene.hubs
    hubs.sort((a, b) => Number(a.accent) - Number(b.accent) || a.p.z - b.p.z)
    for (const m of hubs) {
      const { site, p, radius, color } = m
      const opacity = Math.min(
        1,
        (m.accent ||
        m.cited ||
        p.z >= -0.12 ||
        (state.view === 'top' && (site.kind !== 'node' || site.personal))
          ? 0.95
          : 0.45) * m.opacity,
      )
      if (site.kind === 'cluster' || (site.kind === 'insight' && m.selected)) {
        const wave =
          site.insight && state.motion
            ? 0.7 * Math.sin(state.time * 0.0017) + (state.boost ?? 0)
            : 0
        ctx.globalAlpha = opacity
        this.star(p.x, p.y, radius * (m.accent ? 10 : 7.8) + wave, color)
      }
      const community = site.kind === 'node' && !site.personal
      ctx.globalAlpha = opacity
      ctx.beginPath()
      circle(ctx, p.x, p.y, radius)
      ctx.fillStyle = community
        ? '#0B111E'
        : site.kind === 'cluster'
          ? '#E8F6FF'
          : color
      ctx.fill()
      ctx.strokeStyle = color
      ctx.lineWidth = site.kind === 'node' ? 1.2 : 0.9
      ctx.stroke()
      if (site.kind === 'insight') {
        ctx.beginPath()
        if (site.insight?.adopted) {
          ctx.moveTo(p.x - 2.3, p.y)
          ctx.lineTo(p.x - 0.6, p.y + 1.7)
          ctx.lineTo(p.x + 2.4, p.y - 1.8)
          ctx.stroke()
        } else {
          circle(ctx, p.x, p.y, 1.1)
          ctx.fillStyle = '#FFFFFF'
          ctx.fill()
        }
      }
    }
  }

  private dynamics(T: View, scene: Scene, state: VisibleState) {
    const ctx = this.ctx,
      time = state.time
    const comet = (
      x: number,
      y: number,
      dx: number,
      dy: number,
      color: string,
      opacity: number,
      boost = 0,
    ) => {
      const length = Math.hypot(dx, dy) || 1
      const tail = (3.2 + boost * 2) / length
      ctx.strokeStyle = ctx.fillStyle = color
      ctx.globalAlpha = opacity * 0.46
      ctx.lineWidth = 1.65
      ctx.beginPath()
      ctx.moveTo(x - dx * tail, y - dy * tail)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.globalAlpha = opacity * 0.18
      ctx.beginPath()
      circle(ctx, x, y, 2.6 + boost)
      ctx.fill()
      ctx.globalAlpha = opacity
      ctx.beginPath()
      circle(ctx, x, y, 1.2 + boost)
      ctx.fill()
    }
    for (let i = 0; i < 5; i++) {
      let t = (time / (5400 + i * 211) + i * 0.618) % 1
      const fade = Math.min(1, t * 12, (1 - t) * 12)
      const pool =
        i < 2 && scene.chosenFibers.length
          ? scene.chosenFibers
          : i < 4 && scene.bridges.length
            ? scene.bridges
            : scene.pulseFibers
      const fiber = pool[Math.floor(((i * 0.618) % 1) * pool.length)]
      if (fiber?.arc) {
        const progress = t * (fiber.arc.length - 1),
          k = Math.floor(progress)
        const a = fiber.arc[k],
          b = fiber.arc[k + 1],
          f = progress - k
        const dx = b.x - a.x,
          dy = b.y - a.y
        const color =
          fiber.fiber.insight?.kind === 'bridge'
            ? t < 0.5
              ? fiber.from.color
              : fiber.to.color
            : fiber.color
        comet(
          a.x + dx * f,
          a.y + dy * f,
          dx,
          dy,
          color,
          fade * 0.9,
          fiber.winner ? state.boost : 0,
        )
        continue
      }
      let a: Projection,
        b: Projection,
        c: Projection,
        d: Projection,
        color: string
      if (fiber) {
        if (fiber.stem && t >= 0.68) {
          ;({ a, b, c, end: d } = fiber.stem)
          t = (t - 0.68) / 0.32
        } else {
          a = fiber.from.p
          b = fiber.c1
          c = fiber.c2
          d = fiber.stem?.a ?? fiber.to.p
          if (fiber.stem) t /= 0.68
        }
        color = fiber.color
      } else {
        if (this.layout?.sites.length) continue
        const tract =
          resting.tracts[Math.floor((i * (resting.tracts.length - 1)) / 4)]
        ;[a, b, c, d] = tract.controls.map((p) => T.project(p))
        color = tract.colors[t < 0.5 ? 0 : 1]
      }
      const s = 1 - t
      const x =
        s * s * s * a.x +
        3 * s * s * t * b.x +
        3 * s * t * t * c.x +
        t * t * t * d.x
      const y =
        s * s * s * a.y +
        3 * s * s * t * b.y +
        3 * s * t * t * c.y +
        t * t * t * d.y
      const dx =
        s * s * (b.x - a.x) + 2 * s * t * (c.x - b.x) + t * t * (d.x - c.x)
      const dy =
        s * s * (b.y - a.y) + 2 * s * t * (c.y - b.y) + t * t * (d.y - c.y)
      comet(x, y, dx, dy, color, fade * 0.9, fiber?.winner ? state.boost : 0)
    }
  }

  private drawCitations(T: View, scene: Scene, state: VisibleState) {
    const marks = scene.citations,
      ctx = this.ctx
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i],
        p = m.p
      Object.assign(m.badge, p)
      // Keep neighboring numbered pins separately selectable when their projections coincide.
      for (
        let j = 0;
        j < 30 &&
        marks
          .slice(0, i)
          .some(
            (other) =>
              Math.hypot(other.badge.x - m.badge.x, other.badge.y - m.badge.y) <
              21,
          );
        j++
      ) {
        const r = 8 * Math.sqrt(j + 1)
        m.badge.x = p.x + r * Math.cos(j * 2.4)
        m.badge.y = p.y + r * Math.sin(j * 2.4)
      }
      const prev = marks[i - 1]
      if (!prev) continue
      const a = prev.badge,
        b = m.badge,
        pa = prev.site.p,
        pb = m.site.p
      const control = T.project([
        (pa[0] + pb[0]) * 0.35,
        (pa[1] + pb[1]) * 0.4 + 0.35,
        (pa[2] + pb[2]) * 0.36,
      ])
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.quadraticCurveTo(control.x, control.y, b.x, b.y)
      ctx.strokeStyle = BLUE
      ctx.globalAlpha = 0.13
      ctx.lineWidth = 4.6
      ctx.stroke()
      ctx.globalAlpha = 0.72
      ctx.lineWidth = 1.6
      ctx.stroke()
      if (state.motion) {
        const t = (state.time * 0.0003 + i * 0.31) % 1,
          k = 1 - t
        ctx.beginPath()
        circle(
          ctx,
          k * k * a.x + 2 * k * t * control.x + t * t * b.x,
          k * k * a.y + 2 * k * t * control.y + t * t * b.y,
          2.5,
        )
        ctx.globalAlpha = 0.96
        ctx.fillStyle = BLUE
        ctx.fill()
      }
    }
    for (const m of marks) {
      const { x, y } = m.badge,
        focused = state.activeHighlight?.focusedId === m.site.id
      ctx.fillStyle = BLUE
      ctx.globalAlpha = focused ? 0.27 : 0.16
      ctx.beginPath()
      circle(
        ctx,
        x,
        y,
        13 +
          (focused ? 2 : 0) +
          (state.motion ? Math.sin(state.time * 0.002 + m.rank!) : 0),
      )
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.beginPath()
      circle(ctx, x, y, 8.8)
      ctx.fillStyle = '#204878'
      ctx.fill()
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.8
      ctx.stroke()
      ctx.font = '600 10px ' + fontStack
      ctx.fillStyle = '#FFFFFF'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(m.rank), x, y + 0.5)
      this.placedLabels.push({
        x: x - 10,
        y: y - 10,
        right: x + 10,
        bottom: y + 10,
      })
    }
  }

  private graphLabels(
    scene: Scene,
    state: VisibleState,
    zoom: number,
    w: number,
    h: number,
  ) {
    const top = state.view === 'top'
    const overview = zoom < 1.3,
      deep = zoom >= 1.65
    const candidates: { m: Mark; rank: number; size: number; alpha: number }[] =
      []
    for (const m of scene.sites) {
      const { site, p } = m
      if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue
      if (!m.lit) continue
      if (!m.accent && (!m.visible || (!top && p.z <= -0.12))) continue
      const focal = m.accent || (site.kind === 'insight' && !overview)
      let rank: number,
        size: number,
        alpha = 1
      if (m.rank) {
        rank = 130 - m.rank * 0.3
        size = 12.5
      } else if (top && site.kind === 'cluster' && site.level === 1) {
        rank = 120
        size = 13
      } else if (top && !m.accent && site.kind !== 'node') {
        rank =
          site.kind === 'insight'
            ? site.insight?.adopted
              ? 78
              : 69
            : 64 + Math.min(13, Math.log2(1 + m.memberCount) * 1.65)
        size = site.kind === 'insight' ? 12.5 : 11.2
        alpha = 0.95
      } else if (focal) {
        rank =
          site === state.hover ? 110 : m.selected ? 100 : m.accent ? 95 : 38
        size = 12.5
        if (!m.accent) alpha = clamp((zoom - 1.3) / 0.3, 0, 0.9)
      } else if (site.kind === 'cluster') {
        rank = site.level === 1 ? 82 : deep ? 34 : 52
        size = site.level === 1 ? 13 : 11.2
        alpha =
          site.level === 1 || overview
            ? 0.96
            : clamp((zoom - 1.18) / 0.28, 0, 0.95)
      } else if (site.kind === 'node' && !overview && (deep || site.personal)) {
        rank = (site.personal ? 46 : 30) + (m.cited ? 10 : 0)
        size = 10.5
        alpha =
          deep && !site.personal
            ? clamp((zoom - 1.58) / 0.35, 0, 0.92)
            : clamp((zoom - 1.18) / 0.28, 0, 0.95)
      } else continue
      if (alpha < 0.04) continue
      rank += p.z * 1.8 - Math.hypot(p.x / w - 0.5, p.y / h - 0.5)
      candidates.push({ m, rank, size, alpha })
    }
    candidates.sort((a, b) => b.rank - a.rank)
    let answers = 0,
      contextLabels = 0
    const overviewLimit = w < 540 ? (top ? 9 : 4) : top ? 28 : 8
    const contextLimit = top
      ? overviewLimit
      : Math.round(clamp(overviewLimit + (zoom - 1.3) * 10, overviewLimit, 18))
    const answerLimit = deep
      ? Math.round(clamp(36 + (zoom - 1.65) * 12, 36, 52))
      : Math.round(clamp((zoom - 1.3) / 0.35, 0, 1) * 16)
    for (const { m, size, alpha } of candidates) {
      if (
        !m.accent &&
        ((overview &&
          this.placedLabels.length - scene.citations.length >= overviewLimit) ||
          (m.site.kind !== 'node' && contextLabels >= contextLimit) ||
          (m.site.kind === 'node' && answers >= answerLimit))
      )
        continue
      if (
        this.label(
          m.site.id,
          m.title,
          m.rank ? m.badge : m.p,
          m.rank ? 14 : m.radius,
          size,
          alpha,
          w,
          h,
          overview,
          top || !!m.rank,
          m.site.level === 1 || !!m.rank,
          !!m.rank,
        ) &&
        !m.accent
      ) {
        if (m.site.kind === 'node') answers++
        else contextLabels++
      }
    }
  }

  private label(
    id: string,
    text: string,
    p: Projection,
    radius: number,
    size: number,
    alpha: number,
    w: number,
    h: number,
    overview: boolean,
    top: boolean,
    domain: boolean,
    citation = false,
  ) {
    const ctx = this.ctx
    const weight = overview
      ? 550
      : size >= 12.5
        ? 600
        : size === 11.2
          ? 500
          : 450
    const font = weight + ' ' + size + 'px ' + fontStack
    const key = weight + '|' + size + '|' + text
    let width = this.textWidths.get(key)
    if (width === undefined) {
      ctx.font = font
      width = ctx.measureText(text).width
      this.textWidths.set(key, width)
    }
    const gap = Math.max(5, radius + 4.5),
      height = size + 2
    const slots = citation ? 72 : top ? (domain ? 32 : 8) : 4
    const preferred = (this.lastAnchorById.get(id) ?? 0) % slots
    for (let i = -1; i < slots; i++) {
      if (i === preferred) continue
      const anchor = i < 0 ? preferred : i
      const direction = anchor % 8
      const offset = gap + Math.floor(anchor / 8) * (height + 6)
      let x = p.x - width / 2,
        y = p.y - height / 2
      if ([2, 4, 6].includes(direction)) x = p.x + offset
      if ([3, 5, 7].includes(direction)) x = p.x - offset - width
      if ([0, 4, 5].includes(direction)) y = p.y + offset
      if ([1, 6, 7].includes(direction)) y = p.y - offset - height
      const padX = top ? 5 : overview ? 10 : 4,
        padY = top ? 3 : overview ? 5 : 3
      if (citation) x = clamp(x, padX + 3, w - padX - width - 3)
      const box = {
        x: x - padX,
        y: y - padY,
        right: x + width + padX,
        bottom: y + height + padY,
      }
      if (box.x < 3 || box.right > w - 3 || box.y < 3 || box.bottom > h - 3)
        continue
      if (
        this.placedLabels.some(
          (r) =>
            r.x < box.right &&
            r.right > box.x &&
            r.y < box.bottom &&
            r.bottom > box.y,
        )
      )
        continue
      this.lastAnchorById.set(id, anchor)
      this.placedLabels.push(box)
      ctx.font = font
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 3.2
      ctx.globalAlpha = alpha
      ctx.strokeStyle = 'rgba(3, 5, 9, 0.96)'
      ctx.strokeText(text, x, y)
      ctx.fillStyle = overview
        ? '#E1EDFF'
        : size >= 12.5
          ? '#F3F8FF'
          : size === 11.2
            ? '#D4E1F3'
            : '#B4C7DE'
      ctx.fillText(text, x, y)
      return true
    }
    return false
  }
}
