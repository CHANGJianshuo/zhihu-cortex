import type { Kind, Source } from './types'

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
