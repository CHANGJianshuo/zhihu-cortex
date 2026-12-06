import type { BrainHighlight } from '../lib/types'
import { matchesLens } from '../lib/insight-lens'
import type { BrainView } from './Brain'
import { domainColor, type Theme, type Locus } from '../lib/domains'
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
  theme?: Theme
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
  time: number
  motion: boolean
  boost?: number
}
const palettes = {
  light: {
    blue: '#1772F6', coral: '#BE3656', node: '#59728C', fiber: '#64748B',
    hollow: '#FFFFFF', orientation: '#5A6B7E', halo: 'rgba(255, 255, 255, 0.95)',
    title: '#142238', region: '#26384F', caption: '#475970',
  },
  dark: {
    blue: '#74ACFF', coral: '#DCA1AC', node: '#AAC8E3', fiber: '#93A9C1',
    hollow: '#0B111E', orientation: '#A4B3C0', halo: 'rgba(6, 10, 15, 0.92)',
    title: '#ECF2F8', region: '#C2CED9', caption: '#A4B3C0',
  },
}
const linkStyles = {
  source: { width: 0.82, alpha: 0.57 },
  branch: { width: 1.02, alpha: 0.68 },
  expanded: { width: 0.82, alpha: 0.48 },
  focused: { width: 1.15, alpha: 0.82 },
}
function frontVisible(locus: Locus | undefined, z: number, view?: BrainView, threshold = -0.12) {
  if (view !== 'top') {
    if (locus === 'brainstem') return true
    if (locus === 'cerebellum') return z >= -0.48
  }
  return z >= threshold
}

const TAU = 2 * Math.PI
interface ProjectedStem {
  locus?: Locus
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
  'system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'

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
  ctx.globalAlpha = alpha * 0.075
  ctx.lineWidth = width + 1.7
  ctx.stroke()
  ctx.globalAlpha = alpha
  ctx.lineWidth = width
  ctx.stroke()
}

