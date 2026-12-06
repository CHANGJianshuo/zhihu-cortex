'use client'

import { useEffect, useMemo, useRef } from 'react'
import KanshanButton from './KanshanButton'
import type { Source } from '../lib/types'
import { domainOf, domainColor, type Theme } from '../lib/domains'
import { sourceTime, timelineBasis } from '../lib/insight-lens'

export type Period = { start: number; months: number }
type DatedPost = {
  domain: string
  hint: string
  source: Source
  time: number
  month: number
  at: number
}
const bound = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export function datedSources(
  sources: Source[],
  basis = timelineBasis(sources),
  domainFor = (s: Source) => s.region ?? s.cluster,
) {
  const events: DatedPost[] = []
  for (const source of sources) {
    const time = sourceTime(source, basis)
    if (!time) continue
    const date = new Date(time * 1000),
      yr = date.getUTCFullYear(),
      m = date.getUTCMonth()
    const month = yr * 12 + m
    const at = yr + (time * 1000 - Date.UTC(yr, 0)) / (Date.UTC(yr + 1, 0) - Date.UTC(yr, 0))
    events.push({
      domain: domainFor(source),
      hint: date.toISOString().slice(0, 10) + ' · ' + source.title,
      source,
      time,
      month,
      at,
    })
  }
  return events.sort((a, b) => a.time - b.time || a.source.id.localeCompare(b.source.id))
}
export function periodTitle(p: Period) {
  const year = Math.floor(p.start / 12),
    month = p.start % 12
  return p.months === 12
    ? year + ' 年'
    : p.months === 3
      ? year + ' 年第 ' + (month / 3 + 1) + ' 季度'
      : year + ' 年 ' + (month + 1) + ' 月'
}
export function PeriodPanel({
  theme = 'light',
  period,
  events,
  onPost,
  onAskPost,
  onAskPeriod,
  onLocate,
}: {
  theme?: Theme
  period: Period
  events: DatedPost[]
  onPost: (id: string) => void
  onAskPost: (s: Source) => void
  onAskPeriod: () => void
  onLocate: (id: string) => void
}) {
  const rows = events.filter(
    (e) => e.month >= period.start && e.month < period.start + period.months,
  )
  const counts = new Map<string, number>()
  for (const { domain: d } of rows) {
    counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1])
  return (
    <section className="period-panel">
      <h2>{periodTitle(period)} · 认知关注总结</h2>
      <p>
        这一时期有 {rows.length} 篇原帖
        {sorted.length
          ? '，最常关注「' + (domainOf(sorted[0][0])?.name ?? sorted[0][0]) + '」。'
          : '。'}
      </p>
      <div className="period-bar">
        {sorted.map(([d, n]) => (
          <i key={d} style={{ flex: n, background: domainColor(d, theme === 'dark') ?? '#8799AC' }} />
        ))}
      </div>
      <div className="period-domains">
        {sorted.map(([d, n]) => (
          <span key={d}>
            <i style={{ background: domainColor(d, theme === 'dark') }} />
            {domainOf(d)?.name ?? d} · {n}
          </span>
        ))}
      </div>
      <div className="period-actions">
        <KanshanButton period onClick={onAskPeriod} />
        {sorted.length > 0 && (
          <button className="btn" onClick={() => onLocate(sorted[0][0])}>
            在三维脑图中定位主要领域
          </button>
        )}
      </div>
      {rows.map(({ source: s, time }) => (
        <div className="period-post" key={s.id}>
          <time>{new Date(time * 1000).toISOString().slice(5, 10)}</time>
          <button onClick={() => onPost(s.id)}>{s.title}</button>
          <KanshanButton compact onClick={() => onAskPost(s)} />
        </div>
      ))}
    </section>
  )
}
type TimeNode = {
  key: string
  at: number
  stem: number
  radius: number
  title: string
  hint: string
  domain: string
  period?: Period
}
type Projected = { node: TimeNode; x: number; y: number }
type Box = { left: number; right: number; top: number; bottom: number }

const eventStems = [-36, 42, -74, 80, -112, 118, -148, 152]
const font = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
const riverInks = {
  light: {
    paper: '#FFFFFF', grid: 'rgba(226, 232, 240, 0.7)', axis: '#CBD5E1', year: '#475569',
    center: '#EBF3FF', blue: '#1772F6', guide: 'rgba(23, 114, 246, 0.28)',
    stem: 'rgba(23, 114, 246, 0.62)', node: '#1772F6', activeNode: '#1772F6',
    halo: 'rgba(255, 255, 255, 0.95)', text: '#334155',
  },
  dark: {
    paper: '#0D1117', grid: 'rgba(40, 50, 65, 0.65)', axis: '#2A3442', year: '#A6B5C6',
    center: 'rgba(23, 114, 246, 0.20)', blue: '#74ACFF', guide: 'rgba(96, 165, 250, 0.45)',
    stem: 'rgba(96, 165, 250, 0.68)', node: '#60A5FA', activeNode: '#93C5FD',
    halo: 'rgba(8, 12, 18, 0.94)', text: '#DCE6F2',
  },
}

