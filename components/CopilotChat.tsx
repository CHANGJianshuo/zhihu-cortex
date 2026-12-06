'use client'

import KanshanRunner from './KanshanRunner'
import { useEffect, useRef, useState } from 'react'
import { advisorSources, previewCitations } from '../lib/qa-retrieval'
import type { ChatAnswer, ChatTurn, Graph, Source } from '../lib/types'

const memoryKey = (uid: string) => 'zhicortex_kanshan_chat_' + uid
export function readMemory(storage: Storage, uid: string): ChatTurn[] {
  const raw = storage.getItem(memoryKey(uid))
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  return data.filter(
    (t) =>
      Number.isSafeInteger(t?.key) &&
      typeof t.question === 'string' &&
      typeof t.result?.answer === 'string' &&
      Array.isArray(t.result.keyTakeaways) &&
      t.result.keyTakeaways.every((s: unknown) => typeof s === 'string') &&
      Array.isArray(t.result.followUps) &&
      t.result.followUps.every((s: unknown) => typeof s === 'string') &&
      (!t.evidence ||
        (Array.isArray(t.evidence) &&
          t.evidence.every(
            (s: Record<string, unknown>) =>
              s &&
              ['id', 'title', 'text', 'url', 'cluster'].every((k) => typeof s[k] === 'string') &&
              (s.origin === 'personal' || s.origin === 'community'),
          ))) &&
      Array.isArray(t.result.citations) &&
      t.result.citations.every(
        (c: { id?: string; url?: string }) =>
          c && typeof c.id === 'string' && typeof c.url === 'string' && /^https:\/\//.test(c.url),
      ),
  )
}

export function recentHistory(turns: ChatTurn[]) {
  return turns
    .flatMap((t) => (t.result ? [{ question: t.question, answer: t.result.answer }] : []))
    .slice(-6)
}

// Keep shared source snapshots available when the turn that first cited them is deleted.
function withoutTurn(turns: ChatTurn[], key: number) {
  const snapshots = new Map(turns.find(t => t.key === key)?.evidence?.map(s => [s.id, s]))
  return turns.filter(t => t.key !== key).map(t => {
    const inherited = (t.result?.citations ?? []).flatMap(c => {
      const source = snapshots.get(c.id)
      if (!source) return []
      snapshots.delete(c.id)
      return t.evidence?.some(s => s.id === c.id) ? [] : [source]
    })
    return inherited.length ? { ...t, evidence: [...(t.evidence ?? []), ...inherited] } : t
  })
}

