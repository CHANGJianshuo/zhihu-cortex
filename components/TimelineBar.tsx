'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { domainOf } from '../lib/domains'
import { sourceTime, type TimelineSeries } from '../lib/insight-lens'
import type { Source } from '../lib/types'

const basisLabels = { saved: '收藏年份', content: '内容年份' }

export function TimelineBar({ series, year, onYear, onOpen }: {
  series: TimelineSeries | null
  year: number | null
  onYear: (year: number | null) => void
  onOpen: () => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const latest = useRef({ series, year, onYear })
  latest.current = { series, year, onYear }
  const [width, setWidth] = useState(0)
  const hasDates = series !== null
  useEffect(() => {
    if (!track.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(track.current)
    return () => observer.disconnect()
  }, [hasDates])
  useEffect(() => {
    const element = bar.current
    if (!element) return
    let previous = -Infinity, remainder = 0
    function wheel(e: WheelEvent) {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      const state = latest.current
      if (!state.series || !delta || e.ctrlKey) return
      e.preventDefault()
      const direction = Math.sign(delta)
      const fresh = e.timeStamp - previous > 140 || remainder * delta < 0
      previous = e.timeStamp
      remainder = fresh ? 0 : remainder + delta * (e.deltaMode ? 32 : 1)
      if (!fresh && Math.abs(remainder) < 32) return
      remainder = 0
      const { minYear, maxYear } = state.series
      const next = Math.max(minYear, (state.year ?? maxYear + 1) + direction)
      state.year = next > maxYear ? null : next
      state.onYear(state.year)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [hasDates])

  if (!series) return <p className="timeline-empty">暂无带日期的回答</p>
  const { basis, byYear, minYear, maxYear, dated, undated } = series
  const span = maxYear - minYear
  const years = Array.from({ length: span + 1 }, (_, i) => minYear + i)
  const labelStep = Math.max(1, Math.ceil(span * 36 / (width || 240)))
  const cumulative = years.reduce((n, y) => n + (year === null || y <= year ? byYear.get(y)?.length ?? 0 : 0), 0)
  const yearCount = year === null ? 0 : byYear.get(year)?.length ?? 0
  const total = dated.toLocaleString('zh-CN')
  const summary = year === null
    ? (undated ? total + ' 篇有日期' : '共 ' + total + ' 篇')
    : year + (basis === 'saved' ? ' 年新增 ' : ' 年 ') + yearCount + ' 篇 · 累计 ' + cumulative + ' 篇'

  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
    onYear(minYear + Math.round(ratio * span))
  }

  return <section className="timeline-bar" ref={bar} aria-label="按年份回看">
    <button className="all-years" aria-pressed={year === null} onClick={() => onYear(null)}>全部年份</button>
    <div ref={track} className="year-track" data-single={span === 0 || undefined}
      role="slider" tabIndex={0} aria-label={basis === 'saved' ? '收藏截止年份' : '内容截止年份'}
      aria-valuemin={minYear} aria-valuemax={maxYear} aria-valuenow={year ?? maxYear}
      aria-valuetext={year === null ? '全部年份' : String(year)}
      onKeyDown={e => {
        const current = year ?? maxYear
        const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: minYear, End: maxYear }[e.key]
        if (next !== undefined) { e.preventDefault(); onYear(Math.min(maxYear, Math.max(minYear, next))) }
      }}
      onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); point(e) } }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e) }}>
      {years.map((y, i) => {
        const count = byYear.get(y)?.length ?? 0
        const diameter = 4 + Math.min(7, Math.sqrt(count))
        const label = i === 0 || i === span || (i % labelStep === 0 && span - i >= labelStep)
        return <span key={y} className={'year-tick' + (y === year ? ' selected' : '')}
          style={{ left: (span ? 100 * i / span : 50) + '%' }} title={y + ' 年 · ' + count + ' 篇'}>
          <i style={{ width: diameter, height: diameter }} />
          {label && <small>{y}</small>}
        </span>
      })}
    </div>
    <div className="timeline-summary"><output>{basisLabels[basis]} · {summary}</output>
      {year !== null && <button onClick={onOpen}>{basis === 'saved' ? '查看当年收藏' : '查看当年回答'}</button>}
      <small>点击 / 拖拽 / 滚轮切换年份</small></div>
  </section>
}

export function YearPanel({ year, series, domain, onSelect }: {
  year: number
  series: TimelineSeries
  domain: (s: Source) => string
  onSelect: (id: string) => void
}) {
  const posts = [...(series.byYear.get(year) ?? [])]
    .sort((a, b) => sourceTime(b, series.basis)! - sourceTime(a, series.basis)!)
  const counts = new Map<string, number>()
  for (const s of posts) {
    const region = domain(s)
    counts.set(region, (counts.get(region) ?? 0) + 1)
  }
  return <section className="region-panel"><h2>{year} 年的{series.basis === 'saved' ? '收藏' : '回答'}</h2>
    <p>{basisLabels[series.basis]} · {posts.length} 篇回答</p>
    <div className="year-domains">{[...counts].sort((a, b) => b[1] - a[1]).slice(0, 4)
      .map(([d, n]) => <span key={d}>{domainOf(d)?.name ?? d} · {n}</span>)}</div>
    {posts.map(s => <button className="region-source" key={s.id} onClick={() => onSelect(s.id)}>{s.title}</button>)}
  </section>
}
