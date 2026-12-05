import {
  surface,
  tissue,
  transform,
  clamp,
  type Camera,
  type Vec,
  type Projection,
} from './cortex-geometry'
import { curvePoint, makeLayout, type Site, type Lens } from './cortex-layout'

type Layout = ReturnType<typeof makeLayout>
interface Hit extends Projection {
  site: Site
  radius: number
}
type Paint = { z: number; paint: () => void }
interface VisibleState {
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
const BLUE = '#1772F6',
  RED = '#DC2626',
  INK = '#263646',
  TAU = 2 * Math.PI
const ring = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) => {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
}
const guides: Vec[][] = []
for (const side of [-1, 1]) {
  for (const u of [-0.68, -0.37, -0.06, 0.25, 0.56]) {
    guides.push(
      Array.from({ length: 66 }, (_, i) =>
        surface(u, 0.015 + (0.966 * i) / 65, side, 1.002),
      ),
    )
  }
  for (const v of [0.22, 0.52, 0.8]) {
    guides.push(
      Array.from({ length: 90 }, (_, i) =>
        surface(-0.949 + (1.898 * i) / 89, v, side, 1.002),
      ),
    )
  }
}
const anatomicalLabels = [
  { text: '额叶', en: 'Frontal lobe', p: surface(0.58, 0.32, 1) },
  { text: '顶叶', en: 'Parietal lobe', p: surface(-0.24, 0.14, -1) },
  { text: '颞叶', en: 'Temporal lobe', p: surface(0.17, 0.69, 1) },
  { text: '枕叶', en: 'Occipital lobe', p: surface(-0.78, 0.49, 1) },
]