type Marker = ReturnType<typeof previewCitations>[number]
export function useCollectionChat(uid: string | undefined, oauth = false) {
  const [memory, setMemory] = useState<{ owner?: string; turns: ChatTurn[] }>({ turns: [] })
  const [markers, setMarkers] = useState<Marker[]>([])
  const [focused, setFocused] = useState<string>()
  const [turnKey, setTurnKey] = useState<number>()
  const [focusKey, bumpFocus] = useState(0)
  const [pending, setPending] = useState(false)
  const [storageNote, setStorageNote] = useState('')
  const request = useRef<AbortController | null>(null)
  const shownTurn = useRef<number | undefined>(undefined)
  const inFlightTurn = useRef<number | undefined>(undefined)
  const overlay = useRef(0)
  const owner = useRef(uid)
  owner.current = uid
  const turns = memory.owner === uid ? memory.turns : []

  function show(rows: Marker[], key?: number, id = rows[0]?.id) {
    setMarkers(rows)
    setFocused(id)
    shownTurn.current = key
    setTurnKey(key)
    bumpFocus((n) => n + 1)
  }
  function clear() {
    overlay.current++
    show([])
  }
  function cancel() {
    request.current?.abort()
    request.current = null
    inFlightTurn.current = undefined
    setPending(false)
    setMemory((m) => ({ ...m, turns: m.turns.filter((t) => t.result || t.error) }))
    clear()
  }
  useEffect(() => {
    cancel()
    let saved: ChatTurn[] = []
    setStorageNote('')
    if (uid) {
      try {
        saved = readMemory(window.localStorage, uid)
      } catch {
        setStorageNote('当前浏览器无法读取聊天记忆。')
      }
    }
    setMemory({ owner: uid, turns: saved })
    function sync(e: StorageEvent) {
      if (!uid || (e.key !== memoryKey(uid) && e.key !== null)) return
      try {
        const stored = readMemory(window.localStorage, uid)
        if (!stored.length && window.localStorage.getItem(memoryKey(uid)) === null) cancel()
        else if (shownTurn.current !== inFlightTurn.current && !stored.some(t => t.key === shownTurn.current)) clear()
        setMemory((m) => ({
          owner: uid,
          turns: [
            ...stored,
            ...(request.current ? m.turns.filter((t) => !t.result && !t.error) : []),
          ],
        }))
      } catch {
        setStorageNote('当前浏览器无法读取聊天记忆。')
      }
    }
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      request.current?.abort()
      request.current = null
    }
  }, [uid])

  function forget() {
    cancel()
    setMemory({ owner: uid, turns: [] })
    if (uid) {
      try {
        window.localStorage.removeItem(memoryKey(uid))
        setStorageNote('')
      } catch {
        setStorageNote('浏览器未能删除已保存的记忆。')
      }
    }
  }
  function removeTurn(key: number) {
    if (!uid || owner.current !== uid || !turns.some(t => t.key === key && t.result)) return
    if (shownTurn.current === key) clear()
    setMemory(m => ({ ...m, turns: withoutTurn(m.turns, key) }))
    try {
      const storage = window.localStorage
      storage.setItem(memoryKey(uid), JSON.stringify(withoutTurn(readMemory(storage, uid), key)))
      setStorageNote('')
    } catch {
      setStorageNote('此轮已从页面移除，浏览器未能更新聊天记忆。')
    }
  }
  function activate(turn: ChatTurn, id: string) {
    if (!turn.result) return
    overlay.current++
    show(turn.result.citations, turn.key, id)
  }
  function preview(graph: Graph, q: string, focusId?: string, anchorIds?: string[], topic?: string) {
    if (request.current || !uid) return
    if (!q.trim()) {
      if (turnKey === undefined) clear()
      return
    }
    const previous = recentHistory(turns)
      .map((t) => t.question)
      .join(' ')
    show(previewCitations(advisorSources(graph, q, focusId, previous, anchorIds, topic)))
  }
  async function askQuestion(
    graph: Graph,
    question: string,
    focusId?: string,
    anchorIds: string[] = [],
    topic?: string,
  ) {
    const q = question.trim()
    if (!uid || memory.owner !== uid || !q || request.current) return
    const controller = new AbortController()
    request.current = controller
    const version = ++overlay.current
    const key = Math.max(
      Date.now() * 1024 + Math.floor(Math.random() * 1024),
      (turns.at(-1)?.key ?? 0) + 1,
    )
    const history = recentHistory(turns)
    const candidates = advisorSources(
      graph,
      q,
      focusId,
      history.map((t) => t.question).join(' '),
      anchorIds,
      topic,
    )
    inFlightTurn.current = key
    show(previewCitations(candidates), key)
    setPending(true)
    setMemory({ owner: uid, turns: [...turns, { key, question: q }] })
    try {
      const fallbackSources = oauth ? [...new Set([
        ...candidates,
        ...graph.sources.filter(s => s.id === focusId || anchorIds.includes(s.id)),
        ...graph.sources.filter(s => s.origin === 'personal'),
        ...graph.sources,
      ])].slice(0, 60).map(({ id, url, title, text, author, headline, badge, origin, side, region, cluster, votes, created, edited, saved }) =>
        ({ id, url, title, text: text.slice(0, 900), author, headline, badge, origin, side, region, cluster, votes, created, edited, saved })) : undefined
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ question: q, focusId, anchorIds, topic, history, graphOwner: uid, fallbackSources }),
      })
      const {
        graph: updated,
        additionalSources = [],
        error,
        ...result
      } = (await response.json()) as ChatAnswer & { graph?: Graph; additionalSources?: Source[]; error?: string }
      if (!response.ok || error) throw Error(error || '提问未完成，请重试。')
      if (request.current !== controller || owner.current !== uid) return
      const byId = new Map([...turns.flatMap(t => t.evidence ?? []), ...graph.sources, ...(updated?.sources ?? []), ...additionalSources].map(s => [s.id, s]))
      const evidence = result.citations.flatMap(c => {
        const source = byId.get(c.id)
        return source ? [source] : []
      })
      const turn: ChatTurn = { key, question: q, result, evidence }
      function complete(rows: ChatTurn[]) {
        const others = rows.filter(t => t.key !== key)
        const known = new Set(others.flatMap(t => t.evidence?.map(s => s.id) ?? []))
        const shared = { ...turn, evidence: evidence.filter(s => !known.has(s.id)) }
        return [...others, shared].sort((a, b) => a.key - b.key)
      }
      setMemory(m => ({ ...m, turns: complete(m.turns) }))
      try {
        // Append only this result. Other turns may have been deleted while it ran.
        const existing = readMemory(window.localStorage, uid)
        window.localStorage.setItem(memoryKey(uid), JSON.stringify(complete(existing)))
        setStorageNote('')
      } catch {
        setStorageNote('浏览器存储不可用，本轮对话仅在当前页面保留。')
      }
      if (version === overlay.current) show(result.citations, key)
    } catch (e) {
      if (request.current !== controller || owner.current !== uid) return
      const error = e instanceof Error ? e.message : '提问未完成。'
      setMemory(m => ({ ...m, turns: m.turns.map(t => t.key === key ? { ...t, error } : t) }))
      if (version === overlay.current) clear()
    } finally {
      if (request.current === controller) {
        request.current = null
        inFlightTurn.current = undefined
        setPending(false)
      }
    }
  }
  return {
    turns,
    pending,
    storageNote,
    markers: memory.owner === uid ? markers : [],
    focused,
    turnKey,
    focusKey,
    ready: !!uid && memory.owner === uid,
    clear,
    forget,
    removeTurn,
    cancel,
    activate,
    preview,
    askQuestion,
  }
}

