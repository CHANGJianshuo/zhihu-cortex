import { affinity, grams } from './affinity'
import { classify, domainOf } from './domains'
import type { Graph, Source, BrainHighlight } from './types'

// Reuse corpus frequencies while typing and across follow-ups on the same graph.
const frequencies = new WeakMap<Source[], Map<string, number>>()
function documentFrequencies(sources: Source[]) {
  let counts = frequencies.get(sources)
  if (counts) return counts
  counts = new Map()
  for (const s of sources)
    for (const term of grams(s.title + ' ' + s.text.slice(0, 380)))
      counts.set(term, (counts.get(term) ?? 0) + 1)
  frequencies.set(sources, counts)
  return counts
}
export function retrievalQuery(question: string, previous = '', topic = '') {
  if (topic) return question.includes(topic) ? question : topic + ' ' + question
  const followUp = /这篇|这个|刚才|上面|上文|上述|提到|继续|这两|这几|这[些种]|第一步|先试哪一步|展开|第\s*[一二三四五六七八九十0-9]+\s*点|那我|精力有限|提前避开|还有哪些/.test(question)
  return previous && followUp ? previous + ' ' + question : question
}

export function advisorSources(
  graph: Graph,
  question: string,
  focusId?: string | null,
  previous = '',
  anchorIds: string[] = [],
  contextLabel = '',
  liveIds?: ReadonlySet<string>,
) {
  const query = question.trim()
  if (!query) return []
  const subject = retrievalQuery(query, previous, contextLabel)
  const contextual = subject !== query || /这篇|结合|引用/.test(query)
  const inferred = classify(subject, '').cluster
  const counts = documentFrequencies(graph.sources)
  const topic = subject.replace(
    /我的收藏|我收藏的|收藏里|请问|有哪些|知乎|回答|给我|建议|哪些|经验|教训|关于|值得参考|应该|适合|如何|怎么/g,
    ' ',
  )
  const terms = [...grams(topic)]
  const weight = terms.map((t) =>
    Math.log1p(graph.sources.length / (counts.get(t) ?? 1)),
  )
  const total = weight.reduce((a, b) => a + b, 0) || 1
  const focus = graph.sources.find(
    (s) => s.id === focusId,
  )
  const insight = graph.insights.find((i) => i.id === focusId)
  const linked = new Set([...(focus ? [focus.id] : []), ...(insight?.sources ?? []), ...anchorIds])
  const recent = Date.now() / 1000 - 90 * 86400
  const candidates = []
  for (const s of graph.sources) {
    if (
      !s.text.trim() ||
      s.id.startsWith('question-')
    )
      continue
    const domain = s.region ?? s.cluster
    const body = s.text.slice(0, 380)
    const titleTerms = grams(s.title),
      bodyTerms = grams(body)
    const coverage =
      terms.reduce(
        (v, t, i) =>
          v + weight[i] * (titleTerms.has(t) ? 2 : bodyTerms.has(t) ? 1 : 0),
        0,
      ) / total
    const similarity =
      coverage * 2.5 + 4 * affinity(query, s.title) + 2 * affinity(query, body)
    const name = domainOf(domain)?.name
    const namedDomain =
      subject.includes(domain) || (!!name && subject.includes(name))
    const topical =
      (namedDomain || subject.includes(s.cluster) ? 0.9 : 0) +
      (domain === inferred && domain !== '经验与观察' && coverage > 0
        ? 0.13
        : 0)
    const context =
      s.id === focusId || linked.has(s.id)
        ? 0.85
        : s.cluster === (focus?.cluster ?? focusId) || domain === focusId
          ? 0.38
          : 0
    const history =
      contextual && !contextLabel && previous
        ? affinity(previous, s.title + body.slice(0, 100))
        : 0
    if (
      !coverage &&
      !namedDomain &&
      !subject.includes(s.cluster) &&
      !linked.has(s.id) && !(contextual && (context || history))
    )
      continue
    const relevance =
      similarity + topical * 0.7 + context * (contextual || linked.has(s.id) ? 1 : 0.12) + history
    if (relevance < (s.origin === 'personal' ? 0.24 : 0.32)) continue
    const score =
      relevance +
      Math.min(10, Math.log1p(Math.max(0, s.votes ?? 0))) * 0.06 +
      ((s.edited ?? s.created ?? 0) >= recent ? 0.25 : 0)
    candidates.push({ s, score })
  }
  candidates.sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id))
  const ids = new Set<string>(),
    urls = new Set<string>()
  const ranked = candidates
    .filter(({ s }) => {
      if (ids.has(s.id) || urls.has(s.url)) return false
      ids.add(s.id)
      urls.add(s.url)
      return true
    })
    .map((c) => c.s)
  // Put explicit anchors first and reserve room for both kinds of evidence.
  const ordered = [...ranked.filter(s => linked.has(s.id)), ...ranked.filter(s => !linked.has(s.id))]
  const saved = ordered.filter(s => s.origin === 'personal')
  const community = ordered.filter(s => s.origin === 'community')
  const leaders = ordered.filter(s => s === saved[0] || s === community[0])
  const reserved = new Set([...saved.slice(0, 2), ...community.slice(0, 2)])
  const live = liveIds && ranked.find(s => liveIds.has(s.id))
  if (live) reserved.add(live)
  for (const s of ordered) {
    if (reserved.size >= 8) break
    reserved.add(s)
  }
  return [...leaders, ...ordered.filter(s => reserved.has(s) && !leaders.includes(s))]
}
export function highlightFor(
  posts: { id: string; domain: string; cluster: string }[],
  focusedId?: string | null,
): BrainHighlight {
  return {
    nodeIds: posts.map((s) => s.id),
    domains: [...new Set(posts.map((s) => s.domain))],
    clusters: [...new Set(posts.map((s) => s.cluster))],
    focusedId,
  }
}
export function previewCitations(posts: Source[]) {
  return posts.map((s, i) => ({
    id: s.id,
    rank: i + 1,
    domain: s.region ?? s.cluster,
    cluster: s.cluster,
  }))
}
