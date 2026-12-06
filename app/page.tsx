'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import Brain, { type BrainView } from '../components/Brain'
import { useCollectionChat } from '../components/CopilotChat'
import KanshanBot, { guideFor, type BotContext } from '../components/KanshanBot'
import TimelineRiver, { datedSources, PeriodPanel, periodTitle, type Period } from '../components/TimelineRiver'
import { TimelineBar, YearPanel } from '../components/TimelineBar'
import { OAuthForm } from '../components/OAuthForm'
import { highlightFor } from '../lib/qa-retrieval'
import Drawer from '../components/Drawer'
import { Icon, Mark } from '../components/Icon'
import { atlasOverview, NodeDetailPanel, OverviewPanel, InsightPanel, Intro, kinds, SourcePanel } from '../components/Panel'
import { makeLayout } from '../components/cortex-layout'
import { domainOf, type Theme } from '../lib/domains'
import { lensNames, matchesLens, practicalConflict, sourceYear, timelineBasis, timelineYears, type Lens } from '../lib/insight-lens'
import type { ChatTurn, Graph, Insight, Source } from '../lib/types'

type User = {
  uid: string
  name: string
  avatar?: string
  headline?: string
  mode: 'host' | 'oauth'
}
type Selection = { kind: 'node' | 'cluster' | 'insight'; id: string; level?: 1 | 2 }
type Quota = {
  APIID: string | number
  APIName: string
  RemainingQuota: number
  TotalQuota: number
}
const lenses = Object.entries(lensNames) as [Lens, string][]
const lensDescriptions: Record<Lens, string> = {
  all: '查看脑区、话题与高赞回答。',
  conflict: '比较不同建议，找到适合当前处境的观点。',
  detox: '用近期讨论复核早期收藏的结论。',
  bridge: '在不同领域的回答里寻找共通规律。',
}
const views: [BrainView, string][] = [
  ['global', '全局'],
  ['left', '左脑'],
  ['right', '右脑'],
  ['top', '俯视'],
]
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
function scrollPanelToTop(panel: HTMLDivElement | null, revealOnMobile: boolean) {
  if (!panel) return
  if (revealOnMobile && window.matchMedia('(max-width: 800px)').matches)
    panel.scrollIntoView({ block: 'start' })
  else panel.scrollTo({ top: 0 })
}

