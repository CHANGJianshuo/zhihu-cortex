import type { BrainHighlight } from '../lib/types'
import { matchesLens } from '../lib/insight-lens'
import type { BrainView } from './Brain'
import { domainColor, type Theme } from '../lib/domains'
import {
  clamp,
  transform,
  type Camera,
  type Projection,
} from './cortex-geometry'
import { makeLayout, type Lens, type Site } from './cortex-layout'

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
  temporalCutoff?: number | null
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
    blue: '#1772F6',
    coral: '#BE3656',
    node: '#59728C',
    fiber: '#64748B',
    hollow: '#FFFFFF',
    orientation: '#5A6B7E',
    halo: 'rgba(255, 255, 255, 0.95)',
    title: '#142238',
    region: '#26384F',
    caption: '#475970',
  },
  dark: {
    blue: '#74ACFF',
    coral: '#DCA1AC',
    node: '#AAC8E3',
    fiber: '#93A9C1',
    hollow: '#0B111E',
    orientation: '#A4B3C0',
    halo: 'rgba(6, 10, 15, 0.92)',
    title: '#ECF2F8',
    region: '#C2CED9',
    caption: '#A4B3C0',
  },
}
// Share the same depth bands for batched lines and markers. Band zero is
// the rear surface and fades with zoom independently of front-face lighting.
const lightBin = (front: number, back: number) =>
  front === back ? 0 : 1 + Math.round(((front - 0.58) * 5) / 0.42)
const binLight = (bin: number, back: number) =>
  bin === 0 ? back : 0.58 + (0.42 * (bin - 1)) / 5
const subtopicZoom = 1.16
const answerZoom = 1.72
const TAU = 2 * Math.PI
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

export function siteTemporal(
  site: Pick<Site, 'at' | 'year' | 'level'>,
  cutoff?: number | null,
) {
  if (cutoff == null || site.level === 1) return 1
  const at = site.at ?? site.year
  return at === undefined ? 0 : clamp((cutoff - at + 0.35) / 0.35, 0, 1)
}

