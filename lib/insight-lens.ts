import type { Kind, Source, Insight } from './types'

export type Lens = 'all' | 'conflict' | 'detox' | 'bridge'

export const lensNames: Record<Lens, string> = {
  all: '脑区总览', conflict: '观点分歧', detox: '时效更新', bridge: '跨界关联',
}

export function matchesLens(lens: Lens, kind: Kind) {
  return (
    lens === 'all' || lens === kind || (lens === 'conflict' && kind === 'live')
  )
}

export type TimelineBasis = 'saved' | 'content'
export interface TimelineSeries {
  basis: TimelineBasis
  byYear: Map<number, Source[]>
  minYear: number
  maxYear: number
  dated: number
  undated: number
}

function validTime(seconds?: number) {
  return seconds !== undefined && seconds > 0 && seconds <= Date.now() / 1000 ? seconds : undefined
}

export function sourceTime(source: Source, basis: TimelineBasis) {
  if (basis === 'saved') return source.origin === 'personal' ? validTime(source.saved) : undefined
  return validTime(source.created) ?? validTime(source.edited) ?? validTime(source.saved)
}

export function sourceYear(source: Source, basis: TimelineBasis) {
  const time = sourceTime(source, basis)
  return time === undefined ? undefined : new Date(time * 1000).getUTCFullYear()
}

export function timelineBasis(sources: Source[]): TimelineBasis {
  const savedYears = new Set<number>()
  for (const source of sources) {
    const year = sourceYear(source, 'saved')
    if (year !== undefined) savedYears.add(year)
    if (savedYears.size >= 3) return 'saved'
  }
  return 'content'
}

export function timelineYears(sources: Source[], basis: TimelineBasis): TimelineSeries | null {
  const byYear = new Map<number, Source[]>()
  let dated = 0, undated = 0
  for (const source of sources) {
    if (basis === 'saved' && source.origin !== 'personal') continue
    const year = sourceYear(source, basis)
    if (year === undefined) {
      undated++
      continue
    }
    const bucket = byYear.get(year)
    if (bucket) bucket.push(source)
    else byYear.set(year, [source])
    dated++
  }
  if (!byYear.size) return null
  const years = [...byYear.keys()]
  return { basis, byYear, minYear: Math.min(...years), maxYear: Math.max(...years), dated, undated }
}

export function practicalConflict(i: Insight) {
  if (i.kind !== 'conflict' && i.kind !== 'live') return false
  if (!i.variables?.length || !i.verdicts?.length) return false
  const axes = [i.title, ...i.variables.flatMap(v => [v.label, ...v.options])].join(' ')
  if (/界定|立法|法理|定义|概念|制度|定性|本质|历史评价|学说|因果机制|史料|理论模型|(?:判定|认定|分类|划分|评价|法律|学术)标准/.test(axes))
    return false
  return /选择|取舍|还是|要不要|该不该|预算|资源|能力|风险|目标|投入|经验|时间|成本|优先|个人|处境|精力|适合|适用人群|动机|收入|期限|规模|人手|实践/.test(axes)
}
