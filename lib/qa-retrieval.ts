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
export function rankSources(
  graph: Graph,
  question: string,
  personalOnly: boolean,
  focusId?: string | null,
  previousQuestion = '',
  minimumRelevance = 0.32,
) {
  const query = question.trim()
  if (!query) return []
  const contextual =
    /这篇|这个|刚才|上面|上述|提到|继续|这两|这几|这[些种]|引用|结合|第一步|先试哪一步|精力有限|提前避开|还有哪些/.test(
      query,
    )
  const subject =
    previousQuestion && contextual ? previousQuestion + ' ' + query : query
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
    (s) => s.id === focusId && (!personalOnly || s.origin === 'personal'),
  )
  const insight = graph.insights.find((i) => i.id === focusId)
  const linked = new Set(insight?.sources)
  const candidates = []
  for (const s of graph.sources) {
    if (
      (personalOnly && s.origin !== 'personal') ||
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
      contextual && previousQuestion
        ? affinity(previousQuestion, s.title + body.slice(0, 100))
        : 0
    if (
      !coverage &&
      !namedDomain &&
      !subject.includes(s.cluster) &&
      !(contextual && (context || history))
    )
      continue
    const relevance =
      similarity + topical * 0.7 + context * (contextual ? 1 : 0.12) + history
    if (relevance < minimumRelevance) continue
    const score =
      relevance * (s.origin === 'personal' ? 2.4 : 1) +
      Math.min(9, Math.log1p(Math.max(0, s.votes ?? 0))) * 0.018
    candidates.push({ s, score })
  }
  candidates.sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id))
  const ids = new Set<string>(),
    urls = new Set<string>()
  return candidates
    .filter(({ s }) => {
      if (ids.has(s.id) || urls.has(s.url)) return false
      ids.add(s.id)
      urls.add(s.url)
      return true
    })
    .slice(0, 6)
    .map((c) => c.s)
}
// Two relevant saves are enough for a grounded answer, even in the wider scope.
export function advisorSources(
  graph: Graph,
  question: string,
  personalOnly: boolean,
  focusId?: string | null,
  previousQuestion = '',
) {
  const saved = rankSources(
    graph,
    question,
    true,
    focusId,
    previousQuestion,
    0.24,
  )
  if (saved.length >= 2 || personalOnly) return saved
  const extra = rankSources(
    graph,
    question,
    false,
    focusId,
    previousQuestion,
    0.32,
  )
  return [
    ...saved,
    ...extra.filter(
      (s) => !saved.some((p) => p.id === s.id || p.url === s.url),
    ),
  ].slice(0, 6)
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