function prepareScene(layout: Layout, state: VisibleState) {
  const dark = state.theme === 'dark'
  const ink = palettes[state.theme ?? 'light']
  const allowed = new Set<Site>()
  const memberCounts = new Map<Site, number>()
  const firstDates = new Map<Site, number>()
  for (const s of layout.sites) {
    if (s.kind !== 'node' || (state.personalOnly && !s.personal)) continue
    allowed.add(s)
    if (s.cluster) {
      allowed.add(s.cluster)
      const at = s.at ?? s.year
      if (state.personalOnly && at !== undefined)
        firstDates.set(
          s.cluster,
          Math.min(firstDates.get(s.cluster) ?? Infinity, at),
        )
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
      if (cluster?.cluster) lensIds.add(cluster.cluster.id)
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
  const surface = [...layout.vertices, ...layout.sites.filter((s) => s.insight)]
  const focus = [
    state.hover,
    selectedSite,
    layout.byId.get(state.focusId ?? ''),
  ].filter(Boolean)
  const sites = surface.map((site) => {
    const eligible = allowed.has(site) || (layout.preview && !site.relay)
    const structural = site.relay && (!state.personalOnly || layout.preview)
    const emphasized = focus.some(
      (s) =>
        s === site ||
        s === site.cluster ||
        s === site.cluster?.cluster ||
        (s?.kind === 'node' && s.cluster === site.cluster),
    )
    const inDomain = isInDomain(site)
    const domainOpacity = !state.domainFilter ? 1 : inDomain ? 1.45 : 0.14
    const lensMatch = state.lens === 'all' || lensIds.has(site.id)
    const visible = eligible && inDomain && lensMatch
    const selected = visible && site.id === state.selectedId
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
      eligible,
      structural,
      emphasized,
      nz: 0,
      front: 1,
      title,
      rank,
      lit,
      timing:
        state.personalOnly && site.level === 2
          ? { at: firstDates.get(site) }
          : site,
      temporal: 1,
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
  const fibers = layout.fibers.flatMap((fiber) => {
    const from = bySite.get(fiber.from)!,
      to = bySite.get(fiber.to)!
    if (
      (!from.eligible && !from.structural) ||
      (!to.eligible && !to.structural)
    )
      return []
    const visible =
      (from.inDomain || to.inDomain) &&
      (fiber.insight
        ? !categoryLens || lensIds.has(fiber.insight.id)
        : from.visible || to.visible)
    const chosen = !!fiber.insight && fiber.insight.id === active?.id
    const winner =
      chosen &&
      (!state.winningId ||
        fiber.insight?.kind === 'bridge' ||
        from.winning ||
        to.winning)
    const color = fiber.insight
      ? fiber.insight.kind === 'bridge' || fiber.insight.adopted
        ? ink.blue
        : ink.coral
      : from.color
    const focused =
      chosen || from.emphasized || to.accent || from.cited || from.featured
    const spoke = from.site.kind === 'node' && !fiber.insight && !fiber.local
    let width = 1.35,
      alpha = 0.72
    if (fiber.local) {
      width = 0.82
      alpha = focused ? 0.72 : 0.42
    } else if (fiber.insight) alpha = winner ? 0.95 : 0.5
    else if (spoke) {
      width = focused ? 1 : 0.65
      alpha = focused ? 0.68 : fiber.core ? 0.43 : 0.14
    }
    return [
      {
        fiber,
        from,
        to,
        visible,
        color,
        chosen,
        width,
        alpha: alpha * (visible ? 1 : 0.14),
        detail: spoke && !focused && !fiber.core,
        temporal: 1,
        c1: point(),
        c2: point(),
      },
    ]
  })
  const tracts = new Map<string, typeof fibers>()
  for (const f of fibers) {
    const key = [
      f.color,
      f.width,
      f.alpha,
      !!f.detail,
      f.fiber.insight?.kind === 'bridge' ? f.fiber.insight.id : '',
    ].join('|')
    const group = tracts.get(key)
    if (group) group.push(f)
    else tracts.set(key, [f])
  }
  // Batch adjacent segments with identical ink. Depth bins only quantize
  // lighting; endpoints in the time-lapse transition retain continuous alpha.
  const mesh = (edges: Layout['meshEdges'], silhouette = false) => {
    const groups = new Map<
      string,
      {
        color: string
        width: number
        alpha: number
        edges: { a: (typeof sites)[number]; b: (typeof sites)[number] }[]
      }
    >()
    for (const edge of edges) {
      const a = bySite.get(edge.from)!,
        b = bySite.get(edge.to)!
      const intra = edge.kind === 'intra',
        lobe = edge.kind === 'lobe'
      const emphasized = a.emphasized && b.emphasized
      const color = silhouette || (!intra && !lobe) ? ink.fiber : a.color
      const width = silhouette ? 0.62 : intra ? 0.95 : lobe ? 0.78 : 0.65
      const visibility = Math.min(1, a.opacity, b.opacity)
      const alpha = silhouette
        ? 0.055
        : (intra ? (emphasized ? 0.85 : 0.56) : lobe ? 0.36 : 0.18) *
          visibility *
          (layout.preview ? 1.45 : a.site.relay || b.site.relay ? 0.62 : 1)
      const key = color + ',' + width + ',' + alpha
      const group = groups.get(key) ?? { color, width, alpha, edges: [] }
      group.edges.push({ a, b })
      groups.set(key, group)
    }
    return [...groups.values()]
  }
  const meshGroups = mesh(
    state.personalOnly && !layout.preview
      ? layout.personalMeshEdges
      : layout.meshEdges,
  )
  const silhouette = mesh(layout.meshEdges, true)
  const dots = new Map<string, typeof sites>()
  const hubs: typeof sites = []
  for (const m of sites) {
    if (!m.eligible && !(layout.preview && m.site.relay)) continue
    if (
      !m.site.relay &&
      (m.site.kind !== 'node' || m.accent || m.cited || m.featured)
    ) {
      hubs.push(m)
    } else {
      const key = m.color + m.opacity + !!m.site.personal + !!m.site.relay
      const group = dots.get(key)
      if (group) group.push(m)
      else dots.set(key, [m])
    }
  }
  return {
    sites,
    bySite,
    fibers,
    tracts,
    meshGroups,
    silhouette,
    dots,
    hubs,
    citations: sites
      .filter((m) => m.rank && m.eligible)
      .sort((a, b) => a.rank! - b.rank!),
  }
}
type Scene = ReturnType<typeof prepareScene>
type Mark = Scene['sites'][number]
type Box = { x: number; y: number; right: number; bottom: number; site?: Site }

export class CortexPainter {
  private theme: Theme = 'light'
  private get ink() {
    return palettes[this.theme]
  }
  private stars = new Map<string, HTMLCanvasElement>()
  private scene?: Scene
  private layout?: Layout
  private sceneKey = ''
  private staticKey = ''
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
    if (this.layout?.preview) return
    for (const m of this.scene?.citations ?? [])
      if (m.temporal > 0.35 && Math.hypot(x - m.badge.x, y - m.badge.y) <= 11)
        return m.site
    let closest: Site | undefined,
      best = Infinity
    for (const m of this.scene?.sites ?? []) {
      if (
        m.temporal <= 0.35 ||
        !m.eligible ||
        (!m.accent && m.nz < -0.1) ||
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
      const label = this.placedLabels.find(
        (b) =>
          b.site &&
          this.scene!.bySite.get(b.site)!.temporal > 0.35 &&
          x >= b.x + 3 &&
          x <= b.right - 3 &&
          y >= b.y + 2 &&
          y <= b.bottom - 2,
      )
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
    const cutoff =
      state.temporalCutoff === undefined ? state.year : state.temporalCutoff
    const staticKey = state.motion
      ? ''
      : [w, h, dpr, camera.yaw, camera.pitch, camera.zoom, cutoff].join('|')
    if (staticKey && this.staticKey === staticKey && !changed) return
    this.staticKey = staticKey

    const T = transform(camera, w, h)
    const back = 0.11 * clamp(1 - (camera.zoom - 1.12) / 0.6, 0.015, 1)
    const detail = clamp(camera.zoom - 1, 0, 1)
    for (const m of this.scene.sites) {
      const s = m.site,
        n = s.normal
      m.nz = T.sb * n[1] + T.cb * (T.sa * n[0] + T.ca * n[2])
      m.front = m.nz >= -0.06 ? 0.58 + 0.42 * clamp(m.nz, 0, 1) : back
      m.temporal = siteTemporal(m.timing, cutoff)
      T.project(s.p, 1, m.p)
      if (s.kind === 'node') {
        m.radius =
          (s.personal ? 2.2 + 0.6 * detail : 1.9 + 0.7 * detail) *
          (0.72 + 0.28 * m.temporal)
      } else if (s.relay) m.radius = 1.55
      else
        m.radius =
          s.level === 1
            ? 5
            : s.level === 2
              ? camera.zoom >= subtopicZoom
                ? 4.2
                : 3.1
              : 3.5
      if (w < 540 && !m.accent && !m.cited && !m.featured)
        m.radius *= s.kind === 'node' ? 0.76 : 0.87
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, w, h)
    if (state.personalOnly || cutoff != null)
      this.drawMesh(this.scene.silhouette, true, back)
    this.drawMesh(this.scene.meshGroups, false, back)
    this.drawFibers(T, this.scene, camera.zoom, back)
    this.drawSites(this.scene, state, camera.zoom, back)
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
        this.placedLabels.push({
          x: x - 4,
          y: 12,
          right: x + width + 4,
          bottom: 33,
        })
      })
    }
    this.drawCitations(T, this.scene, state)
    this.graphLabels(this.scene, state, camera.zoom, w, h)
    ctx.globalAlpha = 1
  }

  private drawMesh(
    groups: Scene['meshGroups'],
    silhouette: boolean,
    back: number,
  ) {
    const ctx = this.ctx
    type Edge = Scene['meshGroups'][number]['edges'][number]
    const bins: Edge[][] = Array.from({ length: 7 }, () => [])
    const trace = ({ a, b }: Edge) => {
      ctx.moveTo(a.p.x, a.p.y)
      ctx.lineTo(b.p.x, b.p.y)
    }
    for (const group of groups) {
      ctx.strokeStyle = group.color
      ctx.lineWidth = group.width
      for (const edge of group.edges) {
        const { a, b } = edge,
          temporal = silhouette ? 1 : Math.min(a.temporal, b.temporal)
        if (temporal <= 0.01) continue
        const front = Math.min(a.front, b.front)
        if (temporal < 1) {
          ctx.globalAlpha = group.alpha * front * temporal
          ctx.beginPath()
          trace(edge)
          ctx.stroke()
        } else bins[lightBin(front, back)].push(edge)
      }
      for (const [i, bin] of bins.entries()) {
        if (!bin.length) continue
        ctx.globalAlpha = group.alpha * binLight(i, back)
        ctx.beginPath()
        for (const edge of bin) trace(edge)
        ctx.stroke()
        bin.length = 0
      }
    }
  }

  private drawFibers(T: View, scene: Scene, zoom: number, back: number) {
    const ctx = this.ctx
    const bins: Scene['fibers'][] = Array.from({ length: 7 }, () => [])
    const trace = (f: Scene['fibers'][number]) => {
      const a = f.from.p,
        d = f.to.p
      const b = T.project(f.fiber.controls[1], 1, f.c1),
        c = T.project(f.fiber.controls[2], 1, f.c2)
      ctx.moveTo(a.x, a.y)
      ctx.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y)
    }
    for (const group of scene.tracts.values()) {
      const first = group[0]
      ctx.lineWidth = first.width
      ctx.strokeStyle =
        first.fiber.insight?.kind === 'bridge'
          ? gradient(
              ctx,
              first.from.p,
              first.to.p,
              first.from.color,
              first.to.color,
            )
          : first.color
      for (const f of group) {
        f.temporal = Math.min(f.from.temporal, f.to.temporal)
        if (f.temporal <= 0.01 || (f.detail && zoom < 1.22)) continue
        const front = Math.min(f.from.front, f.to.front)
        if (f.temporal < 1) {
          ctx.globalAlpha = f.alpha * front * f.temporal
          ctx.beginPath()
          trace(f)
          ctx.stroke()
        } else bins[lightBin(front, back)].push(f)
      }
      for (const [index, bin] of bins.entries()) {
        if (!bin.length) continue
        ctx.globalAlpha = first.alpha * binLight(index, back)
        ctx.beginPath()
        for (const f of bin) trace(f)
        ctx.stroke()
        bin.length = 0
      }
    }
  }

  private drawSites(
    scene: Scene,
    state: VisibleState,
    zoom: number,
    back: number,
  ) {
    const ctx = this.ctx
    const paint = (m: Mark) => {
      const solid = m.site.personal || m.site.relay
      ctx.lineWidth = solid ? 2 : 1.35
      ctx.fillStyle = solid ? m.color : this.ink.hollow
      ctx.strokeStyle = solid ? this.ink.hollow : m.color
      if (solid) ctx.stroke()
      ctx.fill()
      if (!solid) ctx.stroke()
    }
    const bins: Mark[][] = Array.from({ length: 7 }, () => [])
    for (const group of scene.dots.values()) {
      for (const m of group) {
        if (m.temporal <= 0.01) continue
        if (m.temporal < 1) {
          ctx.globalAlpha = Math.min(1, m.front * m.opacity) * m.temporal
          ctx.beginPath()
          circle(ctx, m.p.x, m.p.y, m.radius)
          paint(m)
        } else bins[lightBin(m.front, back)].push(m)
      }
      for (const [i, bin] of bins.entries()) {
        if (!bin.length) continue
        ctx.globalAlpha = Math.min(1, group[0].opacity * binLight(i, back))
        ctx.beginPath()
        for (const m of bin) circle(ctx, m.p.x, m.p.y, m.radius)
        paint(group[0])
        bin.length = 0
      }
    }
    for (const m of scene.hubs) {
      if (m.temporal <= 0.01) continue
      const { site, p, radius, color } = m
      ctx.globalAlpha =
        Math.min(1, (m.accent || m.cited ? 1 : m.front) * m.opacity) *
        m.temporal
      if (site.insight) {
        this.star(
          p.x,
          p.y,
          radius * (m.accent ? 8 : 6) + (state.boost ?? 0),
          color,
        )
        if (site.insight.adopted) {
          ctx.strokeStyle = color
          ctx.lineWidth = 1.3
          ctx.beginPath()
          ctx.moveTo(p.x - 2.4, p.y)
          ctx.lineTo(p.x - 0.6, p.y + 1.8)
          ctx.lineTo(p.x + 2.6, p.y - 1.9)
          ctx.stroke()
        }
        continue
      }
      ctx.beginPath()
      circle(ctx, p.x, p.y, radius)
      if (site.kind === 'node') {
        paint(m)
        continue
      }
      ctx.fillStyle = color
      ctx.strokeStyle = this.ink.hollow
      ctx.lineWidth = 2.4
      ctx.stroke()
      if (site.level === 1) {
        ctx.shadowBlur = 5
        ctx.shadowColor = color
      }
      ctx.fill()
      if (site.level === 1) ctx.shadowBlur = 0
      if (site.level === 1 || zoom >= subtopicZoom) {
        ctx.beginPath()
        circle(ctx, p.x, p.y, site.level === 1 ? 8.2 : 6.5)
        ctx.strokeStyle = color
        ctx.lineWidth = 1.3
        ctx.stroke()
      }
    }
  }

  private drawCitations(T: View, scene: Scene, state: VisibleState) {
    if (!scene.citations.length) return
    const marks = scene.citations.filter((m) => m.temporal > 0.01),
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
      const alpha = Math.min(m.temporal, prev.temporal)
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
      ctx.globalAlpha = 0.13 * alpha
      ctx.lineWidth = 4.6
      ctx.stroke()
      ctx.globalAlpha = 0.72 * alpha
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    for (const m of marks) {
      const { x, y } = m.badge,
        focused = state.activeHighlight?.focusedId === m.site.id
      ctx.fillStyle = this.ink.blue
      ctx.globalAlpha = (focused ? 0.27 : 0.16) * m.temporal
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
      ctx.globalAlpha = m.temporal
      ctx.beginPath()
      circle(ctx, x, y, 8.8)
      ctx.fillStyle =
        this.theme === 'dark'
          ? focused
            ? '#B5D5FF'
            : this.ink.blue
          : focused
            ? '#183B66'
            : '#1D4ED8'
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
  ) {
    const top = state.view === 'top'
    const overview = zoom < subtopicZoom
    const answerLimit = Math.round(clamp((zoom - answerZoom) / 0.75, 0, 1) * 38)
    const contextLimit = overview ? (w < 540 ? 7 : 11) : 34
    const candidates: { m: Mark; rank: number; size: number; alpha: number }[] =
      []
    for (const m of scene.sites) {
      const { site, p } = m
      if (
        !m.eligible ||
        m.temporal <= 0.01 ||
        p.x < 0 ||
        p.x > w ||
        p.y < 0 ||
        p.y > h
      )
        continue
      if (!m.accent && (!m.lit || !m.visible || m.nz < -0.1)) continue
      let rank: number,
        size: number,
        alpha = 1
      if (m.accent) {
        rank =
          site === state.hover
            ? 150
            : m.selected
              ? 140
              : 130 - (m.rank ?? 0) * 0.3
        size = 12.5
      } else if (site.kind === 'insight' && m.featured) {
        rank = 92
        size = 12.5
      } else if (site.kind === 'cluster' && site.level === 1) {
        rank = site.locus === 'brainstem' ? 89 : 84
        size = 13
        alpha = 0.96
      } else if (site.kind === 'cluster' && !overview) {
        rank = 63 + Math.min(10, Math.log2(1 + m.memberCount))
        size = 12
        alpha = clamp((zoom - 1.15) / 0.12, 0, 0.98)
      } else if (site.kind === 'node' && answerLimit > 0) {
        rank =
          (site.personal ? 40 : 20) +
          Math.min(15, Math.log1p(Math.max(0, site.votes ?? 0)))
        size = 10.5
        alpha = clamp((zoom - answerZoom) / 0.38, 0, 0.94)
      } else continue
      rank += p.z * 1.8 - Math.hypot(p.x / w - 0.5, p.y / h - 0.5)
      candidates.push({
        m,
        rank,
        size,
        alpha: alpha * m.temporal * (m.accent ? 1 : m.front),
      })
    }
    candidates.sort((a, b) => b.rank - a.rank)
    let answers = 0,
      contextLabels = 0
    for (const { m, size, alpha } of candidates) {
      if (
        !m.accent &&
        (m.site.kind === 'node'
          ? answers >= answerLimit
          : contextLabels >= contextLimit)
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
          m.accent,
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
    accented = false,
    site?: Site,
  ) {
    const ctx = this.ctx
    const weight = accented || size >= 12 ? 500 : 400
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
    const slots = accented
      ? 72
      : top && domain
        ? 32
        : site?.kind === 'cluster' || top || domain
          ? 8
          : 4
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
      if (accented) {
        x = clamp(x, padX + 3, w - padX - width - 3)
        y = clamp(y, padY + 3, h - padY - height - 3)
      }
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
        accented || size >= 12
          ? this.ink.title
          : overview
            ? this.ink.region
            : this.ink.caption
      ctx.fillText(text, x, y)
      return true
    }
    return false
  }
}
