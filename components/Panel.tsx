'use client'
import { useState } from 'react'
import type { Graph, Insight, Source } from '../lib/types'
import { Icon } from './Icon'

export const kinds = {
  conflict: '突触交锋',
  detox: '髓鞘排毒',
  bridge: '跨脑暗线',
  live: '前额叶推演',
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
  return (
    <article className="evidence-card">
      <div className="evidence-kicker">
        <span className="source-marker" />
        {role || (source.origin === 'personal' ? '本人收藏' : '知乎社区')}
        {onLocate && (
          <button
            className="link-control locate"
            onClick={() => onLocate(source.id)}
            title="定位脑内坐标"
          >
            <Icon name="cross" size={14} /> 定位
          </button>
        )}
      </div>
      <h4>
        <a href={source.url} target="_blank" rel="noreferrer">
          {source.title}
          <Icon name="external" size={13} />
        </a>
      </h4>
      <div className="author">
        <Icon name="person" size={13} />
        <b>{source.author || '接口未返回署名'}</b>
        {source.followed && <span>已关注</span>}
      </div>
      {(source.badge || source.headline || source.authority !== undefined) && (
        <p className="evidence-meta">
          {[
            source.badge,
            source.headline,
            source.authority !== undefined
              ? '权威等级 ' + source.authority
              : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {(quote || source.text) && (
        <blockquote className={full || more ? '' : 'clamped'}>
          {quote || source.text}
        </blockquote>
      )}
      <div className="evidence-foot">
        <span>
          {[
            source.votes !== undefined
              ? `${source.votes.toLocaleString()} 赞同`
              : null,
            source.created ? '发布 ' + dateOf(source.created) : null,
            source.edited ? '编辑 ' + dateOf(source.edited) : null,
            source.saved ? '收藏 ' + dateOf(source.saved) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {!full && ((quote || source.text)?.length ?? 0) > 120 && (
          <button className="link-control" onClick={() => setMore(!more)}>
            {more ? '收起' : '展开摘录'}
          </button>
        )}
      </div>
      <a
        className="source-link"
        href={source.url}
        target="_blank"
        rel="noreferrer"
      >
        阅读全文 <Icon name="external" size={12} />
      </a>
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
      <div className="module-kicker">
        <span className="small-dash" />
        首次连接
      </div>
      <h2>
        两篇好回答，
        <br />
        该信哪一个？
      </h2>
      <p className="intro-lede">
        连接你的知乎收藏，让相反建议在同一组现实条件下交锋。
      </p>
      <div className="connect-actions">
        <button className="btn blue" onClick={oauth} disabled={busy}>
          <span className="zh-glyph">知</span>知乎 OAuth 2.0 授权登录
          <Icon name="arrow" />
        </button>
        <button className="btn" onClick={host} disabled={busy}>
          <Icon name="link" />
          {busy ? '正在连接…' : '直连当前绑定知乎账号'}
        </button>
      </div>
      <div className="steps">
        <h3>从收藏到一次决定</h3>
        {(
          [
            [
              'library',
              '找到观点分歧',
              '从收藏和同题讨论中定位给出不同判断的真人回答。',
            ],
            [
              'sliders',
              '拨动你的处境',
              '切换资源、目标等条件，看哪条经验仍然成立。',
            ],
            [
              'book',
              '回到证据原点',
              '读原帖、核对答主背景，把采纳的边界写回皮层。',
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

type PanelProps = {
  graph: Graph
  insight: Insight
  choice: number
  setChoice: (i: number) => void
  onLocate: (id: string) => void
  onAdopt: () => void
  onChallenge: () => void
  onNext: () => void
  busy: boolean
  count: number
}
export function InsightPanel({
  graph,
  insight: i,
  choice,
  setChoice,
  onLocate,
  onAdopt,
  onChallenge,
  onNext,
  busy,
  count,
}: PanelProps) {
  const pair = i.sources.map((id) => graph.sources.find((s) => s.id === id))
  const verdict = i.verdicts?.[choice]
  const winner = pair.find((s) => s?.id === verdict?.winner)
  const [bridgeEnd, setBridgeEnd] = useState(0)
  const acted = i.adopted && (i.choice ?? 0) === choice
  const isConflict = i.kind === 'conflict' || i.kind === 'live'
  return (
    <div className="insight-content">
      <h2>{i.title}</h2>
      {i.bias && (
        <div className="bias-line">
          <Icon name="lens" size={16} />
          <div>
            <strong>样本与身份偏差</strong>
            <p>{i.bias}</p>
          </div>
        </div>
      )}
      {isConflict && i.variables && (
        <section className="section-block">
          <h3>
            <Icon name="sliders" />
            你的当下处境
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
            当前处境胜出路线
          </div>
          <h4>
            证据 {verdict.winner === i.sources[0] ? 'A' : 'B'}
            {winner?.author ? ' · ' + winner.author : ''}
          </h4>
          <p>{verdict.reason}</p>
          {verdict.action && (
            <div className="action-next">
              <strong>下一步验证</strong>
              {verdict.action}
            </div>
          )}
        </div>
      )}
      {i.kind === 'detox' && (
        <section className="detox-rule">
          {[
            [i.previous, '当年成立的背景'],
            [i.changed, '发生变化的前提'],
            [i.rule, '今天的判断准则'],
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
      {(i.kind === 'bridge' || (!verdict && !i.rule)) && i.explanation && (
        <div className="verdict">
          <div className="blue-label">
            <Icon name="link" />
            {i.kind === 'bridge' ? '跨学科底层同构' : '成立边界'}
          </div>
          <p>{i.explanation}</p>
          {i.kind === 'bridge' && i.rule && (
            <div className="action-next">
              <strong>机制映射与类比边界</strong>
              {i.rule}
            </div>
          )}
        </div>
      )}
      {i.kind === 'bridge' && (
        <button
          className="btn w-full"
          onClick={() => {
            onLocate(i.sources[bridgeEnd])
            setBridgeEnd(1 - bridgeEnd)
          }}
        >
          <Icon name="orbit" />
          漫游至{pair[bridgeEnd]?.side === 'right' ? '右' : '左'}半球证据
          <Icon name="arrow" />
        </button>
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
                      ? s.side === 'left'
                        ? '左半球'
                        : '右半球'
                      : k
                        ? '对照证据 B'
                        : '对照证据 A'
                }
              />
            ),
        )}
      </section>
      <div className="panel-actions">
        <button className="btn blue" disabled={busy || acted} onClick={onAdopt}>
          <Icon name={acted ? 'check' : 'link'} />
          {acted
            ? '已刻入皮层'
            : i.kind === 'detox'
              ? '淘汰旧执念 · 更新突触'
              : i.kind === 'live'
                ? '采纳新边界 · 刻入皮层'
                : '采纳此边界 · 完成突触重塑'}
        </button>
        {acted && count > 1 && (
          <button className="btn" onClick={onNext}>
            探索下一处信标
            <Icon name="arrow" />
          </button>
        )}
        <button
          className="link-control challenge"
          disabled={busy}
          onClick={onChallenge}
        >
          <Icon name="history" />
          拉取知乎近 90 天新实测踢馆
        </button>
      </div>
    </div>
  )
}

export function SourcePanel({
  source,
  onProbe,
  busy,
}: {
  source: Source
  onProbe: () => void
  busy: boolean
}) {
  return (
    <div className="source-panel">
      <div className="module-kicker">
        {source.side === 'left' ? '左' : '右'}半球 ·{' '}
        {source.region && source.region !== source.cluster
          ? source.region + ' / '
          : ''}
        {source.cluster}
      </div>
      <Evidence source={source} full />
      <button className="btn blue" disabled={busy} onClick={onProbe}>
        <Icon name="pulse" />
        围绕此帖激活交锋探测
      </button>
    </div>
  )
}
