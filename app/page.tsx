'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import Brain, { type BrainView } from '../components/Brain'
import Drawer from '../components/Drawer'
import { Icon, Mark } from '../components/Icon'
import { InsightPanel, Intro, kinds, SourcePanel } from '../components/Panel'
import type { Graph, Insight, Source } from '../lib/types'

type Lens = 'all' | 'conflict' | 'detox' | 'bridge'
type User = {
  uid: string
  name: string
  avatar?: string
  headline?: string
  mode: 'host' | 'oauth'
}
type Selection = { kind: 'node' | 'cluster' | 'insight'; id: string }
type Quota = {
  APIID: string | number
  APIName: string
  RemainingQuota: number
  TotalQuota: number
}
const lenses: [Lens, string][] = [
  ['all', '全部皮层'],
  ['conflict', '突触交锋'],
  ['detox', '过期排毒'],
  ['bridge', '跨脑暗线'],
]
const views: [BrainView, string][] = [
  ['global', '全局'],
  ['left', '左脑'],
  ['right', '右脑'],
  ['top', '俯视'],
]
const currentYear = new Date().getFullYear()
async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    path,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  const result = await r
    .json()
    .catch(() => ({ error: '服务未返回可读取的数据。' }))
  if (!r.ok || result.error) throw Error(result.error || '请求失败，请重试。')
  return result as T
}
type StreamEvent = {
  message?: string
  error?: string
  graph?: Graph
  insight?: Insight
}
async function readEvents(
  path: string,
  body: unknown,
  onEvent: (event: StreamEvent) => void,
) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!res.ok)
    throw Error((await res.json().catch(() => ({}))).error || '请求失败。')
  if (!res.body) throw Error('浏览器未收到进度流。')
  const reader = res.body.getReader(),
    decoder = new TextDecoder()
  let buffer = '',
    completed = false
  function parse(line: string) {
    if (!line.startsWith('data:')) return
    const event = JSON.parse(line.slice(5).trim()) as StreamEvent
    if (event.error) throw Error(event.error)
    if (event.graph) completed = true
    onEvent(event)
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ''
      for (const line of lines) parse(line)
      if (done) {
        if (buffer) parse(buffer)
        break
      }
    }
    if (!completed) throw Error('连接已结束，尚未收到完整图谱。')
  } finally {
    reader.releaseLock()
  }
}
function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : '连接中断，请重试。'
}
function sourceYear(s: Source) {
  const t = s.saved && s.saved <= Date.now() / 1000 ? s.saved : s.created
  return t ? new Date(t * 1000).getUTCFullYear() : undefined
}

