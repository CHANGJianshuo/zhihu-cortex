'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { domainOf } from '../lib/domains'
import {
  highlightFor,
  previewCitations,
  advisorSources,
} from '../lib/qa-retrieval'
import type {
  BrainHighlight,
  ChatAnswer,
  ChatTurn,
  Graph,
  Source,
} from '../lib/types'

async function post<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const data = await response.json()
  if (!response.ok || data.error)
    throw Error(data.error || '连接暂时中断，请重试。')
  return data
}
type Marker = { id: string; rank: number; domain: string; cluster: string }
export function useCollectionChat() {
  const [turns, setTurns] = useState<ChatTurn[]>([]),
    [pending, setPending] = useState(false)
  const [markers, setMarkers] = useState<Marker[]>([]),
    [highlight, setHighlight] = useState<BrainHighlight | null>(null)
  const [focusKey, refocus] = useState(0)
  const [turnKey, setTurnKey] = useState<number | null>(null),
    [jump, setJump] = useState<{
      key: number
      id: string
      serial: number
    } | null>(null)
  const threads = useRef<Partial<Record<'personal' | 'all', ChatTurn[]>>>({})
  const activeRequest = useRef<AbortController | null>(null),
    seq = useRef(0),
    overlay = useRef(0)
  useEffect(() => () => activeRequest.current?.abort(), [])
  function show(rows: Marker[], key: number | null, id?: string) {
    setMarkers(rows)
    setHighlight(rows.length ? highlightFor(rows, id ?? rows[0].id) : null)
    setTurnKey(key)
    refocus(n => n + 1)
  }
  function clear() {
    overlay.current++
    show([], null)
    setJump(null)
  }
  function switchScope(from: 'personal' | 'all', to: 'personal' | 'all') {
    threads.current[from] = turns.map((t) =>
      t.result || t.error
        ? t
        : { ...t, error: '已切换收藏范围，返回后可以重新提问。' },
    )
    activeRequest.current?.abort()
    activeRequest.current = null
    seq.current++
    setPending(false)
    clear()
    setTurns(threads.current[to] ?? [])
  }
  function reset() {
    threads.current = {}
    activeRequest.current?.abort()
    activeRequest.current = null
    seq.current++
    setTurns([])
    setPending(false)
    clear()
  }
  function activate(turn: ChatTurn, id?: string, scroll = false) {
    if (!turn.result) return
    overlay.current++
    show(turn.result.citations, turn.key, id)
    if (id && scroll)
      setJump((j) => ({ key: turn.key, id, serial: (j?.serial ?? 0) + 1 }))
  }
  function preview(
    graph: Graph,
    q: string,
    personalOnly: boolean,
    focusId?: string,
  ) {
    if (activeRequest.current) return
    if (!q.trim()) { clear(); return }
    show(
      previewCitations(advisorSources(graph, q, personalOnly, focusId, turns.at(-1)?.question)),
      null,
    )
  }
  async function askQuestion(
    graph: Graph,
    question: string,
    scope: 'all' | 'personal',
    focusId: string | undefined,
    onSources: (sources: Source[]) => void,
  ) {
    const q = question.trim()
    if (!q || activeRequest.current) return
    const request = new AbortController()
    activeRequest.current = request
    const key = ++seq.current,
      version = ++overlay.current
    const history = turns
      .flatMap((t) =>
        t.result ? [{ question: t.question, answer: t.result.answer }] : [],
      )
      .slice(-4)
    const candidates = advisorSources(graph, q, scope === 'personal', focusId, history.at(-1)?.question)
    const topic = graph.insights.find(i => i.id === focusId && q.includes(i.title))
    const anchors = topic ? graph.sources.filter(s => topic.sources.includes(s.id) &&
      (scope !== 'personal' || s.origin === 'personal')) : []
    const preview = previewCitations([...new Set([...anchors, ...candidates])].slice(0, 6))
    show(preview, key)
    setPending(true)
    setTurns((prev) => [...prev, { key, question: q }])
    try {
      const { graph: updated, ...result } = await post<ChatAnswer & { graph?: Graph }>(
        '/api/ask',
        { question: q, scope, focusId, history },
        request.signal,
      )
      if (seq.current !== key) return
      if (updated) onSources(updated.sources.filter(s => result.citations.some(c => c.id === s.id)))
      setTurns((prev) =>
        prev.map((t) => (t.key === key ? { ...t, result } : t)),
      )
      if (version === overlay.current)
        show(result.citations, key, result.citations[0]?.id)
    } catch (e) {
      if (seq.current !== key) return
      setTurns((prev) =>
        prev.map((t) =>
          t.key === key
            ? {
                ...t,
                error: e instanceof Error ? e.message : '提问失败，请重试。',
              }
            : t,
        ),
      )
      if (version === overlay.current) clear()
    } finally {
      if (seq.current === key) {
        activeRequest.current = null
        setPending(false)
      }
    }
  }
  return {
    focusKey,
    turns,
    pending,
    highlight,
    markers,
    turnKey,
    jump,
    clear,
    reset,
    activate,
    switchScope,
    preview,
    askQuestion,
  }
}