export default function Page() {
  const [theme, setTheme] = useState<Theme>('light')
  const [themeReady, setThemeReady] = useState(false)
  useEffect(() => {
    try {
      if (localStorage.getItem('zhicortex_theme') === 'dark') setTheme('dark')
    } catch { /* Storage can be unavailable in private browsing. */ }
    setThemeReady(true)
  }, [])
  useEffect(() => {
    if (!themeReady) return
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('zhicortex_theme', theme)
    } catch { /* The current tab can still switch themes. */ }
  }, [theme, themeReady])

  const [user, setUser] = useState<User | null>(null),
    [configured, setConfigured] = useState(false)
  const [ready, setReady] = useState(false),
    [savedGraph, setGraph] = useState<Graph | null>(null)
  const chat = useCollectionChat(user?.uid)
  const [botOpen, setBotOpen] = useState(false)
  const [selection, select] = useState<Selection | null>(null),
    [choice, setChoice] = useState(0),
    [focusId, focus] = useState<string | null>(null)
  const supplements = useMemo(() => chat.turns.flatMap((t) => t.evidence ?? []), [chat.turns])
  const graph = useMemo(() => {
    if (!savedGraph || !supplements.length) return savedGraph
    const known = new Set(savedGraph.sources.map((s) => s.id))
    // An archived citation can be located after a refresh without adding old bookmarks to the overview.
    const referenced = new Set(chat.markers.map((c) => c.id))
    if (selection?.kind === 'node') referenced.add(selection.id)
    const missing = supplements.filter((s) => {
      if (!referenced.has(s.id) || known.has(s.id)) return false
      known.add(s.id)
      return true
    })
    return missing.length
      ? { ...savedGraph, sources: [...savedGraph.sources, ...missing] }
      : savedGraph
  }, [savedGraph, supplements, chat.markers, selection])
  const [lens, setLens] = useState<Lens>('all'),
    [view, setView] = useState<BrainView>('global'),
    [resetKey, reset] = useState(0)
  const [personalOnly, setPersonalOnly] = useState(false)
  const [timeline, setTimeline] = useState(true),
    [selectedYear, setYear] = useState<number | null>(null)
  const [stage, setStage] = useState<'brain' | 'time'>('brain')
  const [period, setPeriod] = useState<Period | null>(null)
  const [pane, setPane] = useState<'insights' | 'year'>('insights')
  const [locateKey, bumpLocate] = useState(0)
  const [located, setLocated] = useState<string | null>(null)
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
  const [savedAppId, setSavedAppId] = useState(''), [callbackUrl, setCallbackUrl] = useState('')
  const [busy, setBusy] = useState(''),
    [progress, setProgress] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const stageElement = useRef<HTMLElement>(null)
  const search = useRef<HTMLInputElement>(null),
    panel = useRef<HTMLDivElement>(null),
    epoch = useRef(0),
    running = useRef(false)
  const basis = useMemo(() => timelineBasis(graph?.sources ?? []), [graph])
  const scopedSources = useMemo(() => {
    const sources = graph?.sources ?? []
    return personalOnly ? sources.filter(s => s.origin === 'personal') : sources
  }, [graph, personalOnly])
  const series = useMemo(() => timelineYears(scopedSources, basis), [scopedSources, basis])
  const year = selectedYear !== null && series
    ? Math.max(series.minYear, Math.min(selectedYear, series.maxYear))
    : null
  const cutoff = stage === 'brain' && timeline ? year : null
  const visibleSources = useMemo(() => {
    const sources = new Map<string, Source>()
    for (const s of scopedSources) {
      if (cutoff != null && (sourceYear(s, basis) ?? Infinity) > cutoff) continue
      sources.set(s.id, s)
    }
    return sources
  }, [scopedSources, basis, cutoff])
  const visibleInsights = useMemo(
    () =>
      graph?.insights.filter((i) => {
        const a = visibleSources.get(i.sources[0])
        const b = visibleSources.get(i.sources[1])
        return a && b && (i.kind !== 'bridge' || a.side !== b.side)
      }) ?? [],
    [graph, visibleSources],
  )
  const list = useMemo(
    () => visibleInsights.filter((i) => matchesLens(lens, i.kind)),
    [visibleInsights, lens],
  )
  const lensCounts = useMemo(() => {
    const counts = { all: visibleInsights.length, conflict: 0, detox: 0, bridge: 0 }
    for (const i of visibleInsights) counts[i.kind === 'live' ? 'conflict' : i.kind]++
    return counts
  }, [visibleInsights])
  const active = list.find(
    (i) => selection?.kind === 'insight' && i.id === selection.id,
  )
  const single =
    selection?.kind === 'node' ? visibleSources.get(selection.id) : null
  const region = selection?.kind === 'cluster' ? selection.id : null
  const layout = useMemo(() => makeLayout(graph, basis), [graph, basis])
  const available = useMemo(() => [...visibleSources.values()], [visibleSources])
  const atlas = useMemo(() => atlasOverview(available, layout.byId), [available, layout])
  const node = region ? atlas.nodes.get(region) : undefined
  const riverEvents = useMemo(() => stage === 'time'
    ? datedSources(scopedSources, basis, s => layout.byId.get(s.id)?.domain ?? s.region ?? s.cluster)
    : [], [stage, scopedSources, basis, layout])
  const selectedId = active?.id ?? single?.id ?? region
  const selectedIndex = list.findIndex((i) => i.id === active?.id)
  const winner = active && practicalConflict(active) ? active.verdicts?.[choice]?.winner : null
  const personal =
    graph?.sources.filter((s) => s.origin === 'personal').length ?? 0
  const markerRows = chat.markers
  const focused = markerRows.length ? chat.focused : located
  const lit = (markerRows.length ? markerRows.map((c) => c.id) : located ? [located] : []).flatMap(
    (id) => {
      const site = layout.byId.get(id)
      return site ? [{ id, domain: site.domain ?? '', cluster: site.cluster?.id ?? '' }] : []
    },
  )
  const highlight = lit.length ? highlightFor(lit, focused) : null
  const favoriteRegion = atlas.regions.reduce<typeof node>(
    (best, r) => (!best || r.saved > best.saved ? r : best),
    undefined,
  )
  function currentContext(): BotContext {
    if (!user) return { kind: 'guest', label: '', personal }
    if (!graph) return { kind: 'waiting', label: '', personal }
    if (single) return { kind: 'post', label: single.title, id: single.id, personal }
    if (stage === 'time' && period) return { kind: 'period', label: periodTitle(period), personal }
    if (pane === 'year' && year !== null) return { kind: 'period', label: year + ' 年', personal }
    if (node) return { kind: 'node', label: node.site.label, id: node.site.id, personal }
    if (active) return { kind: 'insight', label: active.title, id: active.id, personal }
    if (lens !== 'all' && stage === 'brain') return { kind: 'lens', label: lensNames[lens], personal }
    return { kind: 'overview', label: favoriteRegion?.site.label ?? '收藏', personal }
  }
  const botContext = currentContext()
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
        if (mounted) setSuggestionStatus('显示上次同步的问题')
      })
    return () => {
      mounted = false
    }
  }, [searchOpen, user, suggestions])

  const selectInsight = useCallback((i: Insight, revealPanel = false) => {
    setPane('insights')
    setLocated(null)
    select({ kind: 'insight', id: i.id })
    setChoice(i.choice ?? 0)
    focus(i.id)
    scrollPanelToTop(panel.current, revealPanel)
  }, [])
  const showOverview = useCallback((revealPanel = false) => {
    setPane('insights')
    setLocated(null)
    select(null)
    focus(null)
    reset((n) => n + 1)
    scrollPanelToTop(panel.current, revealPanel)
  }, [])
  const loadGraph = useCallback(
    (g: Graph) => {
      setGraph(g)
      setStage('brain')
      setPeriod(null)
      setLens('all')
      setTimeline(true)
      setPersonalOnly(false)
      setYear(null)
      showOverview()
    },
    [showOverview],
  )

  const build = useCallback(
    async (id: number) => {
      setProgress('正在同步知乎收藏…')
      setBusy('build')
      setError('')
      await readEvents('/api/build', {}, (event) => {
        if (epoch.current !== id) return
        if (event.message) setProgress(event.message)
        if (event.graph) {
          loadGraph(event.graph)
          setNotice('已同步知乎收藏')
        }
      })
    },
    [loadGraph],
  )

  const restore = useCallback(
    async (id: number) => {
      const state = await api<{ user: User | null; oauthConfigured: boolean; savedAppId?: string; callbackUrl?: string }>(
        '/api/session',
      )
      if (epoch.current !== id) return
      setUser(state.user)
      setConfigured(state.oauthConfigured)
      setSavedAppId(state.savedAppId ?? '')
      setCallbackUrl(state.callbackUrl ?? '')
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
      chat.cancel()
      setBotOpen(false)
      setStage('brain')
      setPane('insights')
      setLocated(null)
      setGraph(null)
      select(null)
      focus(null)
      setSuggestions(null)
      setDialog(null)
      await restore(++epoch.current)
    })
  }
  function login(appId?: string, appKey?: string) {
    void run('oauth', async () => {
      const { url } = await api<{ url: string }>('/api/auth/zhihu/start', {
        appId, appKey,
      })
      window.location.assign(url)
    })
  }
  function logout() {
    void run('logout', async () => {
      await api('/api/auth/logout', {})
      epoch.current++
      chat.cancel()
      setBotOpen(false)
      setStage('brain')
      setPane('insights')
      setLocated(null)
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
    chat.cancel()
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
    mode: 'live' | 'challenge' = 'live',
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
            setStage('brain')
            chat.clear()
            setLens(event.insight.kind === 'live' ? 'conflict' : event.insight.kind)
            selectInsight(event.insight)
            setQuery(q)
            setPersonalOnly(false)
            setYear(null)
            setDialog(null)
          }
        },
      )
    })
  }
  function changeLens(l: Lens) {
    chat.clear()
    setLens(l)
    showOverview()
  }
  function cruise(direction: number) {
    chat.clear()
    if (list.length)
      selectInsight(
        list[
          (Math.max(0, selectedIndex) + direction + list.length) % list.length
        ],
        true,
      )
  }
  function onSelect(id: string, kind: Selection['kind'], revealPanel = false, level?: 1 | 2) {
    chat.clear()
    setPane('insights')
    setLocated(null)
    if (kind === 'cluster') setLens('all')
    if (kind === 'insight') {
      const i = graph?.insights.find((x) => x.id === id)
      if (i) {
        if (!matchesLens(lens, i.kind)) setLens('all')
        selectInsight(i, revealPanel)
      }
    } else {
      select({ kind, id, level })
      bumpLocate(n => n + 1)
      focus(id)
      scrollPanelToTop(panel.current, revealPanel)
    }
  }
  function changeStage(next: 'brain' | 'time') {
    if (next === stage) return
    chat.clear()
    setStage(next)
    setPeriod(null)
    showOverview()
  }
  function showPeriod(p: Period) {
    setPeriod(p)
    select(null)
    setPane('insights')
    scrollPanelToTop(panel.current, false)
  }
  function showEvidence() {
    setBotOpen(true)
    setStage('brain')
    setYear(null)
    setPersonalOnly(false)
    setLocated(null)
    setPane('insights')
    revealBrain()
  }
  function revealBrain() {
    if (window.matchMedia('(max-width: 800px)').matches)
      stageElement.current?.scrollIntoView({ block: 'start' })
  }
  function askCollection(q: string) {
    if (!graph || !chat.ready || chat.pending) return
    const previous = chat.turns.at(-1)?.result
    const contextual =
      guideFor(botContext).prompts.includes(q) ||
      q.includes(botContext.label) ||
      /这篇|这个话题|这一时期|两篇原帖/.test(q)
    let ids: string[]
    if (
      previous &&
      (previous.followUps.includes(q) || /那我|展开|第\s*[0-9一二三四五六]+\s*点/.test(q))
    )
      ids = previous.citations.map((c) => c.id)
    else if (!contextual) ids = []
    else if (single) ids = [single.id]
    else if (stage === 'time' && period)
      ids = riverEvents
        .filter((e) => e.month >= period.start && e.month < period.start + period.months)
        .sort(
          (a, b) =>
            Number(b.source.origin === 'personal') - Number(a.source.origin === 'personal') ||
            (b.source.votes ?? 0) - (a.source.votes ?? 0),
        )
        .slice(0, 8)
        .map((e) => e.source.id)
    else if (pane === 'year' && year !== null)
      ids = (series?.byYear.get(year) ?? []).slice(0, 8).map((s) => s.id)
    else if (active) ids = active.sources
    else if (node) ids = node.posts.slice(0, 8).map((s) => s.id)
    else if (lens !== 'all' && q.includes(lensNames[lens]))
      ids = list.slice(0, 4).flatMap((i) => i.sources)
    else
      ids = q.includes(botContext.label)
        ? (favoriteRegion?.posts ?? []).slice(0, 8).map((s) => s.id)
        : []
    showEvidence()
    void chat.askQuestion(graph, q, contextual ? (selectedId ?? undefined) : undefined, ids)
  }
  function focusCitation(turn: ChatTurn, id: string) {
    showEvidence()
    chat.activate(turn, id)
  }
  function riverLocate(id: string) {
    const site = layout.byId.get(id)
    if (!site) return
    setStage('brain')
    setYear(null)
    setLens('all')
    onSelect(site.id, site.kind, false, site.level)
    revealBrain()
  }
  function locatePost(id: string) {
    chat.clear()
    if (stage === 'time') {
      setStage('brain')
      setYear(null)
    }
    setLens('all')
    setLocated(id)
    focus(id)
    bumpLocate((k) => k + 1)
    revealBrain()
  }
  function toggleScope() {
    chat.clear()
    setPersonalOnly(!personalOnly)
    if (pane === 'insights') showOverview()
  }
  function changeYear(next: number | null) {
    chat.clear()
    setYear(next)
    setLocated(null)
    if (pane !== 'year' || next === null) setPane('insights')
    select(null)
    focus(null)
  }
  const busyLabel = ['live', 'challenge'].includes(busy) ? progress : ''
  const warning = graph?.warnings?.length ?? 0
  const total = graph?.sources.length ?? 0
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Mark />
          <span>MindScope</span>
          <small title="基于知乎收藏的个人脑图及知识管理助手">基于知乎收藏的个人脑图及知识管理助手</small>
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
              aria-label="搜索问题或话题"
              placeholder="输入问题或话题，对照收藏与知乎高赞回答"
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className="search-submit" disabled={!!busy || !query.trim()}>
              推演
            </button>
          </form>
          {searchOpen && (
            <div className="search-pop">
              <strong>
                知乎热议与延伸问题
                {user && suggestionStatus ? ' · ' + suggestionStatus : ''}
              </strong>
              {prompts.length ? (
                prompts.slice(0, 4).map((p, index) => (
                  <button
                    key={p}
                    onClick={() => {
                      setQuery(p)
                      detect(p)
                    }}
                  >
                    <span className="search-rank">{index + 1}</span>
                    <span>{p}</span>
                    <Icon name="arrow" size={14} />
                  </button>
                ))
              ) : (
                <p>
                  {user
                    ? '暂无推荐问题，可直接输入你想了解的话题。'
                    : '连接知乎后可读取热榜与个性化推荐。'}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="header-tools">
          <button className="theme-toggle" title="切换浅色与深色模式" aria-label="切换浅色与深色模式"
            aria-pressed={theme === 'dark'} onClick={() => setTheme(current => current === 'light' ? 'dark' : 'light')}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} />
            {theme === 'dark' ? '浅色' : '深色'}
          </button>
          <button
            className="quota-button"
            onClick={showQuota}
            aria-label="数据与额度"
          >
            <Icon name="pulse" />
            <span>数据与额度</span>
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
        <section ref={stageElement} className="stage" aria-label={stage === 'time' ? '收藏时间轴' : '三维知识脑图'}>
          <div className="stage-heading">
            <h1>个人知识脑图</h1>
            {graph && <div className="stage-switch" role="group" aria-label="图谱视图">
              <button aria-pressed={stage === 'brain'} onClick={() => changeStage('brain')}><Icon name="cube"/> 三维脑图</button>
              <button aria-pressed={stage === 'time'} onClick={() => changeStage('time')}><Icon name="history"/> 收藏时间轴</button>
            </div>}
            <span className="atlas-meta">
              {busy === 'build' ? (
                '正在同步知乎收藏…'
              ) : graph ? (
                <>共 <b>{total.toLocaleString('zh-CN')}</b> 篇回答 · 我的收藏 {personal.toLocaleString('zh-CN')} · 知乎补充 {(total - personal).toLocaleString('zh-CN')}</>
              ) : (
                '全脑解剖预览'
              )}
            </span>
          </div>
          {stage === 'brain' ? <div className="lens-toolbar" role="group" aria-label="洞察分类">
            {lenses.map(([l, name]) => (
              <button
                aria-pressed={lens === l}
                key={l}
                onClick={() => changeLens(l)}
              >
                {name}{graph && l !== 'all' && <span className="lens-count">{lensCounts[l]}</span>}
              </button>
            ))}
          </div> : <div className="river-scope"><span>{basis === 'saved' ? '收藏年份' : '内容年份'} · {riverEvents.length.toLocaleString('zh-CN')} 篇有日期</span>
            <button className={'time-btn' + (personalOnly ? ' on' : '')} aria-pressed={personalOnly} onClick={toggleScope}>仅看收藏</button></div>}
          <div className="atlas-area">
            {stage === 'time' ? <TimelineRiver theme={theme} events={riverEvents} selected={single?.id ?? null}
              onPeriod={showPeriod} onPost={id => {
                const event = riverEvents.find(e => e.source.id === id)
                if (event) setPeriod({start:event.month,months:1})
                onSelect(id,'node')
              }}/> : <div className="atlas-viewport">
              <Brain
                theme={theme}
                graph={graph}
                layout={layout}
                personalOnly={personalOnly}
                lens={markerRows.length ? 'all' : lens}
                view={view}
                resetKey={resetKey}
                year={cutoff}
                citations={markerRows}
                activeHighlight={highlight}
                focusKey={markerRows.length ? chat.focusKey : locateKey}
                selectedId={markerRows.length ? null : selectedId}
                winningId={markerRows.length ? null : winner}
                choice={choice}
                focusId={highlight?.focusedId ?? (selectedId ? focusId : null)}
                onSelect={(id, kind, level) => {
                  const turn = markerRows.length && chat.turns.find(t => t.key === chat.turnKey)
                  if (turn && turn.result?.citations.some(c => c.id === id)) focusCitation(turn, id)
                  else onSelect(id, kind, true, level)
                }}
              />
            </div>}
            {busy === 'build' && (
              <div className="build-overlay" role="status">
                <div className="building-line" />
                <strong>正在构建知识脑图</strong>
                <span>{progress}</span>
              </div>
            )}
          </div>
          {stage === 'brain' && <div className="stage-bottom">
            {graph ? (
              <div className="stage-legend">
                <span>
                  <i className="dot private-dot" />
                  我的收藏 <b>{personal}</b>
                </span>
                <span title="为对照分歧或补充新近进展自动关联的知乎高赞回答">
                  <i className="dot community-dot" />
                  知乎补充 <b>{total - personal}</b>
                </span>
                <span>
                  <i className="dot signal-dot" />
                  洞察信标
                </span>
                <span>
                  <i className="dot active-dot" />
                  当前聚焦
                </span>
              </div>
            ) : (
              <div className="stage-legend">
                <span>
                  <Icon name="layers" size={14} />
                  全脑星图 · 左脑理工科研 · 右脑商业人文 · 小脑与脑干
                </span>
              </div>
            )}
            <div className="view-row">
              <div className="view-selector" role="group" aria-label="脑图视角">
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
              {graph && (
                <div className="stage-filters">
                  <button
                    className={'time-btn' + (personalOnly ? ' on' : '')}
                    aria-pressed={personalOnly}
                    onClick={toggleScope}
                  >
                    仅看收藏
                  </button>
                  <button
                    className={'time-btn' + (timeline ? ' on' : '')}
                    aria-expanded={timeline}
                    onClick={() => { setTimeline(!timeline); if (timeline && year !== null) changeYear(null) }}
                  >
                    <Icon name="history" size={15} />
                    按年份回看
                  </button>
                </div>
              )}
            </div>
            {graph && timeline && (
              <TimelineBar series={series} year={year} onYear={changeYear}
                onOpen={() => { setPane('year'); select(null); setLocated(null); scrollPanelToTop(panel.current, true) }} />
            )}
          </div>}
        </section>

        <aside className="chamber">
          <div className="chamber-head">
            <span><Icon name={stage === 'time' ? 'history' : 'layers'}/>{single ? '原帖详情' :
              stage === 'time' ? '时间轴阶段回顾' : pane === 'year' ? '按年份回看' : lensNames[lens]}</span>
            {highlight && <button className="link-control" onClick={() => { chat.clear(); setLocated(null) }}>清除高亮</button>}
            {pane === 'insights' && active && (
              <div className="cruise">
                <button
                  disabled={list.length < 2}
                  onClick={() => cruise(-1)}
                  aria-label="上一条洞察"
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
                  aria-label="下一条洞察"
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
            {pane === 'insights' && (active || single || region) && (
              <button className="overview-back" onClick={() => { chat.clear(); showOverview(true) }}>
                <Icon name="left" size={14} /> {stage === 'time' ? '返回阶段回顾' : lens === 'all' ? '返回脑区总览' : '返回洞察列表'}
              </button>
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
                  {busy === 'build' ? '正在同步知乎收藏' : '等待收藏同步'}
                </h2>
                <p>
                  {busy === 'build'
                    ? progress
                    : '从知乎收藏夹开始，读取真实原帖并建立脑区与证据的关联。'}
                </p>
                {!busy && (
                  <button className="btn" onClick={sync}>
                    <Icon name="rotate" />
                    重新同步知乎收藏
                  </button>
                )}
              </div>
            ) : stage === 'time' && !single ? (
              period && riverEvents.length ? <PeriodPanel theme={theme} period={period} events={riverEvents} onPost={id => onSelect(id,'node')} onLocate={riverLocate}/>
                : <p className="lens-description">{riverEvents.length ? '选择时间轴上的阶段，回顾当时关注的话题。' : '当前范围没有带日期的原帖。'}</p>
            ) : pane === 'year' && year !== null && series ? (
              <YearPanel year={year} series={series} domain={s => layout.byId.get(s.id)?.domain ?? s.cluster}
                onSelect={id => onSelect(id, 'node')} />
            ) : active ? (
              <>
                <div className={'module-kicker ' + active.kind}>
                  <span className="small-dash" />
                  {kinds[active.kind]}
                </div>
                <InsightPanel
                  key={active.id}
                  graph={graph}
                  insight={active}
                  locusOf={(id) => layout.byId.get(id)?.locus}
                  choice={choice}
                  setChoice={setChoice}
                  sources={available}
                  onOpen={id => onSelect(id, 'node')}
                  onLocate={locatePost}
                  onAsk={() => askCollection('结合我的收藏，分析「' + active.title + '」的依据与适用边界。')}
                  onChallenge={() =>
                    detect(active.title, 'challenge', active.sources)
                  }
                  asking={chat.pending}
                  busy={!!busy}
                />
              </>
            ) : single ? (
              <SourcePanel
                sources={available}
                onOpen={id => onSelect(id, 'node')}
                onLocate={locatePost}
                source={single}
                domain={domainOf(layout.byId.get(single.id)?.domain)}
                onProbe={() => detect(single.title, 'live', [single.id])}
                busy={!!busy}
              />
            ) : node ? (
              <NodeDetailPanel key={node.site.id} node={node} atlas={atlas} onNode={id => onSelect(id,'cluster',true)}
                onPost={id => onSelect(id,'node',true)} onLocate={locatePost} busy={!!busy}
                onProbe={s => detect(s.title,'live',[s.id])}/>
            ) : lens === 'all' ? (
              <OverviewPanel theme={theme} atlas={atlas} onNode={id => onSelect(id,'cluster',true)}
                onPost={id => onSelect(id,'node',true)} onLocate={locatePost}/>
            ) : list.length ? (
              <section className="insight-overview" aria-label="洞察列表">
                <h2>
                  {lensNames[lens]}
                  <span>{list.length} 处</span>
                </h2>
                <p className="lens-description">{lensDescriptions[lens]}</p>
                <ul>
                  {list.map((i) => (
                    <li key={i.id} data-kind={i.kind}>
                      <button
                        className="region-source"
                        onClick={() => onSelect(i.id, 'insight', true)}
                      >
                        <span>
                          {i.title}
                          <small>{kinds[i.kind]}</small>
                        </span>
                        <Icon name="right" size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <div className="empty-state">
                <Icon name="layers" size={24} />
                <h2>
                  暂无
                  {lensNames[lens]}
                </h2>
                <p>可以调整筛选、点击原帖，或在顶部输入问题。</p>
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
          <span>{stage === 'time' ? '拖动平移 · 滚轮缩放 · 点击时间节点查看原帖' : '拖动旋转 · 滚轮缩放 · 点击星点或脑区查看原帖'}</span>
        </div>
        <div>
          {graph ? (
            <>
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
            <span>数据来源 · 知乎开放平台</span>
          )}
        </div>
      </footer>
      <KanshanBot key={user?.uid ?? 'guest'} chat={chat} context={botContext} open={botOpen} onOpen={setBotOpen}
        onAsk={askCollection} onFocus={focusCitation} onConnect={() => setDialog('oauth')}
        onPreview={q => { if (graph && stage === 'brain') chat.preview(graph,q,selectedId ?? undefined) }}/>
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
                : '数据来源与接口额度'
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
                授权后，MindScope 会用你的知乎收藏生成个人脑图。
              </p>
              <OAuthForm key={savedAppId} configured={configured} savedAppId={savedAppId} callbackUrl={callbackUrl} busy={!!busy} login={login} />
              {error && <p className="inline-error" role="alert">{error}</p>}
              <div className="drawer-section">
                <h3>体验绑定账号</h3>
                <p>使用服务端已绑定的知乎账号，读取该账号的真实收藏与关注。</p>
                <button className="btn w-full" disabled={!!busy} onClick={host}>
                  <Icon name="link" />
                  使用已绑定账号直接进入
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
                <p>脑干汇集日常经验，小脑收纳实操话题。星点对应原帖，彩线连接相关话题与脑区。点击星点或脑区名称可查看详情。</p>
                <p>
                  大脑双半球、小脑与脑干取自同一套 fsaverage MRI 分割表面。延髓下端按扫描截面的走向延伸，内部光点示意信号传递。模型改编自 Anderson Winkler 的{' '}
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
                  <p>同步后可查看来源、同步时间与判断记录。</p>
                )}
              </div>
            </>
          )}
        </Drawer>
      )}
    </main>
  )
}
