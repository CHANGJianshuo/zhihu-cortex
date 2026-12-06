'use client'
import { useMemo, useRef, useState } from 'react'
import type { Graph, Insight, Source } from '../lib/types'
import { domainColor, type Domain, type Locus, type Theme } from '../lib/domains'
import type { Site } from './cortex-layout'
import { relatedPosts } from '../lib/recommendations'
import { practicalConflict, sourceYear } from '../lib/insight-lens'
import KanshanButton from './KanshanButton'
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
            <Icon name="cross" size={14} /> 脑图定位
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
  configured,
  onConfigure,
  host,
  busy,
}: {
  oauth: () => void
  configured: boolean
  onConfigure?: () => void
  host: () => void
  busy: boolean
}) {
  return (
    <div className="intro">
      <h2>
        唤醒沉睡收藏，
        <br />
        点亮个人知识脑图
      </h2>
      <p className="intro-lede">
        连接知乎账号后，MindScope 会将你收藏的回答构筑为立体神经元脑图，串联主题脉络、对照多元视角，并由刘看山陪你随时回顾与提问。
      </p>
      <div className="connect-actions">
        <button className="btn blue" onClick={oauth} disabled={busy}>
          <span className="zh-glyph" aria-hidden="true">知</span>
          使用知乎账号登录
          <Icon name="arrow" />
        </button>
        <button className="btn" onClick={host} disabled={busy}>
          <Icon name="link" />
          {busy ? '正在连接…' : '免登录 · 体验示例脑图'}
        </button>
      </div>
      {!configured && onConfigure && <button className="link-control" onClick={onConfigure} disabled={busy}>配置应用凭证</button>}
      <div className="steps">
        <h3>核心功能一览</h3>
        {(
          [
            [
              'library',
              '三维知识脑图',
              '不同颜色对应不同脑区，滚轮放大即可从宏观脑区深入子主题与单篇原帖。',
            ],
            [
              'sliders',
              '分歧前提与时间轴',
              '梳理同题不同建议的适用前提，并沿时间轴回看多年的关注变迁。',
            ],
            [
              'book',
              '问问看山助手',
              '随时向 2D 刘看山提问，结合个人收藏与知乎讨论给出带原帖出处的解答。',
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
}
export function InsightPanel({
  graph,
  locusOf,
  insight: i,
  choice,
  setChoice,
  onLocate,
  onAsk,
  sources,
  onOpen,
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
        <KanshanButton onClick={onAsk} />
      </div>
      <RelatedAnswers context={i} sources={sources} onOpen={onOpen} onLocate={onLocate} />
    </div>
  )
}

export function SourcePanel({
  source,
  domain,
  onAsk,
  sources, onOpen, onLocate,
}: RelatedProps & {
  source: Source
  domain?: Domain
  onAsk: () => void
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
      <Evidence source={source} full onLocate={onLocate} />
      <KanshanButton onClick={onAsk} />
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
    b.saved - a.saved || b.posts.length - a.posts.length || a.site.label.localeCompare(b.site.label, 'zh-CN')
  regions.sort(bySize)
  for (const node of regions) node.children.sort(bySize)
  const active = regions.filter(r => !r.site.relay)
  return { regions: active.length ? active : regions, nodes, ranked, sites }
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
  const relevant = node.saved ? children.filter(c => c.saved) : children
  const topics = relevant
    .slice(0, 2)
    .map((c) => '「' + c.site.label + '」')
    .join('、')
  return (node.saved ? '你的收藏涉及' : '社区补充涉及') + topics +
    (relevant.length > 2 ? '等 ' + relevant.length + ' 个话题。' : '。')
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

export function OverviewPanel({ atlas, onNode, onPost, onLocate, theme = 'light', importActions }: ReaderProps & { theme?: Theme; importActions?: { personal: number; busy: boolean; sync: () => void; choose: () => void } }) {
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
      {importActions && <aside className="major-card">
        <strong>还有收藏没显示？</strong>
        <p>当前脑图有 {importActions.personal} 篇个人收藏。知乎官方接口仅开放「公开」收藏夹，私密收藏可从本地文件导入。</p>
        <button className="link-control" disabled={importActions.busy} onClick={importActions.sync}>设为公开后重新同步</button>
        <button className="link-control" disabled={importActions.busy} onClick={importActions.choose}>导入本地收藏 JSON/HTML</button>
      </aside>}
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
  onAsk,
}: ReaderProps & {
  node: AtlasNode
  onAsk: () => void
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
      <KanshanButton onClick={onAsk} />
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
    </section>
  )
}
