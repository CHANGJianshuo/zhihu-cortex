'use client'

import { useEffect, useRef, useSyncExternalStore, type ReactNode, type PointerEvent } from 'react'
import { domainOf } from '../lib/domains'
import { sourceTime, type TimelineSeries } from '../lib/insight-lens'
import type { Source } from '../lib/types'

const basisLabels = { saved: '收藏年份', content: '内容年份' }

// Only the scrubber and the brain subscribe to fractions. The sidebar subscribes to whole years.
export function createYearCursor() {
  let value: number | null = null
  const listeners = new Set<() => void>()
  return {
    read: () => value,
    set(next: number | null) {
      if (next === value) return
      value = next
      listeners.forEach(listener => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export function TimelinePosition({ subscribe, read, children }: {
  subscribe: ReturnType<typeof createYearCursor>['subscribe']
  read: () => number | null
  children: (year: number | null) => ReactNode
}) {
  return children(useSyncExternalStore(subscribe, read, () => null))
}

export function TimelineBar({ series, year, onYear, onOpen }: {
  series: TimelineSeries | null
  year: number | null
  onYear: (year: number | null) => void
  onOpen: () => void
}) {
  const bar = useRef<HTMLElement>(null)
  const latest = useRef({ series, year, onYear })
  latest.current = { series, year, onYear }
  const hasDates = series !== null
  useEffect(() => {
    const element = bar.current
    if (!element) return
    function wheel(e: WheelEvent) {
      const state = latest.current
      const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (!state.series || !raw || e.ctrlKey) return
      e.preventDefault()
      const { minYear, maxYear } = state.series
      const end = maxYear + 0.999
      const px = raw * (e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 120 : 1)
      const step = Math.max(-1.25, Math.min(1.25, px * 0.0038 * Math.max(4, maxYear - minYear + 1)))
      const next = (state.year ?? end) + step
      state.year = step > 0 && next >= end ? null : Math.max(minYear, Math.min(next, end))
      state.onYear(state.year)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [hasDates])

  if (!series) return <p className="timeline-empty">暂无带日期的回答</p>
  const { basis, byYear, minYear, maxYear, dated } = series
  const end = maxYear + 0.999
  const span = maxYear - minYear
  const displayYear = year === null ? null : Math.min(maxYear, Math.floor(year))
  const progress = span && year !== null ? (year - minYear) / (end - minYear) : 1
  let cumulative = 0
  for (const [y, posts] of byYear) if (displayYear !== null && y <= displayYear) cumulative += posts.length
  const ticks = []
  for (let y = minYear + 1; y < maxYear; y++) {
    if (y % 5 === 0) ticks.push(<i key={y} className="scrubber-tick" style={{ left: 100 * (y - minYear) / (end - minYear) + '%' }} />)
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const ratio = span ? Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) : 1
    onYear(minYear + ratio * (span + 0.999))
  }
  return <section className="timeline-bar" ref={bar} aria-label="按年份回看">
    <span className="scrubber-bound">{minYear}</span>
    <div className="year-track" role="slider" tabIndex={0}
      aria-label={basis === 'saved' ? '收藏截止年份' : '内容截止年份'}
      aria-valuemin={minYear} aria-valuemax={end} aria-valuenow={year ?? end}
      aria-valuetext={displayYear === null ? '全部年份' : displayYear + ' 年'}
      onKeyDown={e => {
        let next: number | null
        switch (e.key) {
          case 'ArrowLeft': next = Math.max(minYear, (year ?? end) - 1); break
          case 'ArrowRight': next = Math.min(end, (year ?? end) + 1); break
          case 'Home': next = minYear; break
          case 'End': next = null; break
          default: return
        }
        e.preventDefault()
        onYear(next)
      }}
      onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); point(e) } }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e) }}>
      <span className="scrubber-fill" style={{ width: progress * 100 + '%' }} />
      {ticks}
      <span className="scrubber-thumb" style={{ left: progress * 100 + '%' }} />
    </div>
    <div className="scrubber-readout">
      {displayYear === null ? <>
        <span>{maxYear} · 全部</span><small>{dated.toLocaleString('zh-CN')} 篇</small>
      </> : <>
        <button title="在侧边栏查看当年列表" onClick={onOpen}>{displayYear} 年 · {cumulative.toLocaleString('zh-CN')} 篇</button>
        <button className="scrubber-reset" onClick={() => onYear(null)}>重置</button>
      </>}
    </div>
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
