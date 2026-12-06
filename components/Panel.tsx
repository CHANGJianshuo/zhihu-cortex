'use client'
import { useMemo, useRef, useState } from 'react'
import type { Graph, Insight, Source } from '../lib/types'
import { domainColor, type Domain, type Locus, type Theme } from '../lib/domains'
import type { Site } from './cortex-layout'
import { relatedPosts } from '../lib/recommendations'
import { practicalConflict, sourceYear } from '../lib/insight-lens'
import { Icon } from './Icon'

export const kinds = {
  conflict: '观点分歧',
  detox: '时效更新',
  bridge: '跨界关联',
  live: '即时推演',
} as const
export function dateOf(time?: number) {
  return time
    ? new Date(time * 1000).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    : ''
}

function Evidence({
  source,
  quote,
  role,
  onLocate,
  full = false,
}: {
  source: Source
  quote?: string
  role?: string
  onLocate?: (id: string) => void
  full?: boolean
}) {
  const [more, setMore] = useState(false)
  const text = quote || source.text || ''
  const shorten = !full && text.length > 120
  return (
    <article className="evidence-card">
      <div className="evidence-kicker">
        {role && <span className="evidence-role">{role}</span>}
        <span
          className="origin-pill"
          data-origin={source.origin}
        >
          {source.origin === 'personal' ? '★ 我的收藏' : '知乎补充'}
        </span>
        {onLocate && (
          <button
            className="link-control locate"
            onClick={() => onLocate(source.id)}
            title="在脑图中定位原帖"
          >
            <Icon name="cross" size={14} /> 定位脑图
          </button>
        )}
      </div>
      <h4>
        <a href={source.url} target="_blank" rel="noreferrer">
          {source.title}
        </a>
      </h4>
      <div className="author">
        <span className="author-avatar" aria-hidden="true">{Array.from(source.author?.trim() || '佚')[0]}</span>
        <b>{source.author || '接口未返回署名'}</b>
        {source.followed && <span className="follow-tag">已关注</span>}
        {(source.badge || source.headline || source.authority !== undefined) && (
          <span className="evidence-meta">
            {[source.badge, source.headline, source.authority !== undefined && '权威等级 ' + source.authority]
              .filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
      {text && (
        <blockquote className={shorten && !more ? 'clamped' : undefined}>
          {text}
        </blockquote>
      )}
      {shorten && (
        <button className="link-control" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? '收起' : '展开摘录'}
        </button>
      )}
      <footer className="evidence-foot">
        {source.votes !== undefined && (
          <span className="zh-vote">▲ 赞同 {source.votes.toLocaleString('zh-CN')}</span>
        )}
        {source.created ? <span>发布于 {dateOf(source.created)}</span> : null}
        {source.edited ? <span>编辑于 {dateOf(source.edited)}</span> : null}
        {source.saved ? <span>收藏于 {dateOf(source.saved)}</span> : null}
        <a className="source-link" href={source.url} target="_blank" rel="noreferrer">
          去知乎看原帖 <Icon name="external" size={12} />
        </a>
      </footer>
    </article>
  )
}

export function Intro({
  oauth,
  host,
  busy,
}: {
  oauth: () => void
  host: () => void
  busy: boolean
}) {
  return (
    <div className="intro">
      <h2>
        两篇高赞回答相左，
        <br />
        哪一条更适合你？
      </h2>
      <p className="intro-lede">
        MindScope 将你的知乎收藏映射为三维知识脑图，直观对照观点分歧、识别过时结论、发现跨界关联。
      </p>
      <div className="connect-actions">
        <button className="btn blue" onClick={oauth} disabled={busy}>
          <span className="zh-glyph" aria-hidden="true">知</span>
          使用知乎账号登录
          <Icon name="arrow" />
        </button>
        <button className="btn" onClick={host} disabled={busy}>
          <Icon name="link" />
          {busy ? '正在连接…' : '体验默认绑定账号'}
        </button>
      </div>
      <div className="steps">
        <h3>三步读懂脑图</h3>
        {(
          [
            [
              'library',
              '分区总览',
              '左脑收纳技术与科学，右脑收纳商业与人文，每颗星点代表一篇真实回答。',
            ],
            [
              'sliders',
              '按处境对照',
              '面对相反建议，对照双方的前提，查看哪条结论更适用。',
            ],
            [
              'book',
              '核对时效与原文',
              '对照答主背景、原文摘录与近 90 天讨论，核实判断依据。',
            ],
          ] as const
        ).map(([icon, title, detail]) => (
          <div className="step" key={title}>
            <span>
              <Icon name={icon} size={17} />
            </span>
            <div>
              <strong>{title}</strong>
              <p>{detail}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

interface RelatedProps {
  sources: Source[]
  onOpen: (id: string) => void
  onLocate: (id: string) => void
}
function RelatedAnswers({ context, sources, onOpen, onLocate }: RelatedProps & { context: Insight | Source }) {
  const related = useMemo(() => relatedPosts(context, sources, false), [context, sources])
  if (!related.length) return null
  return <section className="section-block related-answers">
    <h3>更多相关回答（{related.length}）</h3>
    {related.map(({ source, reason, tone }) => <article key={source.id} className="related-answer">
      <span className={'related-reason ' + tone}>{reason}</span>
      <h4><button onClick={() => onOpen(source.id)}>{source.title}</button></h4>
      <small>{source.origin === 'personal' ? '★ 我的收藏' : '知乎补充参考'} · {source.author || '未署名'}
        {source.votes !== undefined && ' · ▲ 赞同 ' + source.votes.toLocaleString('zh-CN')}</small>
      <p>{source.text.slice(0, 180)}</p>
      <footer><button onClick={() => onLocate(source.id)}>定位</button>
        <a href={source.url} target="_blank" rel="noreferrer">原帖 ↗</a></footer>
    </article>)}
  </section>
}

type PanelProps = RelatedProps & {
  graph: Graph
  locusOf?: (id: string) => Locus | undefined
  insight: Insight
  choice: number
  setChoice: (i: number) => void
  onLocate: (id: string) => void
  onAsk: () => void
  onChallenge: () => void
  asking: boolean
  busy: boolean
}
export function InsightPanel({
  graph,
  locusOf,
  insight: i,
  choice,
  setChoice,
  onLocate,
  onAsk,
  onChallenge,
  sources,
  onOpen,
  asking,
  busy,
}: PanelProps) {
  const pair = i.sources.map((id) => graph.sources.find((s) => s.id === id))
  const locationOf = (s: Source) => {
    const locus = locusOf?.(s.id)
    if (locus === 'brainstem') return '脑干'
    if (locus === 'cerebellum') return '小脑'
    return s.side === 'left' ? '左脑' : '右脑'
  }
  const practical = practicalConflict(i)
  const verdict = practical ? i.verdicts?.[choice] : undefined
  const winner = pair.find((s) => s?.id === verdict?.winner)
  const isConflict = i.kind === 'conflict' || i.kind === 'live'
  return (
    <div className="insight-content">
      <h2>{i.title}</h2>
      {i.bias && (
        <div className="bias-line">
          <Icon name="lens" size={16} />
          <div>
            <strong>答主背景与立场差异</strong>
            <p>{i.bias}</p>
          </div>
        </div>
      )}
      {isConflict && practical && i.variables && (
        <section className="section-block">
          <h3>
            <Icon name="sliders" />
            不同前提下的侧重参考
          </h3>
          {i.variables.map((v, idx) => (
            <fieldset className="variable" key={v.label}>
              <legend>{v.label}</legend>
              <div className="switch">
                {v.options.map((option, bit) => {
                  const thisBit = idx === 0 ? choice >> 1 : choice % 2
                  return (
                    <button
                      aria-pressed={bit === thisBit}
                      onClick={() =>
                        setChoice(
                          idx === 0
                            ? bit * 2 + (choice % 2)
                            : (choice >> 1) * 2 + bit,
                        )
                      }
                      key={bit}
                    >
                      {option}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          ))}
        </section>
      )}
      {verdict && (
        <div aria-live="polite" className="verdict">
          <div className="blue-label">
            <Icon name="pulse" size={15} />
            知乎直答 · 当前条件下更参考
          </div>
          <h4>
            观点 {verdict.winner === i.sources[0] ? 'A' : 'B'}
            {winner?.author ? ' · ' + winner.author : ''}
          </h4>
          <p>{verdict.reason}</p>
          {verdict.action && (
            <div className="action-next">
              <strong>行动建议</strong>
              {verdict.action}
            </div>
          )}
        </div>
      )}
      {i.kind === 'detox' && (
        <section className="detox-rule">
          {[
            [i.previous, '当时成立的背景'],
            [i.changed, '已经变化的前提'],
            [i.rule, '现在的判断参考'],
          ].map(
            ([value, label]) =>
              value && (
                <div key={label}>
                  <h4>{label}</h4>
                  <p>{value}</p>
                </div>
              ),
          )}
        </section>
      )}
      {isConflict && !practical && <section className="verdict">
        <h4 className="blue-label">知乎直答 · 核心分歧焦点与各方前提</h4>
        <p>{i.explanation}</p>{i.rule && <p>{i.rule}</p>}
        {i.quotes.map((quote, k) => <p key={k}><strong>观点 {k ? 'B' : 'A'}</strong> · {quote}</p>)}
      </section>}
      {(i.kind === 'bridge' || (!isConflict && !verdict && !i.rule)) && i.explanation && (
        <div className="verdict">
          <div className="blue-label">
            <Icon name="link" />
            {i.kind === 'bridge' ? '跨领域共通逻辑' : '适用边界'}
          </div>
          <p>{i.explanation}</p>
          {i.kind === 'bridge' && i.rule && (
            <div className="action-next">
              <strong>适用边界</strong>
              {i.rule}
            </div>
          )}
        </div>
      )}
      {i.kind === 'bridge' && (
        <div className="bridge-locations">
          {(['left', 'right'] as const).map((side) => {
            const source = pair.find((s) => s?.side === side)
            return source && (
              <button key={side} className="btn" onClick={() => onLocate(source.id)}>
                <Icon name="cross" size={14} /> 定位{locationOf(source)}原帖
              </button>
            )
          })}
        </div>
      )}
      <section className="section-block">
        <h3>
          原帖证据 <span className="count">{pair.filter(Boolean).length}</span>
        </h3>
        {pair.map(
          (s, k) =>
            s && (
              <Evidence
                key={s.id}
                source={s}
                quote={i.quotes[k]}
                onLocate={onLocate}
                role={
                  i.kind === 'detox'
                    ? k
                      ? '近期实测'
                      : '早期收藏'
                    : i.kind === 'bridge'
                      ? locationOf(s) + '原帖'
                      : k
                        ? '对照观点 B'
                        : '对照观点 A'
                }
              />
            ),
        )}
      </section>
      <div className="panel-actions">
        <button className="btn blue" disabled={busy || asking} onClick={onAsk}>让看山结合收藏分析</button>
        <button className="btn" disabled={busy} onClick={onChallenge}>检索近 90 天知乎新讨论复核</button>
      </div>
      <RelatedAnswers context={i} sources={sources} onOpen={onOpen} onLocate={onLocate} />
    </div>
  )
}

export function SourcePanel({
  source,
  domain,
  onProbe,
  busy,
  sources, onOpen, onLocate,
}: RelatedProps & {
  source: Source
  domain?: Domain
  onProbe: () => void
  busy: boolean
}) {
  const region = domain?.region ?? source.region
  const hemisphere = (domain?.side ?? source.side) === 'left' ? '左半球' : '右半球'
  const location = domain?.locus === 'brainstem' ? '脑干' : domain?.locus === 'cerebellum' ? '小脑' : hemisphere
  const regionLabel = domain?.locus ? domain.name : region
  return (
    <div className="source-panel">
      <div className="module-kicker">
        {location} · {regionLabel && regionLabel !== source.cluster ? regionLabel + ' / ' : ''}
        {source.cluster}
      </div>
      <Evidence source={source} full />
      <button className="btn blue" disabled={busy} onClick={onProbe}>
        <Icon name="pulse" />
        查找这篇回答的相关分歧与补充
      </button>
      <RelatedAnswers context={source} sources={sources} onOpen={onOpen} onLocate={onLocate} />
    </div>
  )
}

export type AtlasNode = { site: Site; posts: Source[]; saved: number; children: AtlasNode[] }

export function atlasOverview(sources: Source[], sites: Map<string, Site>) {
  const ranked = [...sources].sort(
    (a, b) => (b.votes ?? 0) - (a.votes ?? 0) || a.id.localeCompare(b.id),
  )
  const nodes = new Map<string, AtlasNode>()
  const regions: AtlasNode[] = []
  function group(site: Site, siblings: AtlasNode[]) {
    let node = nodes.get(site.id)
    if (!node) {
      node = { site, posts: [], saved: 0, children: [] }
      nodes.set(site.id, node)
      siblings.push(node)
    }
    return node
  }
  for (const post of ranked) {
    const topic = sites.get(post.id)?.cluster
    if (!topic?.cluster) continue
    const region = group(topic.cluster, regions)
    for (const node of [region, group(topic, region.children)]) {
      node.posts.push(post)
      if (post.origin === 'personal') node.saved++
    }
  }
  const bySize = (a: AtlasNode, b: AtlasNode) =>
    b.posts.length - a.posts.length || a.site.label.localeCompare(b.site.label, 'zh-CN')
  regions.sort(bySize)
  for (const node of regions) node.children.sort(bySize)
  return { regions, nodes, ranked, sites }
}

const domainRoles: Record<string, string> = {
  模型与学习: '关注机器学习、模型能力与算法推理',
  工程与计算: '记录软件设计、计算工具与工程实践',
  研究与方法: '梳理研究问题、证据与学术方法',
  自然与实验: '探讨自然现象、生命科学与实验发现',
  市场与资本: '观察市场变化、投资判断与资源配置',
  劳动与组织: '讨论职业选择、工作经验与组织协作',
  教育与流动: '记录学习路径、教育选择与个人成长',
  历史与制度: '从史料、法律与制度理解社会变迁',
  心理与选择: '探讨人际关系、心理活动与生活选择',
  经验与观察: '汇集作息、身体感受与日常生活观察',
  实操与技艺: '沉淀动手练习、操作方法与技艺经验',
}

function location(site: Site, full = false) {
  if (site.locus === 'brainstem') return full ? '脑干中枢' : '脑干'
  if (site.locus === 'cerebellum') return full ? '小脑后颅窝' : '小脑'
  return site.side < 0 ? (full ? '左脑 · 理工科研' : '左脑') : full ? '右脑 · 商业人文' : '右脑'
}

function nodeSummary(node: AtlasNode) {
  const { site, children } = node
  if (site.level === 2)
    return '「' + site.cluster?.label + '」下的专题，收录围绕「' + site.label + '」的回答与讨论。'
  const topics = children
    .slice(0, 2)
    .map((c) => '「' + c.site.label + '」')
    .join('、')
  const coverage = children.length > 2 ? topics + '等 ' + children.length + ' 个子话题' : topics
  return (
    (domainRoles[site.domain ?? ''] ?? '汇集这一领域的原帖与经验') + '，重点讨论' + coverage + '。'
  )
}

type ReaderProps = {
  atlas: ReturnType<typeof atlasOverview>
  onNode: (id: string) => void
  onPost: (id: string) => void
  onLocate: (id: string) => void
}

function RankedAnswers({
  posts,
  atlas,
  onPost,
  onLocate,
  excerpt = false,
}: Pick<ReaderProps, 'atlas' | 'onPost' | 'onLocate'> & {
  posts: Source[]
  excerpt?: boolean
}) {
  return (
    <ol className="ranked-answers">
      {posts.map((s, i) => (
        <li key={s.id}>
          <span className="answer-rank">{i + 1}</span>
          <article>
            <button className="answer-title" onClick={() => onPost(s.id)}>
              {s.title}
            </button>
            <div className="answer-byline">
              {s.author || '知乎用户'} · {atlas.sites.get(s.id)?.cluster?.cluster?.label}
              <span className="origin-pill" data-origin={s.origin}>
                {s.origin === 'personal' ? '★ 我的收藏' : '知乎补充'}
              </span>
            </div>
            {excerpt && <p className="answer-excerpt">{s.text.slice(0, 140)}</p>}
            <footer>
              <span className="zh-vote">▲ 赞同 {(s.votes ?? 0).toLocaleString('zh-CN')}</span>
              <button onClick={() => onLocate(s.id)}>定位脑图</button>
              <a href={s.url} target="_blank" rel="noreferrer">
                原帖 ↗
              </a>
            </footer>
          </article>
        </li>
      ))}
    </ol>
  )
}

export function OverviewPanel({ atlas, onNode, onPost, onLocate, theme = 'light' }: ReaderProps & { theme?: Theme }) {
  const important = useRef<HTMLHeadingElement>(null)
  return (
    <section className="atlas-overview">
      <header>
        <h2>主要节点概况</h2>
        {!!atlas.ranked.length && (
          <button
            className="link-control"
            onClick={() => important.current?.scrollIntoView({ block: 'start' })}
          >
            重要回答 ↓
          </button>
        )}
      </header>
      {atlas.regions.length ? (
        atlas.regions.map((node) => (
          <article className="major-card" key={node.site.id}>
            <button className="major-title" onClick={() => onNode(node.site.id)}>
              <i style={{ background: domainColor(node.site.domain, theme === 'dark') }} />
              <strong>{node.site.label}</strong>
              <span>{location(node.site)}</span>
              <Icon name="right" size={14} />
            </button>
            <small>
              ★ 收藏 {node.saved} · 共 {node.posts.length} 篇
            </small>
            <p>{nodeSummary(node)}</p>
            <div className="subnodes">
              {node.children.slice(0, 5).map((c) => (
                <button key={c.site.id} onClick={() => onNode(c.site.id)}>
                  {c.site.label} {c.posts.length}
                </button>
              ))}
            </div>
          </article>
        ))
      ) : (
        <p>当前范围内暂无回答。</p>
      )}
      {!!atlas.ranked.length && (
        <>
          <h3 ref={important}>
            重要回答精选 <small>按赞同数排序</small>
          </h3>
          <RankedAnswers
            posts={atlas.ranked.slice(0, 10)}
            atlas={atlas}
            onPost={onPost}
            onLocate={onLocate}
          />
        </>
      )}
    </section>
  )
}

export function NodeDetailPanel({
  node,
  atlas,
  onNode,
  onPost,
  onLocate,
  onProbe,
  busy,
}: ReaderProps & {
  node: AtlasNode
  onProbe: (s: Source) => void
  busy: boolean
}) {
  const [limit, setLimit] = useState(12)
  const major = (node.site.cluster && atlas.nodes.get(node.site.cluster.id)) || node
  const years = node.posts.flatMap((s) => sourceYear(s, 'content') ?? [])
  const first = Math.min(...years),
    last = Math.max(...years)
  return (
    <section className="node-detail">
      <span className="module-kicker">{location(node.site, true)}</span>
      <h2>{node.site.label}</h2>
      <small>
        ★ 收藏 {node.saved} · 共 {node.posts.length} 篇
        {years.length > 0 && ' · 内容年份 ' + first + (first === last ? '' : '–' + last)}
      </small>
      <p>{nodeSummary(node)}</p>
      <h3>下属子节点</h3>
      <div className="subnodes">
        <button aria-pressed={major === node} onClick={() => onNode(major.site.id)}>
          全部子节点
        </button>
        {major.children.map((c) => (
          <button key={c.site.id} aria-pressed={node === c} onClick={() => onNode(c.site.id)}>
            {c.site.label} {c.posts.length}
          </button>
        ))}
      </div>
      <h3>
        重要回答 <small>按赞同数排序</small>
      </h3>
      <RankedAnswers
        posts={node.posts.slice(0, limit)}
        atlas={atlas}
        onPost={onPost}
        onLocate={onLocate}
        excerpt
      />
      {limit < node.posts.length && (
        <button className="link-control" onClick={() => setLimit((n) => n + 20)}>
          查看更多回答（余 {node.posts.length - limit} 篇）
        </button>
      )}
      <button className="btn region-probe" disabled={busy} onClick={() => onProbe(node.posts[0])}>
        围绕该话题展开对照
      </button>
    </section>
  )
}