export type CollectionChat = ReturnType<typeof useCollectionChat>

export default function CopilotChat({
  chat,
  contextLabel,
  prompts,
  extraPrompts = [],
  promptScope,
  onAsk,
  onFocus,
  onPreview,
  enabled,
  greeting,
}: {
  chat: CollectionChat
  contextLabel: string
  prompts: string[]
  extraPrompts?: string[]
  promptScope?: string
  enabled: boolean
  greeting: string
  onAsk: (question: string) => void
  onFocus: (turn: ChatTurn, id: string) => void
  onPreview: (q: string) => void
}) {
  const [draft, setDraft] = useState('')
  const [expanded, setExpanded] = useState(true)
  const [alternate, setAlternate] = useState(false)
  const [copyNote, setCopyNote] = useState<{ key: number; text: string } | null>(null)
  const promptKey = JSON.stringify([promptScope, contextLabel, prompts, extraPrompts])
  const empty = !chat.turns.length
  useEffect(() => {
    setExpanded(true)
    setAlternate(false)
  }, [promptKey])
  useEffect(() => {
    if (empty) setExpanded(true)
  }, [empty])
  useEffect(() => {
    if (!copyNote) return
    const timer = setTimeout(() => setCopyNote(null), 1800)
    return () => clearTimeout(timer)
  }, [copyNote])
  async function copyAnswer(turn: ChatTurn) {
    if (!turn.result) return
    const { answer, keyTakeaways } = turn.result
    try {
      await navigator.clipboard.writeText([answer, ...keyTakeaways.map(s => '• ' + s)].join('\n'))
      setCopyNote({ key: turn.key, text: '已复制' })
    } catch {
      setCopyNote({ key: turn.key, text: '复制失败，可选中文字复制' })
    }
  }
  const messages = useRef<HTMLDivElement>(null)
  const preview = useRef(onPreview)
  preview.current = onPreview
  useEffect(() => {
    if (draft.trim().length < 2) return
    const timer = setTimeout(() => preview.current(draft), 240)
    return () => clearTimeout(timer)
  }, [draft])
  useEffect(() => {
    const el = messages.current
    if (el) el.scrollTop = el.scrollHeight
  }, [chat.turns.length, chat.pending])
  function submit(text: string) {
    if (!enabled || !text.trim() || chat.pending) return
    setDraft('')
    setExpanded(false)
    onAsk(text.trim())
  }
  function linked(text: string, turn: ChatTurn) {
    return text.split(/(\[\d+\])/).map((part, i) => {
      const match = /^\[(\d+)\]$/.exec(part)
      const citation = match && turn.result?.citations.find((c) => c.rank === Number(match[1]))
      return citation ? (
        <button
          key={i}
          className="inline-cite"
          aria-label={'定位引用 ' + citation.rank}
          onClick={() => onFocus(turn, citation.id)}
        >
          {citation.rank}
        </button>
      ) : (
        part
      )
    })
  }
  return (
    <div className="copilot">
      <div className="chat-messages" ref={messages}>
        <p className="bot-greeting">{greeting}</p>
        {chat.turns.map((t) => (
          <article className="bot-turn" key={t.key}>
            <p className="bot-question">{t.question}</p>
            <div className="bot-reply" data-complete={!!t.result}>
              {!t.result && !t.error && chat.pending ? <KanshanRunner size={34} carryingStar className="ks-trot" /> :
                <img className="bot-mini" src="/kanshan-2d-avatar.png" alt="" draggable={false} />}
              <div>
                {t.result ? (
                  <>
                    <p className="chat-answer">{linked(t.result.answer, t)}</p>
                    {t.result.keyTakeaways.length > 0 && (
                      <ul>
                        {t.result.keyTakeaways.slice(0, 3).map((s, i) => (
                          <li key={i}>{linked(s, t)}</li>
                        ))}
                      </ul>
                    )}
                    {t.result.citations.length > 0 && <details className="bot-citations">
                      <summary>相关参考回答（{t.result.citations.length}）</summary>
                      {t.result.citations.map((c) => (
                        <div className="cite-item" key={c.id}>
                          <div className="cite-heading">
                            <button
                              aria-pressed={chat.turnKey === t.key && chat.focused === c.id}
                              title={c.quote}
                              onClick={() => onFocus(t, c.id)}
                            >
                              [{c.rank}] {c.title}
                            </button>
                            <small>
                              {c.origin === 'personal' ? '★ 我的收藏' : '知乎全站'}
                              {c.stance && c.stance !== '原帖摘录' && <span className="cite-stance">{c.stance}</span>}
                              {' · '}
                              <a href={c.url} target="_blank" rel="noreferrer">
                                原帖 ↗
                              </a>
                            </small>
                          </div>
                          <p className="cite-quote">{c.quote}</p>
                        </div>
                      ))}
                    </details>}
                    <div className="reply-actions">
                      {!!t.result.citations.length && <button type="button" onClick={() => onFocus(t, t.result!.citations[0].id)}>点亮脑图 ({t.result.citations.length})</button>}
                      <button type="button" onClick={() => void copyAnswer(t)} aria-live="polite">{copyNote?.key === t.key ? copyNote.text : '复制'}</button>
                      <button type="button" onClick={() => chat.removeTurn(t.key)}>删除</button>
                    </div>
                  </>
                ) : t.error ? (
                  <p role="alert">
                    {t.error}{' '}
                    <button className="link-control" onClick={() => submit(t.question)}>
                      重试
                    </button>
                  </p>
                ) : (
                  <p className="bot-reading" role="status"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>正在结合你的收藏与知乎回答思考…</p>
                )}
              </div>
            </div>
          </article>
        ))}
        {enabled && chat.turns.at(-1)?.result && (
          <div className="bot-followups">
            {chat.turns.at(-1)?.result?.followUps.slice(0, 2).map(q => (
              <button key={q} disabled={chat.pending} onClick={() => submit(q)}>{q}</button>
            ))}
          </div>
        )}
        {chat.storageNote && <small role="status">{chat.storageNote}</small>}
      </div>
      {prompts.length > 0 && (
        <section className="bot-prompt-panel" aria-label="推荐提问">
          <div className="prompt-controls">
            <span className="bot-context" title={contextLabel}>当前围绕：{contextLabel}</span>
            {!!extraPrompts.length && <button type="button" onClick={() => { setAlternate(a => !a); setExpanded(true) }}>换一批</button>}
            {!empty && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? '收起' : '推荐提问'}</button>}
          </div>
          {expanded && <div className="bot-prompts">
            <strong>推荐提问</strong>
            {(alternate ? extraPrompts : prompts).map(q => (
              <button key={q} disabled={!enabled || chat.pending} onClick={() => submit(q)}>{q}</button>
            ))}
          </div>}
        </section>
      )}
      <footer className="chat-footer">
        <form
          className="chat-compose"
          onSubmit={(e) => {
            e.preventDefault()
            submit(draft)
          }}
        >
          <input
            aria-label="向刘看山提问"
            placeholder={enabled ? '问看山，或继续追问…' : '连接并同步知乎收藏后提问'}
            disabled={!enabled}
            maxLength={600}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              if (e.target.value.trim().length < 2) onPreview('')
            }}
          />
          {chat.pending
            ? <button type="button" className="chat-stop" onClick={chat.cancel}>停止</button>
            : <button type="submit" disabled={!enabled || !draft.trim()}>提问</button>}
        </form>
      </footer>
    </div>
  )
}
