'use client'

import KanshanRunner from '../components/KanshanRunner'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import Brain, { type BrainView } from '../components/Brain'
import { useCollectionChat } from '../components/CopilotChat'
import KanshanBot, { guideFor, type BotContext } from '../components/KanshanBot'
import TimelineRiver, { datedSources, PeriodPanel, periodTitle, type Period } from '../components/TimelineRiver'
import { createYearCursor, TimelinePosition, TimelineBar, YearPanel } from '../components/TimelineBar'
import { OAuthForm } from '../components/OAuthForm'
import { highlightFor } from '../lib/qa-retrieval'
import Drawer from '../components/Drawer'
import { Icon, Mark } from '../components/Icon'
import { atlasOverview, NodeDetailPanel, OverviewPanel, InsightPanel, Intro, kinds, SourcePanel } from '../components/Panel'
import { makeLayout } from '../components/cortex-layout'
import { domainColor, domainOf, type Theme } from '../lib/domains'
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
async function api<T>(path: string, body?: unknown, compress = false): Promise<T> {
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const gzip = compress && payload && payload.length > 512 * 1024 && typeof CompressionStream !== 'undefined'
  const r = await fetch(
    path,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) },
          body: gzip ? await new Response(new Blob([payload!]).stream().pipeThrough(new CompressionStream('gzip'))).blob() : payload,
        },
  )
  const result = await r
    .json()
    .catch(() => ({ error: '服务未返回可读取的数据。' }))
  if (!r.ok || result.error) throw Error(result.error || '请求失败，请重试。')
  return result as T
}
type BuildStage = 'fetch' | 'cluster' | 'mine'
type BuildMeter = { progress: number; loaded: number; total?: number; stage: BuildStage; etaSeconds?: number }
const emptyMeter: BuildMeter = { progress: 0, loaded: 0, stage: 'fetch' }
type StreamEvent = Partial<BuildMeter> & {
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
    [configured, setConfigured] = useState(false),
    [oauthLocked, setOauthLocked] = useState(false)
  const [ready, setReady] = useState(false),
    [savedGraph, setGraph] = useState<Graph | null>(null)
  const [previewGraph, setPreviewGraph] = useState<Graph | null>(null)
  const chat = useCollectionChat(user?.uid, user?.mode === 'oauth')
  const [botOpen, setBotOpen] = useState(false)
  const [promptRevision, refreshPrompts] = useState(0)
  const [botTarget, setBotTarget] = useState<BotContext | null>(null)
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
  const [timeline, setTimeline] = useState(false)
  const [cursor] = useState(createYearCursor)
  const setYear = cursor.set
  const [stage, setStage] = useState<'brain' | 'time'>('brain')
  const [period, setPeriod] = useState<Period | null>(null)
  const [pane, setPane] = useState<'insights' | 'year'>('insights')
  const [locateKey, bumpLocate] = useState(0)
  const [located, setLocated] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'oauth' | 'quota' | 'account' | null>(
      null,
    ),
    [quota, setQuota] = useState<Quota[] | null>(null),
    [quotaError, setQuotaError] = useState('')
  const [savedAppId, setSavedAppId] = useState(''), [callbackUrl, setCallbackUrl] = useState('')
  const [meter, setMeter] = useState<BuildMeter>(emptyMeter)
  const [buildSeconds, setBuildSeconds] = useState(0)
  const [busy, setBusy] = useState(''),
    [progress, setProgress] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const importInput = useRef<HTMLInputElement>(null)
  const stageElement = useRef<HTMLElement>(null)
  const panel = useRef<HTMLDivElement>(null),
    epoch = useRef(0),
    running = useRef(false)
  const basis = useMemo(() => timelineBasis(graph?.sources ?? []), [graph])
  const scopedSources = useMemo(() => {
    const sources = graph?.sources ?? []
    return personalOnly ? sources.filter(s => s.origin === 'personal') : sources
  }, [graph, personalOnly])
  const series = useMemo(() => timelineYears(scopedSources, basis), [scopedSources, basis])
  function readYear() {
    const year = cursor.read()
    return year !== null && series ? Math.max(series.minYear, Math.min(year, series.maxYear + 0.999)) : null
  }
  const displayYear = useSyncExternalStore(cursor.subscribe, () => {
    const year = readYear()
    return year === null ? null : Math.floor(year)
  }, () => null)
  const panelCutoff = stage === 'brain' && timeline ? displayYear : null
  const visibleSources = useMemo(() => {
    const sources = new Map<string, Source>()
    for (const s of scopedSources) {
      if (panelCutoff != null && (sourceYear(s, basis) ?? Infinity) > panelCutoff) continue
      sources.set(s.id, s)
    }
    return sources
  }, [scopedSources, basis, panelCutoff])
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
  const brainGraph = user ? graph : previewGraph
  const layout = useMemo(() => makeLayout(brainGraph, basis), [brainGraph, basis])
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
  function postContext(s: Source): BotContext {
    return { kind: 'post', label: s.title, id: s.id, personal, anchorIds: [s.id] }
  }
  function currentContext(): BotContext {
    if (!user) return { kind: 'guest', label: '', personal }
    if (!graph) return { kind: 'waiting', label: '', personal }
    if (single) return postContext(single)
    if (stage === 'time' && period) {
      const rows = riverEvents.filter(e => e.month >= period.start && e.month < period.start + period.months)
      const anchorIds = rows.sort((a, b) => (b.source.votes ?? 0) - (a.source.votes ?? 0))
        .slice(0, 8).map(e => e.source.id)
      return { kind: 'period', id: `period-${period.start}-${period.months}`, label: periodTitle(period), personal, anchorIds }
    }
    if (pane === 'year' && displayYear !== null) return {
      kind: 'period', id: 'year-' + displayYear, label: displayYear + ' 年', personal,
      anchorIds: (series?.byYear.get(displayYear) ?? []).slice(0, 8).map(s => s.id),
    }
    if (node) return { kind: 'node', label: node.site.label, id: node.site.id, personal, anchorIds: node.posts.slice(0, 8).map(s => s.id) }
    if (active) return { kind: 'insight', label: active.title, id: active.id, personal, anchorIds: active.sources }
    if (lens !== 'all' && stage === 'brain') return { kind: 'lens', label: lensNames[lens], personal, anchorIds: list.slice(0, 4).flatMap(i => i.sources) }
    return { kind: 'overview', label: favoriteRegion?.site.label ?? '收藏', personal, anchorIds: favoriteRegion?.posts.slice(0, 8).map(s => s.id) }
  }
  const panelContext = currentContext()
  const botContext = botOpen && botTarget ? botTarget : panelContext
  function openKanshanFor(target: BotContext) {
    chat.clear()
    refreshPrompts(n => n + 1)
    setBotTarget(target)
    setBotOpen(true)
    if (stage === 'brain' && target.id) {
      focus(target.id)
      setLocated(target.kind === 'post' ? target.id : null)
      bumpLocate(n => n + 1)
    }
  }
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
      setTimeline(false)
      setPersonalOnly(false)
      setYear(null)
      showOverview()
    },
    [showOverview],
  )

  useEffect(() => {
    if (busy !== 'build') return
    const start = Date.now()
    const timer = window.setInterval(() => {
      setBuildSeconds(Math.floor((Date.now() - start) / 1000))
      setMeter(m => m.etaSeconds === undefined || m.progress === 100 ? m :
        { ...m, etaSeconds: Math.max(3, m.etaSeconds - 1) })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [busy])
  const build = useCallback(
    async (id: number) => {
      let completion = '已同步知乎收藏'
      let savedAt = 0
      setMeter(emptyMeter)
      setBuildSeconds(0)
      setProgress('正在同步知乎收藏…')
      setBusy('build')
      setError('')
      await readEvents('/api/build', {}, (event) => {
        if (epoch.current !== id) return
        if (event.message) setProgress(event.message)
        if (typeof event.progress === 'number') {
          const percent = event.progress
          if (percent === 100) {
            savedAt = performance.now()
            if (event.message) completion = event.message
          }
          setMeter(m => ({
            progress: percent, loaded: event.loaded ?? m.loaded, total: event.total, stage: event.stage ?? m.stage,
            etaSeconds: percent === 100 ? 0 : event.etaSeconds === undefined ? m.etaSeconds :
              m.etaSeconds === undefined ? event.etaSeconds : Math.round(.65 * m.etaSeconds + .35 * event.etaSeconds),
          }))
        }
        if (event.graph) {
          loadGraph(event.graph)
          setNotice(completion)
        }
      })
      const finishTransition = savedAt + 350 - performance.now()
      if (savedAt && finishTransition > 0 && epoch.current === id)
        await new Promise<void>(resolve => window.setTimeout(resolve, finishTransition))
    },
    [loadGraph],
  )

  function loadPreview(id: number) {
    void api<{ graph: Graph | null }>('/api/preview').then(({ graph }) => {
      if (epoch.current === id) setPreviewGraph(graph)
    }).catch(() => { /* The local anatomical preview also works offline. */ })
  }
  const restore = useCallback(
    async (id: number) => {
      const state = await api<{ user: User | null; oauthConfigured: boolean; oauthLocked: boolean; savedAppId?: string; callbackUrl?: string }>(
        '/api/session',
      )
      if (epoch.current !== id) return
      setUser(state.user)
      setConfigured(state.oauthConfigured)
      setOauthLocked(state.oauthLocked)
      setSavedAppId(state.savedAppId ?? '')
      setCallbackUrl(state.callbackUrl ?? '')
      setReady(true)
      if (state.user) {
        const { graph: g } = await api<{ graph: Graph | null }>('/api/graph')
        if (epoch.current !== id) return
        if (g) loadGraph(g)
        else await build(id)
      } else loadPreview(id)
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
      setBotTarget(null)
      setBotOpen(false)
      setStage('brain')
      setPane('insights')
      setLocated(null)
      setGraph(null)
      select(null)
      focus(null)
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
  function startZhihuLogin() {
    if (!ready || busy) return
    if (configured) window.location.assign('/api/auth/zhihu/login')
    else setDialog('oauth')
  }
  function logout() {
    void run('logout', async () => {
      await api('/api/auth/logout', {})
      epoch.current++
      chat.cancel()
      setBotTarget(null)
      setBotOpen(false)
      setStage('brain')
      setPane('insights')
      setLocated(null)
      setGraph(null)
      setUser(null)
      loadPreview(epoch.current)
      select(null)
      focus(null)
      setDialog(null)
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
  function importFile(file?: File) {
    if (!file || user?.mode !== 'oauth') return
    const id = epoch.current
    void run('import', async () => {
      if (file.size > 15 * 1024 * 1024) throw Error('请选择 15 MB 以内的收藏文件')
      setProgress('正在整理本地收藏…')
      chat.cancel()
      const result = await api<{ graph: Graph; importedCount: number }>('/api/import', {
        content: await file.text(), filename: file.name, graphOwner: user.uid,
      }, true)
      if (epoch.current !== id) return
      loadGraph(result.graph)
      setDialog(null)
      setNotice('已成功合入 ' + result.importedCount + ' 篇收藏，脑图大类已重塑')
    })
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
  function questionContext(q: string) {
    const guide = guideFor(botContext)
    const suggested = guide.prompts.includes(q) || guide.extraPrompts.includes(q)
    const previous = chat.turns.at(-1)?.result
    if (!suggested && previous &&
      (previous.followUps.includes(q) || /那我|展开|第\s*[0-9一二三四五六]+\s*点/.test(q))) {
      return { anchorIds: previous.citations.map(c => c.id) }
    }
    if (suggested || ['post', 'insight', 'period', 'node'].includes(botContext.kind) || q.includes(botContext.label)) {
      return { id: botContext.id, anchorIds: botContext.anchorIds, label: botContext.label }
    }
    return {}
  }
  function askCollection(q: string) {
    if (!graph || !chat.ready || chat.pending) return
    const { id, anchorIds, label } = questionContext(q)
    setBotTarget(botContext)
    showEvidence()
    void chat.askQuestion(graph, q, id, anchorIds, label)
  }
  function focusCitation(turn: ChatTurn, id: string) {
    showEvidence()
    chat.activate(turn, id)
    if (visibleSources.has(id) || graph?.sources.some(s => s.id === id) || supplements.some(s => s.id === id)) {
      select({ kind: 'node', id })
      scrollPanelToTop(panel.current, false)
    }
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
    if (chat.markers.length || chat.turnKey !== undefined) chat.clear()
    setYear(next)
    setLocated(null)
    if (pane !== 'year' || next === null) setPane('insights')
    select(null)
    focus(null)
  }
  const warning = graph?.warnings?.length ?? 0
  const total = graph?.sources.length ?? 0
  return (
    <main className="app-shell">
      {user?.mode === 'oauth' && <input ref={importInput} type="file" hidden accept=".json,.html,.htm,.txt,.md"
        onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; importFile(file) }} />}
      <header className="topbar">
        <div className="brand">
          <Mark />
          <span>MindScope</span>
          <small title="基于知乎收藏的个人脑图及知识管理助手">基于知乎收藏的个人脑图及知识管理助手</small>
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
            onClick={user ? () => setDialog('account') : startZhihuLogin}
            disabled={!user && (!ready || !!busy)}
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
              <TimelinePosition subscribe={cursor.subscribe} read={readYear}>
                {year => <Brain
                  theme={theme}
                  graph={brainGraph}
                  layout={layout}
                  personalOnly={!!user && personalOnly}
                  lens={!user || markerRows.length ? 'all' : lens}
                  view={view}
                  resetKey={resetKey}
                  year={timeline ? year : null}
                  citations={markerRows}
                  activeHighlight={highlight}
                  focusKey={markerRows.length ? chat.focusKey : locateKey}
                  selectedId={markerRows.length ? null : selectedId}
                  winningId={markerRows.length ? null : winner}
                  choice={choice}
                  focusId={highlight?.focusedId ?? (selectedId ? focusId : null)}
                  onSelect={(id, kind, level) => {
                    if (!user) return // Brain already rotated the camera to the picked site.
                    const turn = markerRows.length && chat.turns.find(t => t.key === chat.turnKey)
                    if (turn && turn.result?.citations.some(c => c.id === id)) focusCitation(turn, id)
                    else onSelect(id, kind, true, level)
                  }}
                />}
              </TimelinePosition>
            </div>}
            {busy === 'build' && (
              <section className="build-overlay" aria-label="正在构建知识脑图">
                <strong>正在构建知识脑图</strong>
                <div className="build-track" role="progressbar" aria-label="构建进度" aria-valuemin={0} aria-valuemax={100}
                  aria-valuenow={Math.round(meter.progress)}>
                  <i style={{ width: meter.progress + '%' }} />
                  <div className="build-courier" style={{ left: 'clamp(6%, ' + meter.progress + '%, 92%)' }}>
                    <KanshanRunner size={68} carryingStar />
                  </div>
                </div>
                <div className="build-numbers">
                  <b>{Math.round(meter.progress)}%</b>
                  <span>{meter.total !== undefined
                    ? '已读取 ' + meter.loaded.toLocaleString('zh-CN') + ' / ' + meter.total.toLocaleString('zh-CN') + ' 篇'
                    : meter.loaded ? '已读取 ' + meter.loaded.toLocaleString('zh-CN') + ' 篇' : '正在探测收藏规模…'}</span>
                </div>
                <ol className="build-stages">{(['fetch', 'cluster', 'mine'] as const).map((stage, index) =>
                  <li key={stage} aria-current={meter.stage === stage ? 'step' : undefined}>
                    {['① 全量读取收藏', '② 聚类专属脑区', '③ 提炼分歧洞察'][index]}
                  </li>)}</ol>
                <span>{progress}</span>
                <b className="build-eta">{meter.progress === 100 ? '已保存' : buildSeconds >= 2 && meter.etaSeconds !== undefined
                  ? '预计还需约 ' + meter.etaSeconds + ' 秒' : '预计约 40–90 秒完成'}</b>
                <p>支持 5,000+ 篇收藏全量读取，目标用时 1–2 分钟。刘看山正奋力搬运你的知识星光，请耐心等待～</p>
              </section>
            )}
          </div>
          {stage === 'brain' && <div className="stage-bottom">
            {graph ? (
              <div className="stage-legend" aria-label="脑图图例">
                <span>
                  <i className="region-swatch" aria-hidden="true">
                    {['模型与学习', '市场与资本', '自然与实验'].map(region => (
                      <i key={region} className="dot" style={{ background: domainColor(region, theme === 'dark') }} />
                    ))}
                  </i>
                  不同颜色对应不同脑区
                </span>
                <span><i className="dot private-dot" aria-hidden="true" />实心点 · 我的收藏 <b>{personal}</b></span>
                {!personalOnly && <span><i className="dot community-dot" aria-hidden="true" />空心环 · 知乎补充 <b>{total - personal}</b></span>}
                <span><i className="insight-star" aria-hidden="true">✦</i>星标 · 分歧与关联 <b>{visibleInsights.length}</b></span>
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
                    onClick={() => { setTimeline(!timeline); if (timeline && cursor.read() !== null) changeYear(null) }}
                  >
                    <Icon name="history" size={15} />
                    按年份回看
                  </button>
                </div>
              )}
            </div>
            {graph && <div className="timeline-reveal" data-open={timeline} inert={!timeline} aria-hidden={!timeline}>
              <TimelinePosition subscribe={cursor.subscribe} read={readYear}>
                {year => <TimelineBar series={series} year={year} onYear={changeYear}
                  onOpen={() => { setPane('year'); select(null); setLocated(null); scrollPanelToTop(panel.current, true) }} />}
              </TimelinePosition>
            </div>}
          </div>}
        </section>

        <aside className="chamber">
          <div className="chamber-head">
            <span><Icon name={stage === 'time' ? 'history' : 'layers'}/>{!user ? '开始探索 MindScope' : single ? '原帖详情' :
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
                oauth={startZhihuLogin}
                configured={configured}
                onConfigure={() => setDialog('oauth')}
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
              period && riverEvents.length ? <PeriodPanel theme={theme} period={period} events={riverEvents} onPost={id => onSelect(id,'node')} onLocate={riverLocate}
                onAskPeriod={() => openKanshanFor(panelContext)} onAskPost={s => openKanshanFor(postContext(s))}/>
                : <p className="lens-description">{riverEvents.length ? '选择时间轴上的阶段，回顾当时关注的话题。' : '当前范围没有带日期的原帖。'}</p>
            ) : pane === 'year' && displayYear !== null && series ? (
              <YearPanel year={displayYear} series={series} domain={s => layout.byId.get(s.id)?.domain ?? s.cluster}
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
                  onAsk={() => openKanshanFor(panelContext)}
                />
              </>
            ) : single ? (
              <SourcePanel
                sources={available}
                onOpen={id => onSelect(id, 'node')}
                onLocate={locatePost}
                source={single}
                domain={domainOf(layout.byId.get(single.id)?.domain)}
                onAsk={() => openKanshanFor(postContext(single))}
              />
            ) : node ? (
              <NodeDetailPanel key={node.site.id} node={node} atlas={atlas} onNode={id => onSelect(id,'cluster',true)}
                onPost={id => onSelect(id,'node',true)} onLocate={locatePost}
                onAsk={() => openKanshanFor(panelContext)}/>
            ) : lens === 'all' ? (
              <OverviewPanel theme={theme} atlas={atlas}
                importActions={user?.mode === 'oauth' && personal < 300 ? { personal, busy: !!busy, sync, choose: () => importInput.current?.click() } : undefined} onNode={id => onSelect(id,'cluster',true)}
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
                <p>可以调整筛选、点开原帖，或向刘看山提问。</p>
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
      <KanshanBot key={user?.uid ?? 'guest'} chat={chat} context={botContext} promptRevision={promptRevision} open={botOpen} onOpen={open => { setBotTarget(null); setBotOpen(open) }}
        onAsk={askCollection} onFocus={focusCitation} onConnect={startZhihuLogin}
        onPreview={q => {
          if (!graph || stage !== 'brain') return
          const { id, anchorIds, label } = questionContext(q)
          chat.preview(graph, q, id, anchorIds, label)
        }}/>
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
              {user?.mode === 'oauth' && <div className="major-card">
                <strong>{graph?.favlists ? '接口返回 ' + graph.favlists.filter(f => f.isPublic !== false).length + ' 个公开收藏夹 · ' : ''}共 {personal} 篇个人收藏</strong>
                <p>知乎开放平台仅返回公开收藏夹。私密收藏夹可在知乎设为公开后点「增量同步」，也可直接导入本地书签，无需公开。</p>
                <button className="btn" disabled={!!busy} onClick={() => importInput.current?.click()}>导入本地收藏文件（JSON / HTML）</button>
                {busy === 'import' && <p role="status">{progress}</p>}
                {error && <p className="inline-error" role="alert">{error}</p>}
              </div>}
              <div className="drawer-buttons">
                <button onClick={sync} disabled={!!busy}>
                  <Icon name="rotate" />
                  增量同步 · 重新计算
                </button>
                <button onClick={() => { setDialog(null); startZhihuLogin() }} disabled={!!busy}>
                  <Icon name="key" />
                  切换 / 使用其他知乎账号登录
                </button>
                <p className="muted-note" style={{ fontSize: 12, opacity: 0.75, margin: '4px 0 0' }}>跳转知乎授权页后，点击右上角「切换账号」即可登录其他知乎账号。</p>
                {configured && !oauthLocked && <button className="link-control" onClick={() => setDialog('oauth')} disabled={!!busy}>配置应用凭证</button>}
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
