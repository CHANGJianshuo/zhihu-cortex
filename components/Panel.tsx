'use client'
import { useMemo, useState } from 'react'
import type { Graph, Insight, Source } from '../lib/types'
import type { Domain, Locus } from '../lib/domains'
import { relatedPosts } from '../lib/recommendations'
import { practicalConflict } from '../lib/insight-lens'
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
        连接知乎账号，将你的收藏自动映射为三维知识脑图，直观对照观点分歧、识别过时结论、发现跨界关联。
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
        <button className="btn blue" disabled={busy || asking} onClick={onAsk}>结合我的收藏追问此话题</button>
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