export default function Page() {
  const [user, setUser] = useState<User | null>(null),
    [configured, setConfigured] = useState(false)
  const [ready, setReady] = useState(false),
    [graph, setGraph] = useState<Graph | null>(null)
  const [lens, setLens] = useState<Lens>('all'),
    [view, setView] = useState<BrainView>('global'),
    [resetKey, reset] = useState(0)
  const [timeline, setTimeline] = useState(false),
    [year, setYear] = useState(currentYear)
  const [selection, select] = useState<Selection | null>(null),
    [choice, setChoice] = useState(0),
    [focusId, focus] = useState<string | null>(null)
  const [query, setQuery] = useState(''),
    [searchOpen, setSearchOpen] = useState(false)
  const [suggestions, setSuggestions] = useState<{
    uid: string
    items: string[]
    at: number
  } | null>(null)
  const [suggestionStatus, setSuggestionStatus] = useState('')
  const [dialog, setDialog] = useState<'oauth' | 'quota' | 'account' | null>(
      null,
    ),
    [quota, setQuota] = useState<Quota[] | null>(null),
    [quotaError, setQuotaError] = useState('')
  const [appId, setAppId] = useState(''),
    [appKey, setAppKey] = useState('')
  const [busy, setBusy] = useState(''),
    [progress, setProgress] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const search = useRef<HTMLInputElement>(null),
    panel = useRef<HTMLDivElement>(null),
    epoch = useRef(0),
    running = useRef(false)
  const active = graph?.insights.find(
    (i) => selection?.kind === 'insight' && i.id === selection.id,
  )
  const single = graph?.sources.find(
    (s) => selection?.kind === 'node' && s.id === selection.id,
  )
  const region = selection?.kind === 'cluster' ? selection.id : null
  const members = useMemo(
    () =>
      region
        ? graph?.sources.filter(
            (s) => s.cluster === region || s.region === region,
          ) || []
        : [],
    [region, graph],
  )
  const list =
    graph?.insights.filter((i) => lens === 'all' || i.kind === lens) || []
  const selectedIndex = list.findIndex((i) => i.id === active?.id)
  const winner = active?.verdicts?.[choice]?.winner || null
  const personal =
    graph?.sources.filter((s) => s.origin === 'personal').length ?? 0
  const adopted = graph?.insights.filter((i) => i.adopted).length ?? 0
  const clusterStats = graph?.clusters?.find((c) => c.name === region)
  const prompts =
    suggestions?.uid === user?.uid && suggestions
      ? suggestions.items
      : [...new Set(graph?.prompts ?? [])].slice(0, 4)
  useEffect(() => {
    if (
      !searchOpen ||
      !user ||
      (suggestions?.uid === user.uid && Date.now() - suggestions.at < 3600000)
    )
      return
    let mounted = true
    setSuggestionStatus('正在刷新')
    api<{ items: string[] }>('/api/prompts')
      .then(({ items }) => {
        if (mounted) {
          setSuggestions({ uid: user.uid, items, at: Date.now() })
          setSuggestionStatus('')
        }
      })
      .catch(() => {
        if (mounted) setSuggestionStatus('暂取构建时记录')
      })
    return () => {
      mounted = false
    }
  }, [searchOpen, user, suggestions])

  const selectInsight = useCallback((i: Insight) => {
    select({ kind: 'insight', id: i.id })
    setChoice(i.choice ?? 0)
    focus(i.id)
    panel.current?.scrollTo({ top: 0 })
  }, [])
  const loadGraph = useCallback(
    (g: Graph) => {
      setGraph(g)
      setLens('all')
      setTimeline(false)
      setYear(currentYear)
      const first =
        g.insights.find((i) => i.kind === 'conflict') || g.insights[0]
      if (first) selectInsight(first)
      else {
        select(null)
        focus(null)
      }
    },
    [selectInsight],
  )

  const build = useCallback(
    async (id: number) => {
      setProgress('请求同步知乎记忆')
      setBusy('build')
      setError('')
      await readEvents('/api/build', {}, (event) => {
        if (epoch.current !== id) return
        if (event.message) setProgress(event.message)
        if (event.graph) {
          loadGraph(event.graph)
          setNotice('已同步知乎记忆')
        }
      })
    },
    [loadGraph],
  )

  const restore = useCallback(
    async (id: number) => {
      const state = await api<{ user: User | null; oauthConfigured: boolean }>(
        '/api/session',
      )
      if (epoch.current !== id) return
      setUser(state.user)
      setConfigured(state.oauthConfigured)
      setReady(true)
      if (state.user) {
        const { graph: g } = await api<{ graph: Graph | null }>('/api/graph')
        if (epoch.current !== id) return
        if (g) loadGraph(g)
        else await build(id)
      }
    },
    [build, loadGraph],
  )

  useEffect(() => {
    const id = ++epoch.current
    running.current = true
    setBusy('loading')
    const authError = new URLSearchParams(window.location.search).get(
      'authError',
    )
    if (authError) {
      setError(authError)
      history.replaceState(null, '', window.location.pathname)
    }
    restore(id)
      .catch((e) => {
        if (epoch.current === id) setError(errorMessage(e))
      })
      .finally(() => {
        if (epoch.current === id) {
          setBusy('')
          setReady(true)
          running.current = false
        }
      })
    return () => {
      epoch.current++
    }
  }, [restore])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search.current?.focus()
      } else if (e.key === 'Escape') setSearchOpen(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(t)
  }, [notice])
  useEffect(() => {
    if (dialog !== 'oauth') setAppKey('')
  }, [dialog])

  async function run(task: string, fn: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(task)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy('')
      running.current = false
    }
  }
  function host() {
    void run('host', async () => {
      await api('/api/auth/host', {})
      setGraph(null)
      select(null)
      focus(null)
      setSuggestions(null)
      setDialog(null)
      await restore(++epoch.current)
    })
  }
  function login(e: FormEvent) {
    e.preventDefault()
    void run('oauth', async () => {
      const { url } = await api<{ url: string }>('/api/auth/zhihu/start', {
        appId: appId.trim() || undefined,
        appKey: appKey.trim() || undefined,
      })
      setAppKey('')
      window.location.assign(url)
    })
  }
  function logout() {
    void run('logout', async () => {
      await api('/api/auth/logout', {})
      epoch.current++
      setGraph(null)
      setUser(null)
      setSuggestions(null)
      select(null)
      focus(null)
      setDialog(null)
      setQuery('')
      setTimeline(false)
      setLens('all')
      setQuota(null)
    })
  }
  function sync() {
    setDialog(null)
    void run('build', () => build(epoch.current))
  }
  function showQuota() {
    setDialog('quota')
    setQuota(null)
    setQuotaError('')
    if (user)
      api<{ items: Quota[] }>('/api/quota')
        .then((r) => setQuota(r.items))
        .catch((e) => setQuotaError(errorMessage(e)))
  }
  function detect(
    question: string,
    mode: 'live' | 'challenge' | 'collision' = 'live',
    sourceIds?: string[],
  ) {
    const q = question.trim()
    if (!q) return
    setSearchOpen(false)
    search.current?.blur()
    if (!user) {
      setDialog('oauth')
      return
    }
    void run(mode, async () => {
      setProgress(
        mode === 'challenge' ? '正在检索近 90 天实测…' : '正在检索知乎证据…',
      )
      await readEvents(
        '/api/probe',
        { question: q, mode, sourceIds },
        (event) => {
          if (event.message) setProgress(event.message)
          if (event.graph && event.insight) {
            setGraph(event.graph)
            setLens('all')
            selectInsight(event.insight)
            setQuery(q)
            setTimeline(false)
            setDialog(null)
          }
        },
      )
    })
  }
  function onAdopt() {
    if (!active) return
    void run('adopt', async () => {
      const { graph: g } = await api<{ graph: Graph }>('/api/adopt', {
        id: active.id,
        choice,
      })
      setGraph(g)
      setNotice('已将当前处境与判断写入皮层')
    })
  }
  function changeLens(l: Lens) {
    setLens(l)
    const next = graph?.insights.find((i) => l === 'all' || l === i.kind)
    if (next) selectInsight(next)
    else {
      select(null)
      focus(null)
    }
  }
  function cruise(direction: number) {
    if (list.length)
      selectInsight(
        list[
          (Math.max(0, selectedIndex) + direction + list.length) % list.length
        ],
      )
  }
  function onSelect(id: string, kind: 'node' | 'cluster' | 'insight') {
    if (kind === 'insight') {
      const i = graph?.insights.find((x) => x.id === id)
      if (i) {
        if (lens !== 'all' && lens !== i.kind) setLens('all')
        selectInsight(i)
      }
    } else {
      select({ kind, id })
      focus(id)
      panel.current?.scrollTo({ top: 0 })
    }
  }
  function collide(a: string, b: string) {
    const pair = [a, b]
      .map(
        (k) =>
          graph?.sources
            .filter((s) => s.cluster === k || s.region === k)
            .sort((x, y) => (y.votes ?? 0) - (x.votes ?? 0))[0],
      )
      .filter((s): s is Source => Boolean(s))
    if (pair.length === 2)
      detect(
        `「${a}」与「${b}」的经验在什么条件下可以互相验证？`,
        'collision',
        pair.map((s) => s.id),
      )
  }

  const busyLabel = ['live', 'challenge', 'collision'].includes(busy)
    ? progress
    : busy === 'adopt'
      ? '正在写入皮层…'
      : ''
  const warning = graph?.warnings?.length ?? 0
  const total = graph?.sources.length ?? 0
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Mark />
          <span>
            知屿<span className="brand-dot">·</span>第二皮层
          </span>
          <small>ZhiCortex</small>
        </div>
        <div
          className="search-wrap"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setSearchOpen(false)
          }}
        >
          <form
            className="search-field"
            onSubmit={(e) => {
              e.preventDefault()
              detect(query)
            }}
          >
            <Icon name="search" size={16} />
            <input
              ref={search}
              value={query}
              maxLength={500}
              aria-label="前额叶实时探测"
              placeholder="输入现实纠结或知乎议题，激活前额叶…"
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button type="submit" disabled={!!busy} aria-label="开始推演">
                <Icon name="arrow" />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </form>
          {searchOpen && (
            <div className="search-pop">
              <strong>
                知乎热榜与推荐问题
                {user && suggestionStatus ? ' · ' + suggestionStatus : ''}
              </strong>
              {prompts.length ? (
                prompts.map((p) => (
                  <button
                    key={p}
                    onClick={() => {
                      setQuery(p)
                      detect(p)
                    }}
                  >
                    <span>{p}</span>
                    <Icon name="arrow" size={14} />
                  </button>
                ))
              ) : (
                <p>
                  {user
                    ? '当前图谱暂无推荐问题，可输入议题探测。'
                    : '连接知乎后可读取热榜与个性化推荐。'}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="header-tools">
          <button className="quota-button" onClick={showQuota}>
            <Icon name="pulse" />
            <span>API 溯源与配额</span>
          </button>
          <i className="v-rule" />
          <button
            className="account-button"
            onClick={() => setDialog(user ? 'account' : 'oauth')}
          >
            {user?.avatar ? (
              <img src={user.avatar} alt="" className="avatar" />
            ) : (
              <span className="avatar">
                <Icon name="person" size={14} />
              </span>
            )}
            <span>{user ? user.name : '连接知乎'}</span>
            <Icon name="down" size={12} />
          </button>
        </div>
      </header>

      <div className="workspace">
        <section className="stage" aria-label="三维认知连接组">
          <div className="stage-heading">
            <div>
              <div className="atlas-kicker">
                <span className="line-mark" />
                CORTICAL ATLAS
              </div>
              <h1>认知连接组</h1>
            </div>
            <div className="status-pill">
              <i className={graph ? 'online' : ''} />
              {busy === 'build' ? '同步中' : graph ? '图谱已连接' : '解剖预览'}
            </div>
          </div>
          <div className="lens-toolbar" aria-label="皮层透镜">
            {lenses.map(([l, name]) => (
              <button
                aria-pressed={lens === l}
                key={l}
                onClick={() => changeLens(l)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="atlas-area">
            <div className="atlas-viewport">
              <Brain
                graph={graph}
                lens={lens}
                view={view}
                resetKey={resetKey}
                year={timeline ? year : null}
                selectedId={selection?.id ?? null}
                winningId={winner}
                choice={choice}
                focusId={focusId}
                onSelect={onSelect}
                onCollide={collide}
              />
            </div>
            {busy === 'build' && (
              <div className="build-overlay" role="status">
                <div className="building-line" />
                <strong>正在构建认知连接组</strong>
                <span>{progress}</span>
              </div>
            )}
          </div>
          <div className="stage-bottom">
            {graph ? (
              <div className="stage-legend">
                <span>
                  <i className="dot private-dot" />
                  本人收藏 <b>{personal}</b>
                </span>
                <span>
                  <i className="dot community-dot" />
                  社区外延 <b>{total - personal}</b>
                </span>
                <span>
                  <i className="dot signal-dot" />
                  待校准信标
                </span>
                <span>
                  <i className="dot active-dot" />
                  激活回路
                </span>
              </div>
            ) : (
              <div className="stage-legend">
                <span className="preview-caption">
                  <Icon name="layers" size={14} />
                  参数化双半球解剖模型
                </span>
                <span>连接后可查看个人记忆突触</span>
              </div>
            )}
            <div className="view-row">
              <div className="view-selector">
                <Icon name="cube" size={16} />
                {views.map(([v, label]) => (
                  <button
                    key={v}
                    aria-pressed={v === view}
                    onClick={() => {
                      setView(v)
                      reset((n) => n + 1)
                    }}
                  >
                    {label}
                  </button>
                ))}
                <button
                  aria-label="重置视角"
                  title="重置视角"
                  onClick={() => {
                    setView('global')
                    reset((n) => n + 1)
                  }}
                >
                  <Icon name="rotate" size={14} />
                </button>
              </div>
              <button
                className={'time-btn' + (timeline ? ' on' : '')}
                aria-expanded={timeline}
                onClick={() => setTimeline(!timeline)}
              >
                <Icon name="history" size={15} />
                皮层时间轴
              </button>
            </div>
            {timeline && (
              <div className="time-track">
                <label htmlFor="year">2015</label>
                <input
                  id="year"
                  aria-label="皮层可见年份上限"
                  type="range"
                  min={2015}
                  max={currentYear}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                />
                <output>{year}</output>
                <span>
                  {graph
                    ? graph.sources.filter((s) => {
                        const sy = sourceYear(s)
                        return sy !== undefined && sy <= year
                      }).length + ' 篇有日期证据'
                    : '待连接'}
                </span>
              </div>
            )}
          </div>
        </section>

        <aside className="chamber">
          <div className="chamber-head">
            <span>
              <Icon name="scan" size={18} />
              突触推演舱
            </span>
            {active && (
              <div className="cruise">
                <button
                  disabled={list.length < 2}
                  onClick={() => cruise(-1)}
                  aria-label="上一处信标"
                >
                  <Icon name="left" size={14} />
                </button>
                <span>
                  {String(selectedIndex + 1).padStart(2, '0')} /{' '}
                  {String(list.length).padStart(2, '0')}
                </span>
                <button
                  disabled={list.length < 2}
                  onClick={() => cruise(1)}
                  aria-label="下一处信标"
                >
                  <Icon name="right" size={14} />
                </button>
              </div>
            )}
          </div>
          <div className="panel-scroll" ref={panel}>
            {busyLabel && (
              <div className="work-status" role="status">
                <span className="spinner" />
                {busyLabel}
              </div>
            )}
            {error && (
              <div className="error-box" role="alert">
                <span>{error}</span>
                <button
                  className="icon-btn"
                  onClick={() => setError('')}
                  aria-label="关闭错误提示"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            )}
            {!user ? (
              <Intro
                oauth={() => setDialog('oauth')}
                host={host}
                busy={!ready || !!busy}
              />
            ) : !graph ? (
              <div className="empty-state">
                <Icon name="pulse" size={24} />
                <h2>
                  {busy === 'build' ? '正在连接你的记忆' : '等待收藏同步'}
                </h2>
                <p>
                  {busy === 'build'
                    ? progress
                    : '从知乎收藏夹开始，读取真实原帖并建立脑区与证据的关联。'}
                </p>
                {!busy && (
                  <button className="btn" onClick={sync}>
                    <Icon name="rotate" />
                    重新同步知乎记忆
                  </button>
                )}
              </div>
            ) : active ? (
              <>
                <div className={'module-kicker ' + active.kind}>
                  <span className="small-dash" />
                  {kinds[active.kind]}
                  {active.adopted && <span className="adopt-tag">已重塑</span>}
                </div>
                <InsightPanel
                  key={active.id}
                  graph={graph}
                  insight={active}
                  choice={choice}
                  setChoice={setChoice}
                  onLocate={focus}
                  onAdopt={onAdopt}
                  onChallenge={() =>
                    detect(active.title, 'challenge', active.sources)
                  }
                  onNext={() => cruise(1)}
                  busy={!!busy}
                  count={list.length}
                />
              </>
            ) : single ? (
              <SourcePanel
                source={single}
                onProbe={() => detect(single.title, 'live', [single.id])}
                busy={!!busy}
              />
            ) : region ? (
              <div className="region-panel">
                <div className="module-kicker">
                  {clusterStats ? '议题核团' : '宏观脑区'}
                </div>
                <h2>{region}</h2>
                <p>
                  {members.length} 篇真实证据
                  {clusterStats && ' · ' + clusterStats.region}
                  {clusterStats?.medianAgeYears != null &&
                    ' · 私藏原帖中位年龄 ' +
                      clusterStats.medianAgeYears +
                      ' 年'}
                </p>
                {!!members.length && (
                  <button
                    className="btn region-probe"
                    disabled={!!busy}
                    onClick={() =>
                      detect(members[0].title, 'live', [members[0].id])
                    }
                  >
                    <Icon name="pulse" />
                    围绕核团证据发起探测
                  </button>
                )}
                {members.map((s) => (
                  <button
                    className="region-source"
                    key={s.id}
                    onClick={() => onSelect(s.id, 'node')}
                  >
                    <span>{s.title}</span>
                    <Icon name="right" size={14} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <Icon name="layers" size={24} />
                <h2>
                  暂无
                  {lens === 'all'
                    ? '可验证的信标'
                    : lenses.find((l) => l[0] === lens)?.[1]}
                </h2>
                <p>可以点选脑内原帖，或在顶部输入你的议题继续探测。</p>
                {warning > 0 && (
                  <button className="btn" onClick={showQuota}>
                    查看构建记录
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      <footer className="statusbar">
        <div>
          <i className={'status-light ' + (graph ? 'online' : '')} />
          {graph ? '知乎图谱已就绪' : user ? '知乎已连接' : '知乎尚未连接'}
          <span className="footer-div" />{' '}
          <span className="desktop-inline">
            拖动旋转 · 滚轮缩放{graph ? ' · Shift + 点选两个核团碰撞' : ''}
          </span>
        </div>
        <div>
          {graph ? (
            <>
              <span>已重塑 {adopted} 处</span>
              <span className="footer-div" />
              <span>
                {new Date(graph.builtAt).toLocaleString('zh-CN', {
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                同步
              </span>
              {warning > 0 && (
                <button onClick={showQuota}>构建提示 {warning}</button>
              )}
            </>
          ) : (
            <span>数据源 · 知乎开放平台</span>
          )}
        </div>
      </footer>
      {notice && (
        <div className="toast" role="status">
          <Icon name="check" />
          {notice}
        </div>
      )}
      {dialog && (
        <Drawer
          title={
            dialog === 'oauth'
              ? '连接知乎'
              : dialog === 'account'
                ? '当前知乎会话'
                : 'API 溯源与配额'
          }
          onClose={() => setDialog(null)}
        >
          {dialog === 'oauth' ? (
            <>
              <div className="module-kicker">
                <span className="small-dash" />
                OAuth 2.0
              </div>
              <h3>授权你的知乎账号</h3>
              <p>
                使用赛事下发的应用凭证打开知乎授权页。授权完成后，在这里构建自己的第二皮层。
              </p>
              <form className="oauth-form" onSubmit={login}>
                <label>
                  App ID
                  <input
                    autoComplete="off"
                    value={appId}
                    onChange={(e) => setAppId(e.target.value)}
                    placeholder={configured ? '已配置，可覆盖' : '输入应用 ID'}
                    required={!configured || !!appKey}
                  />
                </label>
                <label>
                  App Key
                  <input
                    type="password"
                    autoComplete="off"
                    value={appKey}
                    onChange={(e) => setAppKey(e.target.value)}
                    placeholder={configured ? '已配置，可覆盖' : '输入应用密钥'}
                    required={!configured || !!appId}
                  />
                </label>
                {error && (
                  <p className="inline-error" role="alert">
                    {error}
                  </p>
                )}
                <button className="btn blue" disabled={!!busy} type="submit">
                  前往知乎授权 <Icon name="external" />
                </button>
              </form>
              <div className="drawer-section">
                <h3>直连宿主账号</h3>
                <p>使用服务端已绑定的知乎账号，读取该账号的真实收藏与关注。</p>
                <button className="btn w-full" disabled={!!busy} onClick={host}>
                  <Icon name="link" />
                  以当前绑定知乎账号直连进入外脑
                </button>
              </div>
            </>
          ) : dialog === 'account' ? (
            <>
              <div className="profile">
                <span className="profile-mark">
                  <Icon name="person" size={28} />
                </span>
                <div>
                  <h3>{user?.name}</h3>
                  <p>
                    {user?.mode === 'oauth'
                      ? '知乎 OAuth 2.0'
                      : '服务端绑定账号'}
                  </p>
                </div>
              </div>
              {user?.headline && <p>{user.headline}</p>}
              <div className="drawer-buttons">
                <button onClick={sync} disabled={!!busy}>
                  <Icon name="rotate" />
                  增量同步 · 重新计算
                </button>
                <button onClick={() => setDialog('oauth')} disabled={!!busy}>
                  <Icon name="key" />
                  切换账号
                </button>
                <button onClick={logout} disabled={!!busy}>
                  <Icon name="logout" />
                  退出当前会话
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="quota-section">
                <h3>今日接口额度</h3>
                {!user ? (
                  <p>连接知乎账号后可查询实时剩余额度。</p>
                ) : quotaError ? (
                  <p className="inline-error">{quotaError}</p>
                ) : quota ? (
                  <div className="quota-list">
                    {quota.map((q, i) => (
                      <div key={q.APIID ?? i}>
                        <div>
                          <span>{q.APIName}</span>
                          <b>
                            {q.RemainingQuota} <small>/ {q.TotalQuota}</small>
                          </b>
                        </div>
                        <progress
                          max={q.TotalQuota || 1}
                          value={q.RemainingQuota}
                          aria-label={q.APIName + '剩余配额'}
                        />
                      </div>
                    ))}
                    {!quota.length && <p>接口未返回额度条目。</p>}
                  </div>
                ) : (
                  <p role="status">正在查询知乎实时配额…</p>
                )}
              </div>
              <div className="drawer-section">
                <h3>脑图的数据来源</h3>
                <p>细纤维显示脑回的纹理，较粗的彩线连接原帖、话题和领域。点击话题可以展开它的来源连线。</p>
                <p>
                  脑图外形改编自 Anderson Winkler 的{' '}
                  <a href="https://brainder.org/research/brain-for-blender/" target="_blank" rel="noreferrer">
                    Brain for Blender
                  </a>
                  {' · '}
                  <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noreferrer">
                    CC BY-SA 3.0
                  </a>
                </p>
                {graph ? (
                  <>
                    <dl className="provenance">
                      <dt>最近构建</dt>
                      <dd>{new Date(graph.builtAt).toLocaleString('zh-CN')}</dd>
                      <dt>真实原帖</dt>
                      <dd>{total} 篇</dd>
                      <dt>已重塑突触</dt>
                      <dd>{adopted} 处</dd>
                    </dl>
                    {graph.provenance.map((p, k) => (
                      <div key={k} className="trace-line">
                        {p}
                      </div>
                    ))}
                    {warning > 0 && (
                      <div className="trace-warnings">
                        <h4>构建提示</h4>
                        {graph.warnings.map((w, k) => (
                          <p key={k}>{w}</p>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <p>图谱构建后将显示请求来源、构建时间与重塑记录。</p>
                )}
              </div>
            </>
          )}
        </Drawer>
      )}
    </main>
  )
}
