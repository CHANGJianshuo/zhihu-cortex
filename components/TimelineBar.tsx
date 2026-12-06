'use client'
import { useMemo, type PointerEvent } from 'react'
import type { Source } from '../lib/types'
import { domainOf } from '../lib/domains'

export function savedYear(s: Source) {
  if (s.origin !== 'personal' || !s.saved || s.saved <= 0 || s.saved > Date.now() / 1000) return undefined
  return new Date(s.saved * 1000).getUTCFullYear()
}

export function TimelineBar({ sources, year, onYear, onOpen }: {
  sources: Source[]; year: number | null; onYear: (year: number | null) => void; onOpen: () => void
}) {
  const counts = useMemo(() => {
    const counts = new Map<number, number>()
    for (const s of sources) {
      const y = savedYear(s)
      if (y !== undefined) counts.set(y, (counts.get(y) ?? 0) + 1)
    }
    return counts
  }, [sources])
  if (!counts.size) return <p className="timeline-empty">暂无带收藏日期的回答</p>
  const end = new Date().getUTCFullYear(), start = Math.min(...counts.keys(), end)
  const years = Array.from({ length: end - start + 1 }, (_, i) => start + i)
  const cumulative = years.reduce((n, y) => n + (year === null || y <= year ? counts.get(y) ?? 0 : 0), 0)
  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
    onYear(start + Math.round(ratio * (end - start)))
  }
  return <section className="timeline-bar" aria-label="收藏时间轴">
    <button className="all-years" aria-pressed={year === null} onClick={() => onYear(null)}>全部年份</button>
    <div className="year-track" role="slider" tabIndex={0} aria-label="收藏截止年份"
      aria-valuemin={start} aria-valuemax={end} aria-valuenow={year ?? end} aria-valuetext={year === null ? '全部年份' : String(year)}
      onKeyDown={e => {
        const current = year ?? end
        const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: start, End: end }[e.key]
        if (next !== undefined) { e.preventDefault(); onYear(Math.min(end, Math.max(start, next))) }
      }}
      onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); point(e) } }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e) }}>
      {years.map((y, i) => {
        const count = counts.get(y) ?? 0
        const diameter = 4 + Math.min(7, Math.sqrt(count))
        return <span key={y} className={'year-tick' + (y === year ? ' selected' : '')}
          style={{left: 100 * i / Math.max(1, years.length - 1) + '%'}} title={y + ' 年 · ' + count + ' 篇'}>
          <i style={{width: diameter, height: diameter}} />
          {(y === start || y === end || i % Math.max(1, Math.ceil(years.length / 6)) === 0) && <small>{y}</small>}
        </span>
      })}
    </div>
    <div className="timeline-summary"><output>{year === null ? '有日期的收藏 ' + cumulative + ' 篇' :
      year + ' 年新增 ' + (counts.get(year) ?? 0) + ' 篇 · 累计 ' + cumulative + ' 篇'}</output>
      {year !== null && <button onClick={onOpen}>查看当年收藏</button>}</div>
  </section>
}

export function YearPanel({ year, sources, domain, onSelect }: {
  year: number; sources: Source[]; domain: (s: Source) => string; onSelect: (id: string) => void
}) {
  const posts = sources.filter(s => savedYear(s) === year).sort((a, b) => b.saved! - a.saved!)
  const counts = new Map<string, number>()
  for (const s of posts) counts.set(domain(s), (counts.get(domain(s)) ?? 0) + 1)
  return <section className="region-panel"><h2>{year} 年的收藏</h2>
    <p>{posts.length} 篇回答</p><div className="year-domains">{[...counts].sort((a,b) => b[1]-a[1]).slice(0,4)
      .map(([d,n]) => <span key={d}>{domainOf(d)?.name ?? d} · {n}</span>)}</div>
    {posts.map(s => <button className="region-source" key={s.id} onClick={() => onSelect(s.id)}>{s.title}</button>)}
  </section>
}