export default function CopilotChat({
  chat,
  sources,
  context,
  onAsk,
  personalOnly,
  onScope,
  onPreview,
  onFocus,
}: {
  chat: ReturnType<typeof useCollectionChat>
  sources: Source[]
  context?: string
  onAsk: (q: string) => void
  personalOnly: boolean
  onScope: () => void
  onPreview: (q: string) => void
  onFocus: (t: ChatTurn, id: string, scroll?: boolean) => void
}) {
  const [draft, setDraft] = useState(''),
    latest = useRef<HTMLElement>(null)
  const previewRef = useRef(onPreview)
  previewRef.current = onPreview
  useEffect(() => {
    if (draft.trim().length < 2) return
    const t = setTimeout(() => previewRef.current(draft), 240)
    return () => clearTimeout(t)
  }, [draft])
  useEffect(() => {
    if (chat.turns.length) latest.current?.scrollIntoView({ block: 'start' })
  }, [chat.turns])
  useEffect(() => {
    if (chat.jump)
      document
        .getElementById('cite-' + chat.jump.key + '-' + chat.jump.id)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [chat.jump])
  const starters = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of sources) {
      if (s.origin === 'personal') {
        const d = s.region ?? s.cluster
        counts.set(d, (counts.get(d) ?? 0) + 1)
      }
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([region], i) => {
        const name = domainOf(region)?.name ?? region
        return [
          '我收藏的「' + name + '」有哪些相反观点？',
          '关于「' + name + '」，有哪些经验和教训值得参考？',
          '我在「' + name + '」里收藏的方法，哪些可能已经过时？',
        ][i]
      })
  }, [sources])
  function submit(text: string) {
    if (text.trim() && !chat.pending) {
      setDraft('')
      onAsk(text)
    }
  }
  function linked(text: string, t: ChatTurn) {
    return text.split(/(\[\d+\])/).map((part, i) => {
      const c = /^\[(\d+)\]$/.exec(part),
        ref = c && t.result?.citations.find((x) => x.rank === Number(c[1]))
      return ref ? (
        <button
          className="inline-cite"
          key={i}
          onClick={() => onFocus(t, ref.id, true)}
          aria-label={'定位引用 ' + ref.rank}
        >
          {ref.rank}
        </button>
      ) : (
        part
      )
    })
  }
  return (
    <div className="copilot">
      <div className="chat-messages">
        <div className="scope-tabs" role="group" aria-label="问答证据范围">
          <button aria-pressed={personalOnly} onClick={() => { if (!personalOnly) onScope() }}>仅看收藏</button>
          <button aria-pressed={!personalOnly} onClick={() => { if (personalOnly) onScope() }}>含外部补充</button>
        </div>
        {!chat.turns.length && (
          <section>
            <h2>我的收藏顾问</h2>
            <p>说说你正在做的决定，从过去的收藏里找出可尝试的做法。</p>
            <div className="chat-prompts">
              {[
                ...(context ? ['结合「' + context + '」，哪些建议适合我？'] : []),
                ...starters,
              ].map((q) => (
                <button key={q} onClick={() => submit(q)}>
                  {q}
                </button>
              ))}
            </div>
          </section>
        )}
        {chat.turns.map((t, index) => (
          <article
            className="chat-turn"
            key={t.key}
            ref={index === chat.turns.length - 1 ? latest : null}
          >
            <h3>{t.question}</h3>
            {t.error ? (
              <div role="alert">
                {t.error}{' '}
                <button
                  className="link-control"
                  disabled={chat.pending}
                  onClick={() => submit(t.question)}
                >
                  重试
                </button>
              </div>
            ) : !t.result ? (
              <p role="status">正在从相关收藏里梳理适合你的建议…</p>
            ) : (
              <>
                <p className="chat-answer">{linked(t.result.answer, t)}</p>
                {t.result.keyTakeaways.length > 0 && (
                  <ul>
                    {t.result.keyTakeaways.map((s, i) => (
                      <li key={i}>{linked(s, t)}</li>
                    ))}
                  </ul>
                )}
                <h4>引用原帖</h4>
                {t.result.citations.map((c) => (
                  <div
                    key={c.id}
                    id={'cite-' + t.key + '-' + c.id}
                    className={
                      'chat-source' +
                      (chat.turnKey === t.key &&
                      chat.highlight?.focusedId === c.id
                        ? ' focused'
                        : '')
                    }
                  >
                    <button
                      className="cite-title"
                      onFocus={() => onFocus(t, c.id)}
                      onClick={() => onFocus(t, c.id, true)}
                    >
                      <b>{c.rank}</b>
                      {c.title}
                    </button>
                    <p>{c.quote}</p>
                    <footer>
                      <span>
                        {c.origin === 'personal' ? '★ 我的收藏' : '知乎补充参考'} ·{' '}
                        {c.stance}
                      </span>
                      <button onClick={() => onFocus(t, c.id)}>定位脑图</button>
                      <a href={c.url} target="_blank" rel="noreferrer">
                        读原文 ↗
                      </a>
                    </footer>
                  </div>
                ))}
                <div className="chat-prompts">
                  {t.result.followUps.map((q, i) => (
                    <button
                      key={i}
                      disabled={chat.pending}
                      onClick={() => submit(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </>
            )}
          </article>
        ))}
      </div>
      <footer className="chat-footer">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit(draft)
          }}
          className="chat-compose"
        >
          <input
            aria-label="向收藏提问"
            placeholder={
              chat.turns.length ? '继续追问…' : '说说你的处境，问问收藏顾问…'
            }
            maxLength={600}
            value={draft}
            onChange={e => {
              setDraft(e.target.value)
              if (e.target.value.trim().length < 2) onPreview('')
            }}
          />
          <button disabled={!draft.trim() || chat.pending}>提问</button>
        </form>
      </footer>
    </div>
  )
}
