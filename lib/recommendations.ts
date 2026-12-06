import { affinity } from './affinity'
import type { Insight, Source } from './types'

type Context = Insight | Source
export interface Recommendation {
  source: Source
  reason: string
  tone: 'saved' | 'recent' | 'neutral'
}

function titleKey(title: string) {
  return title
    .replace(/\s*[-–—|]\s*知乎\s*$/, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
}

function postKey(source: Source) {
  try {
    const url = new URL(source.url)
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      !/(^|\.)zhihu\.com$/i.test(url.hostname)
    )
      return ''
    // Zhihu exposes both /answer/ID and /question/ID/answer/ID for the same post.
    const answer = url.pathname.match(/\/answer\/(\d+)\/?$/)
    return answer
      ? 'answer/' + answer[1]
      : url.hostname + url.pathname.replace(/\/$/, '')
  } catch {
    return ''
  }
}

export function relatedPosts(
  context: Context,
  sources: Source[],
  personalOnly: boolean,
): Recommendation[] {
  const insight = 'sources' in context ? context : undefined
  const anchors =
    'sources' in context
      ? sources.filter((s) => context.sources.includes(s.id))
      : [context]
  if (!anchors.length) return []
  const kind = insight?.kind
  const seenIds = new Set(anchors.map((s) => s.id))
  const seenTitles = new Set(anchors.map((s) => titleKey(s.title)))
  const seenUrls = new Set(anchors.map(postKey))
  const now = Date.now() / 1000
  const recentFrom = now - 90 * 86400

  const candidates: (Recommendation & {
    title: string
    url: string
    score: number
    group: string
  })[] = []
  for (const source of sources) {
    const saved = source.origin === 'personal'
    if (
      (personalOnly && !saved) ||
      seenIds.has(source.id) ||
      !source.text?.trim()
    )
      continue
    const title = titleKey(source.title)
    if (!title || seenTitles.has(title)) continue
    const body = source.text.slice(0, 180)
    const subject = source.title.replace(/\s*[-–—|]\s*知乎\s*$/, '')
    const topicAffinity = affinity(context.title, subject + ' ' + body)
    let relevance = 0
    for (const anchor of anchors) {
      if (kind === 'bridge' && source.side !== anchor.side) continue
      const cluster = source.cluster === anchor.cluster
      const region = source.region && source.region === anchor.region
      const titles = affinity(titleKey(anchor.title), title)
      const quote =
        insight?.quotes[insight.sources.indexOf(anchor.id)] ?? anchor.title
      const cross = Math.max(
        affinity(quote, body),
        affinity(anchor.title, body),
        affinity(subject, anchor.text.slice(0, 180)),
      )
      const excerpts = affinity(anchor.text.slice(0, 180), body)
      if (
        !cluster &&
        Math.max(titles, topicAffinity, excerpts, cross) <
          (region ? 0.09 : 0.16)
      )
        continue
      relevance = Math.max(
        relevance,
        1.25 * Number(cluster) +
          0.45 * Number(!!region) +
          7 * titles +
          4 * cross +
          6 * topicAffinity +
          5 * excerpts,
      )
    }
    if (!relevance) continue
    const url = postKey(source)
    if (!url || seenUrls.has(url)) continue
    const recent =
      !!source.created && source.created >= recentFrom && source.created <= now
    const votes = Math.max(0, source.votes ?? 0)
    const score =
      relevance +
      Math.min(10, Math.log1p(votes)) * 0.085 +
      Number(!!source.author) * 0.18 +
      (recent ? (kind === 'detox' ? 2.6 : 0.4) : 0)
    const group = saved ? 'saved' : recent ? 'recent' : 'other'
    const reason = saved ? '我的相关收藏' : recent ? '近期新讨论' : votes >= 100 ? '同话题高赞视角' : '同话题讨论'
    const tone: Recommendation['tone'] = saved ? 'saved' : recent ? 'recent' : 'neutral'
    candidates.push({ source, title, url, score, group, reason, tone })
  }
  candidates.sort(
    (a, b) => b.score - a.score || a.source.id.localeCompare(b.source.id),
  )
  const groups = kind === 'detox' ? ['recent', 'saved', 'other'] : ['saved', 'other', 'recent']
  const queues = new Map(
    groups.map((group) => [group, candidates.filter((c) => c.group === group)]),
  )
  const limit = 6
  const selected: Recommendation[] = []
  let added: boolean
  do {
    added = false
    for (const group of groups) {
      const queue = queues.get(group)!
      let next
      while ((next = queue.shift())) {
        if (
          seenUrls.has(next.url) ||
          seenTitles.has(next.title) ||
          seenIds.has(next.source.id)
        )
          continue
        seenUrls.add(next.url)
        seenTitles.add(next.title)
        seenIds.add(next.source.id)
        selected.push({
          source: next.source,
          reason: next.reason,
          tone: next.tone,
        })
        added = true
        break
      }
      if (selected.length === limit) return selected
    }
  } while (added)
  return selected
}