function starSprite(color: string, dark: boolean) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const ctx = sprite.getContext('2d')!
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  if (dark) {
    glow.addColorStop(0, '#f7fcff')
    glow.addColorStop(0.16, color)
    glow.addColorStop(0.48, color + '9c')
  } else {
    glow.addColorStop(0, color + '66')
    glow.addColorStop(0.52, color + '22')
  }
  glow.addColorStop(1, color + '00')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 64, 64)
  ctx.translate(32, 32)
  ctx.rotate(0.18)
  ctx.fillStyle = dark ? '#e5f3ffdb' : color
  ctx.beginPath()
  ctx.moveTo(0, -17)
  ctx.quadraticCurveTo(1, -1, 12, 0)
  ctx.quadraticCurveTo(1, 1, 0, 17)
  ctx.quadraticCurveTo(-1, 1, -12, 0)
  ctx.quadraticCurveTo(-1, -1, 0, -17)
  ctx.fill()
  ctx.beginPath()
  circle(ctx, 0, 0, 2)
  ctx.fillStyle = '#FFFFFF'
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
  const dark = state.theme === 'dark'
  const ink = palettes[state.theme ?? 'light']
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
  const categoryLens = state.lens !== 'all'
  const isInDomain = (site: Site) =>
    !state.domainFilter ||
    site.domain === state.domainFilter ||
    !!site.insight?.sources.some(
      (id) => layout.byId.get(id)?.domain === state.domainFilter,
    )
  for (const s of layout.sites) {
    const ins = s.insight
    if (!ins || !ins.sources.every((id) => allowed.has(layout.byId.get(id)!)))
      continue
    allowed.add(s)
    if (!categoryLens || !matchesLens(state.lens, ins.kind) || !isInDomain(s))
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
  const selectedSite = layout.byId.get(state.selectedId ?? '')
  const active =
    selectedSite &&
    allowed.has(selectedSite) &&
    isInDomain(selectedSite) &&
    (!categoryLens || lensIds.has(selectedSite.id))
      ? selectedSite.insight
      : undefined
  const ranks = new Map(state.citations?.map((c) => [c.id, c.rank]))
  const highlight = state.activeHighlight
  const sites = Array.from(allowed, (site) => {
    const inDomain = isInDomain(site)
    const domainOpacity = !state.domainFilter ? 1 : inDomain ? 1.45 : 0.14
    const lensMatch = state.lens === 'all' || lensIds.has(site.id)
    const visible = inDomain && lensMatch
    const selected =
      visible && site.id === state.selectedId
    const rank = ranks.get(site.id)
    const lit =
      !highlight ||
      !!rank ||
      highlight.nodeIds.includes(site.id) ||
      highlight.domains.includes(site.domain ?? '') ||
      highlight.clusters.includes(site.id) ||
      highlight.clusters.includes(site.cluster?.label ?? site.label) ||
      highlight.clusters.includes(site.cluster?.id ?? site.id)
    const featured = categoryLens && visible && lit && site.kind !== 'cluster'
    const accent =
      visible &&
      (!!rank || selected || site.id === state.focusId || site === state.hover)
    const cited = visible && !!active?.sources.includes(site.id)
    const winning = cited && site.id === state.winningId
    const color =
      site.insight?.adopted || site.insight?.kind === 'bridge'
        ? ink.blue
        : site.insight
          ? ink.coral
          : (domainColor(site.domain, dark) ?? ink.node)
    const chars = Array.from(site.label)
    const limit = selected || site === state.hover ? 28 : site.insight ? 13 : 16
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
        (lensMatch || accent || cited ? 1 : 0.2),
      p: point(),
      visible,
      featured,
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
    const chosen = !!fiber.insight && fiber.insight.id === active?.id
    const winner =
      chosen &&
      (!state.winningId || fiber.insight?.kind === 'bridge' || to.winning)
    const focused = from.accent || from.cited || from.winning
    const expanded =
      to.accent ||
      from.featured ||
      (!!state.domainFilter && from.inDomain && to.inDomain) ||
      (!!highlight && from.lit && to.lit)
    const leaf = fiber.from.kind === 'node'
    const color = fiber.insight
      ? winner || fiber.insight.adopted || fiber.insight.kind === 'bridge'
        ? ink.blue
        : ink.coral
      : (domainColor(fiber.domain, dark) ?? ink.fiber)
    const visible =
      (from.lit || to.lit) &&
      (from.inDomain || to.inDomain) &&
      (!categoryLens ||
        (fiber.insight ? lensIds.has(fiber.insight.id) : from.visible))
    if (categoryLens && fiber.insight && !visible) return []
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
          locus: fiber.from.locus,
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
        featured: categoryLens && visible && !!fiber.insight,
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
    if (m.site.kind !== 'node' || m.featured || m.accent || m.cited) {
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
    projections: fibers.filter(f => f.visible && f.fiber.projection),
    bridges: fibers.filter(
      (f) => f.visible && f.fiber.insight?.kind === 'bridge',
    ),
    chosenFibers: fibers.filter((f) => f.winner),
  }
}
type Scene = ReturnType<typeof prepareScene>
type Mark = Scene['sites'][number]
type Box = { x: number; y: number; right: number; bottom: number; site?: Site }

export class CortexPainter {
  private theme: Theme = 'light'
  private get ink() { return palettes[this.theme] }
  private regionInk(region: string) {
    return domainColor(region, this.theme === 'dark') ?? this.ink.node
  }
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
    const key = this.theme + '|' + color
    let sprite = this.stars.get(key)
    if (!sprite) {
      sprite = starSprite(color, this.theme === 'dark')
      this.stars.set(key, sprite)
    }
    this.ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size)
  }

  pick(x: number, y: number) {
    for (const m of this.scene?.citations ?? [])
      if (Math.hypot(x - m.badge.x, y - m.badge.y) <= 11) return m.site
    let closest: Site | undefined,
      best = Infinity
    for (const m of this.scene?.sites ?? []) {
      if (
        !m.inDomain ||
        (!m.visible && !m.accent && !m.cited)
      )
        continue
      const dx = x - m.p.x,
        dy = y - m.p.y
      if (Math.abs(dx) > m.pickRadius || Math.abs(dy) > m.pickRadius) continue
      const d = Math.hypot(dx, dy) / m.pickRadius
      const rank = d + (m.site.kind === 'node' && d > 0.15 ? 0.18 : 0)
      if (d <= 1 && rank < best) {
        best = rank
        closest = m.site
      }
    }
    if (best > 0.25) {
      const label = this.placedLabels.find(b => b.site &&
        x >= b.x + 3 && x <= b.right - 3 && y >= b.y + 2 && y <= b.bottom - 2)
      if (label) return label.site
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
    this.theme = state.theme ?? 'light'
    const key = [
      this.theme,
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
    let visibleNodeWeight = 0
    for (const m of this.scene.sites) {
      const s = m.site
      T.project(
        s.p,
        s.phase === undefined ? 1 : 1 + breathing * Math.sin(phase + s.phase),
        m.p,
      )
      if (s.kind === 'node') {
        if (m.p.x >= 0 && m.p.x <= w && m.p.y >= 0 && m.p.y <= h)
          visibleNodeWeight += Math.min(1, m.opacity)
        m.radius = s.personal
          ? clamp(1.9 * m.p.scale, 1.65, 2.15)
          : m.accent || m.cited || m.winning || m.featured
            ? 1.65
            : 1.25 + 0.45 * ringReveal
      } else if (state.view === 'top')
        m.radius = s.kind === 'insight' ? 3.45 : s.level === 1 ? 3.8 : 2.7
      else m.radius = s.kind === 'insight' ? 3.2 : s.level === 1 ? 3.25 : 2.45
      if (w < 540 && !m.accent && !m.cited && !m.featured)
        m.radius *= s.kind === 'node' ? 0.76 : 0.87
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, w, h)
    if (!layout.sites.length) this.drawResting(T, state.view)
    this.drawFibers(T, this.scene, state.view)
    // Estimate the occupied screen area so zooming into a sparse patch restores its light.
    const graphArea = Math.max(1, Math.min(w * h, 4 * T.size * T.size))
    const nodeBrightness = Math.max(
      0.55,
      1 / Math.sqrt(1 + (180 * visibleNodeWeight) / graphArea),
    )
    this.drawSites(this.scene, w, h, state, nodeBrightness)
    if (state.motion) this.dynamics(T, this.scene, state)
    this.placedLabels.length = 0
    if (w >= 420 && state.view === 'top') {
      ctx.font = '11px ' + fontStack
      ctx.fillStyle = this.ink.orientation
      ctx.globalAlpha = 0.78
      ctx.textBaseline = 'top'
      const labels = ['左脑 · 理工与科研', '右脑 · 商业与人文']
      if (T.ca < -0.01) labels.reverse()
      labels.forEach((label, i) => {
        const width = ctx.measureText(label).width
        const x = i ? w - 24 - width : 24
        ctx.textAlign = 'left'
        ctx.fillText(label, x, 16)
        this.placedLabels.push({ x: x - 4, y: 12, right: x + width + 4, bottom: 33 })
      })
    }
    const reservedLabels = this.placedLabels.length
    this.drawCitations(T, this.scene, state)
    if (!layout.sites.length) {
      for (const { domain, anchor } of resting.anchors) {
        const p = T.project(anchor)
        if (state.view === 'top' || frontVisible(domain.locus, p.z, state.view, 0.05)) {
          ctx.globalAlpha = 0.96
          this.star(p.x, p.y, 24 * p.scale, this.regionInk(domain.region))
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
    } else this.graphLabels(this.scene, state, camera.zoom, w, h, reservedLabels)
    ctx.globalAlpha = 1
  }

  private drawResting(T: View, view?: BrainView) {
    const ctx = this.ctx
    for (const tract of resting.tracts) {
      const [a, b, c, d] = tract.controls.map((p) => T.project(p))
      ctx.strokeStyle = gradient(ctx, a, d, this.regionInk(tract.regions[0]), this.regionInk(tract.regions[1]))
      ctx.globalAlpha =
        (tract.callosal ? 0.5 : 0.66) * (frontVisible(tract.locus, (a.z + d.z) / 2, view) ? 1 : 0.44)
      ctx.lineWidth = tract.callosal ? 1.02 : 0.85
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y)
      strokeLight(ctx)
    }
    for (const nucleus of resting.nuclei) {
      const p = T.project(nucleus.p)
      ctx.globalAlpha = frontVisible(nucleus.locus, p.z, view) ? 0.85 : 0.43
      this.star(p.x, p.y, nucleus.radius * 7.2 * p.scale, this.regionInk(nucleus.region))
    }
  }

  private drawFibers(T: View, scene: Scene, view?: BrainView) {
    const ctx = this.ctx
    ctx.lineCap = 'round'
    for (const stem of scene.stems.values()) {
      const a = T.project(stem.controls[0], 1, stem.a)
      const b = T.project(stem.controls[1], 1, stem.b)
      const c = T.project(stem.controls[2], 1, stem.c)
      ctx.strokeStyle = stem.color
      ctx.globalAlpha =
        (stem.focused ? 0.88 : frontVisible(stem.locus, a.z, view, -0.1) ? 0.58 : 0.29) *
        (stem.visible ? 1 : 0.1)
      ctx.lineWidth = stem.focused ? 1.1 : 0.86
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
          if (frontVisible(f.from.site.locus ?? f.to.site.locus, (f.from.p.z + f.to.p.z) / 2, view, -0.1) !== front) continue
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
      ctx.lineWidth = f.winner ? 1.28 : f.featured ? 1 : 0.78
      ctx.globalAlpha =
        (f.winner ? 0.93 : f.featured ? 0.85 : f.chosen ? 0.5 : 0.4) *
        (f.visible ? 1 : 0.12)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      arc[0] = a
      arc[arc.length - 1] = d
      for (let i = 1; i < arc.length - 1; i++) {
        const p = T.project(fiber.arc[i], 1, arc[i])
        ctx.lineTo(p.x, p.y)
      }
      ctx.lineTo(d.x, d.y)
      ctx.stroke()
    }
  }

  private drawSites(
    scene: Scene,
    w: number,
    h: number,
    state: VisibleState,
    nodeBrightness: number,
  ) {
    const ctx = this.ctx
    for (const front of [false, true]) {
      for (const group of scene.dots.values()) {
        const { color, site } = group[0]
        const opacity = group[0].opacity * nodeBrightness
        ctx.beginPath()
        for (const { p, radius } of group) {
          if (
            frontVisible(site.locus, p.z, state.view) !== front ||
            p.x < -4 ||
            p.x > w + 4 ||
            p.y < -4 ||
            p.y > h + 4
          )
            continue
          circle(ctx, p.x, p.y, radius)
        }
        const near = front || (state.view === 'top' && !site.locus && site.personal)
        ctx.globalAlpha = Math.min(1, (near ? 0.95 : 0.36) * opacity)
        ctx.fillStyle = site.personal ? (this.theme === 'dark' ? '#EEF7FF' : color) : this.ink.hollow
        ctx.fill()
        if (!site.personal || this.theme === 'dark') {
          ctx.lineWidth = 0.9
          ctx.strokeStyle = color
          ctx.stroke()
        }
      }
    }
    const hubs = scene.hubs
    hubs.sort(
      (a, b) =>
        Number(a.accent) - Number(b.accent) ||
        Number(a.featured || a.cited) - Number(b.featured || b.cited) ||
        a.p.z - b.p.z,
    )
    for (const m of hubs) {
      const { site, p, radius, color } = m
      const focused = m.accent || m.cited || m.winning
      const brightness = focused
        ? 1
        : Math.max(nodeBrightness, m.featured ? 0.84 : 0)
      const front =
        focused ||
        m.featured ||
        frontVisible(site.locus, p.z, state.view) ||
        (state.view === 'top' && !site.locus && (site.kind !== 'node' || site.personal))
      const opacity = Math.min(1, (front ? 0.95 : 0.45) * m.opacity * brightness)
      ctx.globalAlpha = opacity
      ctx.beginPath()
      circle(ctx, p.x, p.y, radius)
      ctx.fillStyle = site.kind === 'node' && site.personal ? (this.theme === 'dark' ? '#EEF7FF' : color) : this.ink.hollow
      ctx.fill()
      ctx.strokeStyle = color
      ctx.lineWidth = site.kind === 'node' ? 1.25 : 1.1
      ctx.stroke()
      if (site.kind !== 'node') {
        const wave =
          site.insight && state.motion
            ? 0.7 * Math.sin(state.time * 0.0017) + (state.boost ?? 0)
            : 0
        const spread = m.accent ? 7.5 : site.kind === 'insight' ? 4.8 : 6.4
        const glowSize = radius * spread * Math.sqrt(brightness) + wave
        if (site.insight?.adopted) {
          ctx.beginPath()
          ctx.moveTo(p.x - 2.3, p.y)
          ctx.lineTo(p.x - 0.6, p.y + 1.7)
          ctx.lineTo(p.x + 2.4, p.y - 1.8)
          ctx.stroke()
        } else this.star(p.x, p.y, glowSize, color)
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
      const tail = (2.9 + boost) / length
      ctx.strokeStyle = ctx.fillStyle = color
      ctx.globalAlpha = opacity * 0.42
      ctx.lineWidth = 0.9
      ctx.beginPath()
      ctx.moveTo(x - dx * tail, y - dy * tail)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.globalAlpha = opacity * 0.13
      ctx.beginPath()
      circle(ctx, x, y, 1.9 + boost * 0.5)
      ctx.fill()
      ctx.globalAlpha = opacity
      ctx.beginPath()
      circle(ctx, x, y, 0.85 + boost * 0.5)
      ctx.fill()
    }
    const alongCurve = (
      a: Projection, b: Projection, c: Projection, d: Projection,
      t: number, color: string, opacity: number, boost = 0,
    ) => {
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
      comet(x, y, dx, dy, color, opacity, boost)
    }
    const projections = this.layout?.sites.length ? scene.projections : resting.projections
    for (const [i, tract] of projections.entries()) {
      const t = (time / 10400 + i * 0.51) % 1.45
      if (t >= 1) continue
      const opacity = 0.78 * Math.sin(Math.PI * t)
      if ('fiber' in tract) {
        alongCurve(tract.from.p, tract.c1, tract.c2, tract.to.p, t, tract.color, opacity)
      } else {
        const [a, b, c, d] = tract.controls.map(p => T.project(p))
        alongCurve(a, b, c, d, t, this.regionInk(tract.regions[0]), opacity)
      }
    }
    const categoryLens = state.lens !== 'all'
    const count = categoryLens ? Math.min(5, scene.insightFibers.length) : 5
    for (let i = 0; i < count; i++) {
      const travel = time / (6800 + i * 211) + i * 0.618
      let t = travel % 1
      const fade = Math.min(1, t * 12, (1 - t) * 12)
      const pool = categoryLens
        ? scene.insightFibers
        : i < 2 && scene.chosenFibers.length
          ? scene.chosenFibers
          : i < 4 && scene.bridges.length
            ? scene.bridges
            : scene.pulseFibers
      const index = categoryLens
        ? (Math.floor((i * pool.length) / count) + Math.floor(travel)) % pool.length
        : Math.floor(((i * 0.618) % 1) * pool.length)
      const fiber = pool[index]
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
        color = this.regionInk(tract.regions[t < 0.5 ? 0 : 1])
      }
      alongCurve(a, b, c, d, t, color, fade * 0.9, fiber?.winner ? state.boost : 0)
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
      ctx.strokeStyle = this.ink.blue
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
        ctx.fillStyle = this.ink.blue
        ctx.fill()
      }
    }
    for (const m of marks) {
      const { x, y } = m.badge,
        focused = state.activeHighlight?.focusedId === m.site.id
      ctx.fillStyle = this.ink.blue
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
      ctx.fillStyle = this.theme === 'dark' ? (focused ? '#B5D5FF' : this.ink.blue) : (focused ? '#183B66' : '#1D4ED8')
      ctx.fill()
      ctx.strokeStyle = this.ink.hollow
      ctx.lineWidth = 1.8
      ctx.stroke()
      ctx.font = '600 10px ' + fontStack
      ctx.fillStyle = this.ink.hollow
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
    reservedLabels: number,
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
      if (!m.accent && (!m.visible || (!top && !frontVisible(site.locus, p.z, state.view)))) continue
      const focal = m.accent || (site.kind === 'insight' && !overview)
      let rank: number,
        size: number,
        alpha = 1
      if (m.rank) {
        rank = 130 - m.rank * 0.3
        size = 12.5
      } else if (m.featured && !m.accent && site.kind === 'insight') {
        rank = 93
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
        rank = site.level === 1 ? (site.locus === 'brainstem' ? 90 : 82) : deep ? 34 : 52
        size = site.level === 1 ? 13 : 11.2
        alpha = site.level === 1 ? 0.96 : clamp((zoom - 1.24) / 0.28, 0, 0.95)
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
    const overviewLimit = w < 540 ? (top ? 7 : 4) : 10
    const contextLimit = top
      ? overviewLimit
      : Math.round(clamp(overviewLimit + (zoom - 1.3) * 10, overviewLimit, 18))
    const answerLimit = deep
      ? Math.round(clamp(28 + (zoom - 1.65) * 12, 28, 44))
      : Math.round(clamp((zoom - 1.3) / 0.35, 0, 1) * 16)
    for (const { m, size, alpha } of candidates) {
      if (
        !m.accent &&
        ((overview &&
          this.placedLabels.length - scene.citations.length - reservedLabels >= overviewLimit) ||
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
          m.site,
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
    site?: Site,
  ) {
    const ctx = this.ctx
    const weight = citation || size >= 12.5 ? 500 : 400
    const font = weight + ' ' + size + 'px ' + fontStack
    const key = weight + '|' + size + '|' + text
    let width = this.textWidths.get(key)
    if (width === undefined) {
      ctx.font = font
      width = ctx.measureText(text).width
      this.textWidths.set(key, width)
    }
    const gap = Math.max(6, radius + 5),
      height = size + 3
    const slots = citation ? 72 : top ? (domain ? 32 : 8) : domain ? 8 : 4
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
        site,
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
      ctx.lineWidth = 3.3
      ctx.globalAlpha = alpha
      ctx.strokeStyle = this.ink.halo
      ctx.strokeText(text, x, y)
      ctx.fillStyle =
        citation || size >= 12.5
          ? this.ink.title
          : overview || size === 11.2
            ? this.ink.region
            : this.ink.caption
      ctx.fillText(text, x, y)
      return true
    }
    return false
  }
}