export class CortexPainter {
  private matte = document.createElement('canvas')
  private base = document.createElement('canvas')
  // CPU-backed Skia avoids a separate GPU submission for every subpixel axon.
  private baseCtx = this.base.getContext('2d', {
    alpha: false,
    willReadFrequently: true,
  })!
  private baseKey = ''
  private lastLayout: Layout | null = null
  private damage: { x: number; y: number; size: number }[] = []
  private lastCamera: Camera | null = null
  private matteKey = ''
  private depth = new Float32Array(0)
  private image: ImageData | null = null
  private hits: Hit[] = []
  private labels: { x: number; y: number; w: number; h: number }[] = []
  constructor(private ctx: CanvasRenderingContext2D) {}
  pick(x: number, y: number, clusterOnly = false) {
    let closest: Hit | undefined,
      best = Infinity
    for (const h of this.hits) {
      if (clusterOnly && h.site.kind !== 'cluster') continue
      const d = Math.hypot(h.x - x, h.y - y),
        k = d / h.radius + (h.site.kind === 'node' ? 0.18 : 0)
      if (d <= h.radius && k < best) {
        best = k
        closest = h
      }
    }
    return closest?.site
  }
  draw(
    w: number,
    h: number,
    dpr: number,
    camera: Camera,
    layout: Layout,
    state: VisibleState,
  ) {
    const round = (n: number) => Math.round(n * 450)
    const cacheKey = [
      w,
      h,
      dpr,
      round(camera.yaw),
      round(camera.pitch),
      round(camera.zoom),
      state.lens,
      state.year,
      state.selectedId,
      state.winningId,
      state.focusId,
      state.shiftId,
      state.hover?.id,
      state.motion,
    ].join('|')
    const active = state.selectedId ? layout.byId.get(state.selectedId) : null
    const changed = this.baseKey !== cacheKey || this.lastLayout !== layout
    if (changed) {
      if (
        this.base.width !== this.ctx.canvas.width ||
        this.base.height !== this.ctx.canvas.height
      ) {
        this.base.width = this.ctx.canvas.width
        this.base.height = this.ctx.canvas.height
      }
      this.paintBase(w, h, dpr, camera, layout, state)
      this.baseKey = cacheKey
      this.lastLayout = layout
    } else if (!active?.insight || !state.motion) return
    const out = this.ctx
    out.setTransform(1, 0, 0, 1, 0, 0)
    if (changed) out.drawImage(this.base, 0, 0)
    else
      for (const rect of this.damage) {
        const x = Math.floor(rect.x * dpr),
          y = Math.floor(rect.y * dpr),
          size = Math.ceil(rect.size * dpr) + 2
        out.drawImage(this.base, x, y, size, size, x, y, size, size)
      }
    this.damage = []
    if (!state.motion || !active?.insight) return
    const T = transform(camera, w, h),
      insight = active.insight
    if (
      state.year != null &&
      !insight.sources.every((id) => {
        const s = layout.byId.get(id)
        return s?.year && s.year <= state.year!
      })
    )
      return
    out.setTransform(dpr, 0, 0, dpr, 0, 0)
    const boost = state.boost ?? 0
    for (const fiber of layout.fibers) {
      if (
        fiber.insight !== insight ||
        (insight.kind !== 'bridge' &&
          state.winningId &&
          fiber.to.id !== state.winningId)
      )
        continue
      const t = (state.time % 3100) / 3100
      const p = T.project(curvePoint(fiber.controls, t))
      this.damage.push({ x: p.x - 9, y: p.y - 9, size: 18 })
      out.fillStyle = BLUE
      out.globalAlpha = 0.13 + boost * 0.18
      ring(out, p.x, p.y, 4.4 + boost * 2.4)
      out.fill()
      out.globalAlpha = 0.9
      ring(out, p.x, p.y, 2.15 + boost * 0.7)
      out.fill()
      if (boost > 0) {
        const q = T.project(curvePoint(fiber.controls, 1 - boost))
        this.damage.push({ x: q.x - 4, y: q.y - 4, size: 8 })
        out.globalAlpha = boost
        ring(out, q.x, q.y, 2.1)
        out.fill()
      }
    }
    const beacon = T.project(active.p)
    this.damage.push({ x: beacon.x - 15, y: beacon.y - 15, size: 30 })
    out.lineWidth = 1.05
    out.strokeStyle = insight.adopted || insight.kind === 'bridge' ? BLUE : RED
    out.globalAlpha = 0.22 + boost * 0.33
    ring(
      out,
      beacon.x,
      beacon.y,
      8.4 + 1.1 * Math.sin(state.time * 0.0028) + boost * 3,
    )
    out.stroke()
    out.globalAlpha = 1
  }
  private paintBase(
    w: number,
    h: number,
    dpr: number,
    camera: Camera,
    layout: Layout,
    state: VisibleState,
  ) {
    const ctx = this.baseCtx
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    // A full-resolution compositing canvas keeps labels sharp. Tissue resolution is
    // independently bounded so a large Retina monitor does not stall the camera.
    const delta = this.lastCamera
      ? Math.max(
          Math.abs(camera.yaw - this.lastCamera.yaw),
          Math.abs(camera.pitch - this.lastCamera.pitch),
          Math.abs(camera.zoom - this.lastCamera.zoom),
        )
      : 0
    this.lastCamera = { ...camera }
    const interactive = delta > 0.0011
    const ratio = Math.min(
      dpr,
      interactive ? 0.9 : 1.45,
      (interactive ? 880 : 1280) / w,
      (interactive ? 710 : 960) / h,
    )
    const mw = Math.max(1, Math.round(w * ratio)),
      mh = Math.max(1, Math.round(h * ratio))
    const key = [
      mw,
      mh,
      interactive,
      camera.yaw.toFixed(3),
      camera.pitch.toFixed(3),
      camera.zoom.toFixed(3),
    ].join('/')
    if (this.matteKey !== key) {
      if (this.matte.width !== mw || this.matte.height !== mh || !this.image) {
        this.matte.width = mw
        this.matte.height = mh
        this.image = new ImageData(mw, mh)
        this.depth = new Float32Array(mw * mh)
      }
      tissue(mw, mh, camera, this.image.data, this.depth, interactive)
      this.matte.getContext('2d')!.putImageData(this.image, 0, 0)
      this.matteKey = key
    }
    ctx.drawImage(this.matte, 0, 0, w, h)
    const T = transform(camera, w, h),
      { project } = T
    const occluded = (p: Projection, tolerance: number) => {
      const x = Math.floor((p.x * mw) / w),
        y = Math.floor((p.y * mh) / h)
      return this.depth[y * mw + x] > p.z + tolerance
    }
    ctx.lineWidth = 0.5
    ctx.strokeStyle = '#435669'
    ctx.globalAlpha = 0.19
    for (const guide of guides) {
      ctx.beginPath()
      let started = false
      for (const point of guide) {
        const p = project(point)
        if (occluded(p, 0.035)) {
          started = false
          continue
        }
        if (started) ctx.lineTo(p.x, p.y)
        else ctx.moveTo(p.x, p.y)
        started = true
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    const active = state.selectedId ? layout.byId.get(state.selectedId) : null
    const selection = active?.insight
    const dataPoints = new Map<Site, Projection>(),
      paints: Paint[] = [],
      newHits: Hit[] = []
    const within = (s: Site) =>
      state.year == null ||
      s.kind !== 'node' ||
      (!!s.year && s.year <= state.year)
    const allowedSites = new Set<Site>()
    for (const s of layout.sites) {
      if (!within(s)) continue
      if (s.kind === 'node') {
        allowedSites.add(s)
        if (s.cluster) {
          allowedSites.add(s.cluster)
          if (s.cluster.cluster) allowedSites.add(s.cluster.cluster)
        }
      }
    }
    for (const s of layout.sites) {
      if (
        s.kind === 'insight' &&
        s.insight?.sources.every((id) => {
          const n = layout.byId.get(id)
          return n && allowedSites.has(n)
        })
      )
        allowedSites.add(s)
    }
    const lensSites = new Set<string>()
    for (const s of allowedSites)
      if (
        s.insight &&
        (state.lens === 'all' ||
          s.insight.kind === state.lens ||
          (state.lens === 'conflict' && s.insight.kind === 'live'))
      ) {
        lensSites.add(s.id)
        for (const id of s.insight.sources) {
          lensSites.add(id)
          const n = layout.byId.get(id)
          if (n?.cluster) lensSites.add(n.cluster.id)
        }
      }
    const show = (s: Site) => state.lens === 'all' || lensSites.has(s.id)
    const moved = (s: Site) => {
      let p = dataPoints.get(s)
      if (!p) {
        p = project(s.p)
        if (s.kind === 'node' && state.motion && !state.hover)
          p.y +=
            0.11 * Math.sin(state.time * 0.00083 + s.p[0] * 18 + s.p[2] * 11)
        dataPoints.set(s, p)
      }
      return p
    }
    for (const fiber of layout.fibers) {
      if (!allowedSites.has(fiber.from) || !allowedSites.has(fiber.to)) continue
      const ins = fiber.insight,
        chosen = !!ins && ins.id === state.selectedId
      const winner =
        chosen &&
        (ins?.kind === 'bridge' ||
          !state.winningId ||
          fiber.to.id === state.winningId)
      const match =
        state.lens === 'all' || (ins ? lensSites.has(ins.id) : show(fiber.from))
      const points = fiber.controls.map(project),
        a = moved(fiber.from),
        b = moved(fiber.to)
      const z = (a.z + b.z) / 2,
        fog = clamp(0.38 + 0.35 * z, 0.12, 0.88)
      const color = ins
        ? ins.kind === 'bridge' || ins.adopted || winner
          ? BLUE
          : chosen
            ? '#8897A8'
            : RED
        : '#52677f'
      const alpha = winner
        ? 0.92
        : ins
          ? match
            ? chosen
              ? 0.33
              : 0.21
            : 0.039
          : (occluded(a, 0.14) ? 0.058 : 0.13) * fog * (match ? 1 : 0.22)
      paints.push({
        z,
        paint: () => {
          ctx.globalAlpha = alpha
          ctx.strokeStyle = color
          ctx.lineWidth = winner
            ? 1.65
            : ins?.id === state.selectedId
              ? 1.05
              : 0.66
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          if (fiber.arc) {
            for (let i = 1; i < fiber.arc.length; i++) {
              const v = project(fiber.arc[i])
              ctx.lineTo(v.x, v.y)
            }
          } else
            ctx.bezierCurveTo(
              points[1].x,
              points[1].y,
              points[2].x,
              points[2].y,
              b.x,
              b.y,
            )
          ctx.stroke()
        },
      })
    }
    for (const s of allowedSites) {
      const p = moved(s),
        far = occluded(p, 0.2),
        matches = show(s)
      const focus = s.id === state.focusId,
        hover = state.hover === s,
        picked = s.id === state.shiftId
      const hot = s.id === state.selectedId || picked
      const winning = s.kind === 'node' && state.winningId === s.id
      const cited = selection?.sources.includes(s.id) ?? false
      const important = hot || focus || hover || cited
      const depth = clamp(0.52 + 0.3 * p.z, 0.14, 0.94)
      if (matches || important)
        newHits.push({
          ...p,
          site: s,
          radius:
            s.kind === 'node'
              ? important
                ? 10
                : 6
              : s.kind === 'insight'
                ? 12
                : 10,
        })
      paints.push({
        z: important ? p.z + 0.3 : p.z,
        paint: () => {
          const alpha = important
            ? 1
            : (matches ? 1 : 0.14) *
              (s.kind === 'node' && far ? 0.36 : 1) *
              depth
          ctx.globalAlpha = alpha
          const blue =
            winning ||
            s.insight?.kind === 'bridge' ||
            s.insight?.adopted ||
            picked
          const color = blue ? BLUE : s.kind === 'insight' ? RED : INK
          if (s.kind === 'node') {
            const r =
              (winning || focus || hover ? 2.9 : s.personal ? 1.55 : 1.24) *
              clamp(p.scale, 0.8, 1.2)
            ctx.fillStyle = winning ? BLUE : s.personal ? '#17283b' : '#f2f5f8'
            ctx.strokeStyle = s.personal ? INK : '#8194A8'
            ctx.lineWidth = 0.78
            ring(ctx, p.x, p.y, r)
            ctx.fill()
            if (!s.personal) ctx.stroke()
            if (important) {
              ctx.strokeStyle = winning ? BLUE : INK
              ring(ctx, p.x, p.y, r + 2.4)
              ctx.stroke()
            }
          } else {
            ctx.strokeStyle = color
            ctx.fillStyle = '#fff'
            ctx.lineWidth = hot ? 1.4 : 0.9
            const r =
              s.kind === 'insight'
                ? hot
                  ? 5.1
                  : 3.8
                : s.level === 1
                  ? 5.2
                  : 3.4
            ring(ctx, p.x, p.y, r)
            ctx.fill()
            ctx.stroke()
            ctx.fillStyle = color
            ring(ctx, p.x, p.y, r * 0.43)
            ctx.fill()
          }
        },
      })
    }
    paints.sort((a, b) => a.z - b.z)
    for (const item of paints) item.paint()
    this.hits = newHits
    ctx.globalAlpha = 1
    this.labels = []
    const label = (
      p: Projection,
      title: string,
      note?: string,
      accent = false,
      forcedSide?: number,
      offset = 0,
    ) => {
      const mobile = w < 530
      const short =
        title.length > (mobile ? 10 : 16)
          ? title.slice(0, mobile ? 9 : 15) + '…'
          : title
      ctx.font = '500 ' + (mobile ? 11 : 12) + 'px system-ui, sans-serif'
      const span = Math.max(
        ctx.measureText(short).width,
        note ? note.length * 5.0 : 0,
      )
      const dir = forcedSide ?? (p.x < w * 0.5 ? -1 : 1)
      const gap = mobile ? 15 : 32
      for (const step of [0, -19, 21, -39, 40]) {
        const x = clamp(
          p.x + gap * dir,
          w * 0.014 + (dir < 0 ? span : 0),
          w * 0.986 - (dir > 0 ? span : 0),
        )
        const y = clamp(p.y - 16 + step + offset, 21, h - 16)
        const box = {
          x: dir < 0 ? x - span : x,
          y: y - 13,
          w: span,
          h: note ? 29 : 18,
        }
        if (
          this.labels.some(
            (r) =>
              box.x < r.x + r.w + 4 &&
              box.x + box.w + 4 > r.x &&
              box.y < r.y + r.h + 3 &&
              box.y + box.h + 3 > r.y,
          )
        )
          continue
        this.labels.push(box)
        ctx.textAlign = dir < 0 ? 'right' : 'left'
        ctx.textBaseline = 'alphabetic'
        ctx.globalAlpha = 0.54
        ctx.lineWidth = 0.65
        ctx.strokeStyle = accent ? BLUE : '#718396'
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(x - dir * 7, y - 4)
        ctx.lineTo(x - dir * 2, y - 4)
        ctx.stroke()
        ctx.globalAlpha = 1
        ctx.lineWidth = 3.3
        ctx.lineJoin = 'round'
        ctx.strokeStyle = 'rgba(255,255,255,.93)'
        ctx.font = '500 ' + (mobile ? 11 : 12) + 'px system-ui, sans-serif'
        ctx.strokeText(short, x, y)
        ctx.fillStyle = accent ? '#0f5dbe' : '#37485a'
        ctx.fillText(short, x, y)
        if (note) {
          ctx.font = '9px ui-monospace, monospace'
          ctx.strokeText(note, x, y + 12)
          ctx.fillStyle = '#718092'
          ctx.fillText(note, x, y + 12)
        }
        return
      }
    }
    if (!layout.sites.length) {
      for (const [i, part] of anatomicalLabels.entries()) {
        const p = project(part.p)
        if (i > 1 && (occluded(p, 0.22) || w < 550)) continue
        label(p, part.text, part.en, false, undefined, i === 0 ? -12 : 0)
      }
    } else {
      const priority = [
        state.hover,
        state.shiftId ? layout.byId.get(state.shiftId) : null,
        active,
      ]
      for (const s of new Set(priority))
        if (s && allowedSites.has(s))
          label(moved(s), s.label, undefined, s === active)
      const clusters = [...allowedSites]
        .filter((s) => s.kind === 'cluster' && show(s))
        .sort((a, b) => moved(b).z - moved(a).z)
      for (const s of clusters.slice(0, w < 490 ? 2 : 5))
        label(moved(s), s.label)
    }
    ctx.globalAlpha = 1
  }
}