function periodNodes(events: DatedPost[], months: 1 | 12) {
  const groups = new Map<number, { total: number; counts: Map<string, number> }>()
  let max = 1
  for (const e of events) {
    const start = e.month - (e.month % months)
    const group = groups.get(start) ?? {
      total: 0,
      counts: new Map<string, number>(),
    }
    const domain = e.domain
    group.counts.set(domain, (group.counts.get(domain) ?? 0) + 1)
    group.total++
    max = Math.max(max, group.total)
    groups.set(start, group)
  }
  return [...groups].map(([start, { total, counts }], i) => {
    const annual = months === 12
    const domain = [...counts].sort((a, b) => b[1] - a[1])[0][0]
    const date =
      String(Math.floor(start / 12)) +
      (annual ? '' : '-' + String((start % 12) + 1).padStart(2, '0'))
    const title = date + ' · ' + (domainOf(domain)?.name ?? domain) + ' (' + total + ' 篇)'
    const length = annual ? 30 + (total / max) * 98 : 32 + (i % 3) * 24 + (total / max) * 58
    return {
      key: (annual ? 'year-' : 'month-') + start,
      at: (start + months / 2) / 12,
      stem: (i % 2 ? 1 : -1) * length,
      radius: annual
        ? bound(4.5 + Math.sqrt(total) * 0.22, 5.5, 9.5)
        : bound(3.2 + Math.sqrt(total) * 0.32, 3.8, 6.5),
      title,
      hint: title,
      domain,
      period: { start, months },
    }
  })
}

function drawAxis(
  c: CanvasRenderingContext2D,
  w: number,
  h: number,
  axisY: number,
  center: number,
  ppy: number,
  min: number,
  max: number,
  ink: typeof riverInks.light,
): Box[] {
  const cx = w / 2
  const axisX = (year: number) => Math.round(cx + (year - center) * ppy) + 0.5
  c.fillStyle = ink.paper
  c.fillRect(0, 0, w, h)
  const first = Math.max(min, Math.floor(center - cx / ppy))
  const last = Math.min(max, Math.ceil(center + cx / ppy))
  c.textAlign = 'center'
  c.textBaseline = 'top'
  for (let year = first; year <= last; year++) {
    const xx = axisX(year)
    c.beginPath()
    c.moveTo(xx, 0)
    c.lineTo(xx, h)
    c.strokeStyle = ink.grid
    c.lineWidth = 1
    c.stroke()
    c.font = '500 11px ' + font
    c.fillStyle = ink.year
    if ((year - min) % Math.max(1, Math.ceil(37 / ppy)) === 0 && year < max)
      c.fillText(String(year), xx, axisY + 8)
    if (ppy < 210 || year === max) continue
    let tickEnd = xx + c.measureText(String(year)).width / 2
    for (let month = 2; month <= 12; month++) {
      const mx = axisX(year + (month - 1) / 12)
      if (mx < 0 || mx > w) continue
      c.beginPath()
      c.moveTo(mx, axisY - 4)
      c.lineTo(mx, axisY + 4)
      c.strokeStyle = 'rgba(148, 163, 184, 0.5)'
      c.stroke()
      if (ppy < 300 || (ppy < 520 && month % 3)) continue
      const label = String(month).padStart(2, '0') + '月'
      c.font = '400 10px ' + font
      const half = c.measureText(label).width / 2
      if (mx - half < tickEnd + 8 || mx + half > xx + ppy - 21) continue
      c.fillStyle = '#94A3B8'
      c.fillText(label, mx, axisY + 9)
      tickEnd = mx + half
    }
  }
  c.beginPath()
  c.moveTo(0, axisY + 0.5)
  c.lineTo(w, axisY + 0.5)
  c.strokeStyle = ink.axis
  c.lineWidth = 1
  c.stroke()
  c.setLineDash([4, 4])
  c.beginPath()
  c.moveTo(Math.round(cx) + 0.5, 26)
  c.lineTo(Math.round(cx) + 0.5, h - 8)
  c.strokeStyle = ink.guide
  c.stroke()
  c.setLineDash([])
  const year = Math.floor(center)
  const month = Math.floor((center - year) * 12) + 1
  const caption = '中心定位 ' + year + (ppy < 190 ? '' : '.' + String(month).padStart(2, '0'))
  c.font = '500 10px ' + font
  const half = c.measureText(caption).width / 2 + 7
  c.beginPath()
  c.roundRect(cx - half, 8, 2 * half, 17, 8)
  c.fillStyle = ink.center
  c.fill()
  c.textBaseline = 'middle'
  c.fillStyle = ink.blue
  c.fillText(caption, cx, 16.5)
  return [
    { left: 0, right: w, top: axisY - 4, bottom: axisY + 22 },
    { left: cx - half - 2, right: cx + half + 2, top: 6, bottom: 27 },
  ]
}

