import type { Kind, Source, Insight } from './types'

export type Lens = 'all' | 'conflict' | 'detox' | 'bridge'

export function matchesLens(lens: Lens, kind: Kind) {
  return (
    lens === 'all' || lens === kind || (lens === 'conflict' && kind === 'live')
  )
}

export function sourceYear(source: Source) {
  const time =
    source.saved && source.saved <= Date.now() / 1000
      ? source.saved
      : (source.created ?? source.edited)
  return time ? new Date(time * 1000).getUTCFullYear() : undefined
}

export function practicalConflict(i: Insight) {
  if (i.kind !== 'conflict' && i.kind !== 'live') return false
  if (!i.variables?.length || !i.verdicts?.length) return false
  const axes = [i.title, ...i.variables.flatMap(v => [v.label, ...v.options])].join(' ')
  if (/界定|立法|法理|定义|概念|制度|定性|本质|历史评价|学说|因果机制|史料|理论模型|(?:判定|认定|分类|划分|评价|法律|学术)标准/.test(axes))
    return false
  return /选择|取舍|还是|要不要|该不该|预算|资源|能力|风险|目标|投入|经验|时间|成本|优先|个人|处境|精力|适合|适用人群|动机|收入|期限|规模|人手|实践/.test(axes)
}