export default function TimelineRiver({
  theme = 'light',
  events,
  onPeriod,
  onPost,
  selected,
}: {
  theme?: Theme
  events: DatedPost[]
  onPeriod: (p: Period) => void
  onPost: (id: string) => void
  selected: string | null
}) {
  const element = useRef<HTMLCanvasElement>(null)
  const controls = useRef<(factor: number) => void>(() => {})
  const goToYear = useRef<(year: number) => void>(() => {})
  const callbacks = useRef({ onPeriod, onPost, selected, theme })
  callbacks.current = { onPeriod, onPost, selected, theme }
  const data = useMemo(
    () => ({
      years: periodNodes(events, 12),
      months: periodNodes(events, 1),
      posts: events.map(
        ({ source, at, hint, domain }, i): TimeNode => ({
          key: source.id,
          at,
          hint,
          title: source.title,
          domain,
          radius: (source.votes ?? 0) > 5000 ? 4.4 : 3.4,
          stem: eventStems[i % eventStems.length],
        }),
      ),
    }),
    [events],
  )

  useEffect(() => {
    const canvas = element.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !data.posts.length) return
    const c = context
    const min = Math.floor(data.posts[0].at),
      max = Math.floor(data.posts[data.posts.length - 1].at) + 1
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const lastAnchorMap = new Map<string, number>()
    let w = 0,
      h = 0,
      ppy = 115,
      target = ppy,
      center = (min + max) / 2
    let anchor = center,
      anchorPixel = 0,
      velocity = 0,
      frame = 0,
      last = 0
    let hover: string | null = null,
      locked: string | null = null,
      reported: string | null = null
    let lastReport = -Infinity
    let previousSelection = callbacks.current.selected
    let previousFrame = '',
      revision = 0
    let pendingReport = false
    let visible: Projected[] = []
    let drag: {
      id: number
      node?: TimeNode
      x: number
      y: number
      time: number
      moved: number
    } | null = null

    function inspect(node: TimeNode) {
      reported = node.key
      if (node.period) callbacks.current.onPeriod(node.period)
      else callbacks.current.onPost(node.key)
    }
    function unlock() {
      locked = null
      hover = null
      velocity = 0
      revision++
    }
    function zoom(factor: number, x = w / 2) {
      unlock()
      anchor = center + (x - w / 2) / ppy
      anchorPixel = x
      if (factor) target = bound(target * factor, Math.min(65, (w - 30) / (max - min)), 4800)
      else {
        target = bound((w - 30) / (max - min), 1, 185)
        center = anchor = (min + max) / 2
        anchorPixel = w / 2
      }
    }
    controls.current = zoom
    goToYear.current = (year) => {
      unlock()
      center = anchor = year + 0.5
      anchorPixel = w / 2
      target = ppy = 170
      const node = data.years.find((n) => n.period.start === year * 12)
      if (node) {
        locked = node.key
        inspect(node)
      }
    }
    function resize() {
      const box = canvas!.getBoundingClientRect()
      const initial = !w
      w = box.width
      h = box.height
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas!.width = Math.round(w * dpr)
      canvas!.height = Math.round(h * dpr)
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (initial) {
        zoom(0)
        ppy = target
      } else {
        anchorPixel = w / 2
        anchor = center
      }
      revision++
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()

    function draw(time: number) {
      frame = requestAnimationFrame(draw)
      if (document.hidden || !w || !h) return
      const dt = bound((time - last) / 1000, 0, 0.06)
      last = time
      if (target !== ppy) {
        ppy += (target - ppy) * (motion.matches ? 1 : 1 - Math.exp(-14 * dt))
        if (Math.abs(target - ppy) < 0.05) ppy = target
        center = anchor - (anchorPixel - w / 2) / ppy
      } else if (!drag && Math.abs(velocity) > 0.0001) {
        center += velocity * dt
        velocity *= Math.exp(-6 * dt)
      }
      center = bound(center, min, max - 1 / 365)
      const selection = callbacks.current.selected
      if (selection !== previousSelection) {
        if (selection && selection !== reported && data.posts.some((n) => n.key === selection))
          locked = selection
        previousSelection = selection
      }
      const annual = ppy < 190,
        single = ppy >= 760
      const axisY = Math.round(h * 0.52),
        cx = w / 2
      const nodes = single ? data.posts : annual ? data.years : data.months
      const { theme } = callbacks.current
      const ink = riverInks[theme]
      const stamp = [theme, center, ppy, revision, hover, locked].join('|')
      if ((single || motion.matches) && stamp === previousFrame && !pendingReport) return
      previousFrame = stamp
      visible = []
      let nearest: Projected | undefined
      for (const [i, node] of nodes.entries()) {
        const x = cx + (node.at - center) * ppy
        if (x < -node.radius || x > w + node.radius) continue
        const breath =
          single || motion.matches || drag?.node?.key === node.key
            ? 0
            : annual
              ? 3 * Math.sin(time * 0.00125 + i * 1.7)
              : 1.6 * Math.sin(time * 0.001 + i * 1.9)
        const y = bound(axisY + node.stem + breath, 33, Math.max(33, h - 17))
        const point = { node, x, y }
        visible.push(point)
        if (x >= 0 && x <= w && (!nearest || Math.abs(x - cx) < Math.abs(nearest.x - cx)))
          nearest = point
      }
      const focus = locked ?? nearest?.node.key
      const months = annual ? 12 : 1
      const start = Math.floor((center * 12) / months) * months
      const calendarKey = (annual ? 'year-' : 'month-') + start
      const centeredPost = single ? nearest?.node : undefined
      pendingReport = !locked && (centeredPost?.key ?? calendarKey) !== reported
      if (pendingReport && time - lastReport >= 90) {
        pendingReport = false
        lastReport = time
        if (centeredPost) inspect(centeredPost)
        else {
          reported = calendarKey
          callbacks.current.onPeriod({ start, months })
        }
      }
      const occupied = drawAxis(c, w, h, axisY, center, ppy, min, max, ink)
      const priority = (p: Projected) => (p.node.key === hover ? 3 : p.node.key === focus ? 2 : 1)
      const ordered = [...visible].sort(
        (a, b) => priority(b) - priority(a) || b.node.radius - a.node.radius,
      )
      for (const p of visible) {
        const active = priority(p) >= 2
        c.beginPath()
        c.moveTo(p.x, axisY)
        c.lineTo(p.x, p.y)
        c.lineWidth = active ? 1.25 : 0.8
        c.strokeStyle = active ? ink.stem : 'rgba(148, 163, 184, 0.34)'
        c.stroke()
        occupied.push({
          left: p.x - 1,
          right: p.x + 1,
          top: Math.min(p.y, axisY),
          bottom: Math.max(p.y, axisY),
        })
      }
      for (let i = ordered.length - 1; i >= 0; i--) {
        const { node, x, y } = ordered[i]
        const active = node.key === focus || node.key === hover
        c.beginPath()
        c.arc(x, y, node.radius, 0, 2 * Math.PI)
        c.fillStyle = active ? ink.activeNode : (domainColor(node.domain, theme === 'dark') ?? ink.node)
        c.fill()
        if (active) {
          c.beginPath()
          c.arc(x, y, node.radius + 3, 0, 2 * Math.PI)
          c.strokeStyle = ink.guide
          c.lineWidth = 1.5
          c.stroke()
        }
        const r = node.radius + (active ? 4 : 1)
        occupied.push({ left: x - r, right: x + r, top: y - r, bottom: y + r })
      }
      c.textBaseline = 'middle'
      c.textAlign = 'left'
      for (const { node, x, y } of ordered) {
        const active = node.key === focus || node.key === hover
        if (single && !active && hover) continue
        c.font = (active ? '600 11.5px ' : '400 10.5px ') + font
        const gap = node.radius + (active ? 9 : 6)
        const lastSlot = lastAnchorMap.get(node.key) ?? 0
        const limits = single && active ? [26, 16, 10, 6] : [14]
        lengths: for (const limit of limits) {
          const text =
            single && node.title.length > limit ? node.title.slice(0, limit - 1) + '…' : node.title
          const width = c.measureText(text).width
          const slots = [
            [x + gap, y],
            [x - width / 2, y + (y < axisY ? -1 : 1) * (gap + 8)],
            [x - width - gap, y],
          ]
          for (const slot of [lastSlot, ...[0, 1, 2].filter((i) => i !== lastSlot)]) {
            const [lx, ly] = slots[slot]
            const box = {
              left: lx - 3,
              right: lx + width + 3,
              top: ly - 9,
              bottom: ly + 9,
            }
            if (
              box.left < 3 ||
              box.right > w - 3 ||
              box.top < 3 ||
              box.bottom > h - 3 ||
              occupied.some(
                (b) =>
                  box.left < b.right &&
                  box.right > b.left &&
                  box.top < b.bottom &&
                  box.bottom > b.top,
              )
            )
              continue
            occupied.push(box)
            lastAnchorMap.set(node.key, slot)
            c.lineWidth = 3
            c.lineJoin = 'round'
            c.strokeStyle = ink.halo
            c.strokeText(text, lx, ly)
            c.fillStyle = active ? ink.blue : ink.text
            c.fillText(text, lx, ly)
            break lengths
          }
        }
      }
    }
    function hit(x: number, y: number) {
      let nearest: Projected | undefined,
        distance = Infinity
      for (const p of visible) {
        const d = Math.hypot(p.x - x, p.y - y)
        if (d < distance && d <= p.node.radius + 6) {
          nearest = p
          distance = d
        }
      }
      return nearest
    }
    const xy = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect()
      return [e.clientX - box.left, e.clientY - box.top]
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      zoom(
        Math.exp(-bound(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -420, 420) * 0.002),
        e.clientX - canvas.getBoundingClientRect().left,
      )
    }
    const down = (e: PointerEvent) => {
      if (e.button || !e.isPrimary) return
      const [x, y] = xy(e)
      const node = hit(x, y)?.node
      if (!node) unlock()
      drag = { id: e.pointerId, node, x, y, time: e.timeStamp, moved: 0 }
      target = ppy
      velocity = 0
      canvas.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      const [x, y] = xy(e)
      if (!drag) {
        const p = hit(x, y)
        hover = p?.node.key ?? null
        canvas.title = p?.node.hint ?? ''
        canvas.style.cursor = p ? 'pointer' : 'grab'
        return
      }
      if (drag.id !== e.pointerId) return
      const dx = x - drag.x,
        dy = y - drag.y
      drag.moved += Math.hypot(dx, dy)
      if (drag.moved >= 4) {
        locked = null
        center = bound(center - dx / ppy, min, max)
        velocity = ((-dx / ppy) * 1000) / Math.max(12, e.timeStamp - drag.time)
      }
      drag.x = x
      drag.y = y
      drag.time = e.timeStamp
    }
    const up = (e: PointerEvent) => {
      if (drag?.id !== e.pointerId) return
      if (drag.node && drag.moved < 4) {
        locked = drag.node.key
        center = bound(drag.node.at, min, max)
        inspect(drag.node)
      }
      if (motion.matches || drag.moved < 4 || e.timeStamp - drag.time > 100) velocity = 0
      drag = null
    }
    const cancel = () => {
      drag = null
      velocity = 0
      hover = null
    }
    const leave = () => {
      hover = null
      canvas.title = ''
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=') zoom(1.7)
      else if (e.key === '-') zoom(1 / 1.7)
      else if (e.key === 'Home') zoom(0)
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        unlock()
        center += (((e.key === 'ArrowRight' ? 1 : -1) * w) / ppy) * 0.25
        target = ppy
      } else return
      e.preventDefault()
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('keydown', key)
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('keydown', key)
    }
  }, [data])
  if (!events.length) return <div className="empty-state">当前范围内还没有带日期的原帖。</div>
  return (
    <div className="river">
      <canvas ref={element} tabIndex={0} aria-label="收藏总时间轴，方向键平移，加减键缩放" />
      <div className="river-tools">
        <span>滚轮缩放年 / 月 / 单篇 · 拖拽漫游</span>
        <button aria-label="缩小时间轴" onClick={() => controls.current(1 / 1.8)}>
          −
        </button>
        <button aria-label="放大时间轴" onClick={() => controls.current(1.8)}>
          ＋
        </button>
        <button onClick={() => controls.current(0)} aria-label="重置全局时间轴">
          全局
        </button>
        <select
          aria-label="按年份查看原帖"
          value=""
          onChange={(e) => {
            const start = Number(e.target.value)
            goToYear.current(start / 12)
          }}
        >
          <option value="" disabled>
            跳至年份
          </option>
          {data.years.map(({ period }) => (
            <option key={period.start} value={period.start}>
              {period.start / 12} 年
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
