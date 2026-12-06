'use client'

import { useEffect, useRef, useState } from 'react'
import { advisorSources, previewCitations } from '../lib/qa-retrieval'
import type { ChatAnswer, ChatTurn, Graph } from '../lib/types'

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

type Marker = ReturnType<typeof previewCitations>[number]
export function useCollectionChat(uid: string | undefined) {
  const [memory, setMemory] = useState<{ owner?: string; turns: ChatTurn[] }>({ turns: [] })
  const [markers, setMarkers] = useState<Marker[]>([])
  const [focused, setFocused] = useState<string>()
  const [turnKey, setTurnKey] = useState<number>()
  const [focusKey, bumpFocus] = useState(0)
  const [pending, setPending] = useState(false)
  const [storageNote, setStorageNote] = useState('')
  const request = useRef<AbortController | null>(null)
  const overlay = useRef(0)
  const owner = useRef(uid)
  owner.current = uid
  const turns = memory.owner === uid ? memory.turns : []

  function show(rows: Marker[], key?: number, id = rows[0]?.id) {
    setMarkers(rows)
    setFocused(id)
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
        if (!stored.length) cancel()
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
    show(previewCitations(candidates), key)
    setPending(true)
    setMemory({ owner: uid, turns: [...turns, { key, question: q }] })
    try {
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ question: q, focusId, anchorIds, topic, history }),
      })
      const {
        graph: updated,
        error,
        ...result
      } = (await response.json()) as ChatAnswer & { graph?: Graph; error?: string }
      if (!response.ok || error) throw Error(error || '提问未完成，请重试。')
      if (request.current !== controller || owner.current !== uid) return
      const known = new Set(turns.flatMap((t) => t.evidence?.map((s) => s.id) ?? []))
      const byId = new Map([...graph.sources, ...(updated?.sources ?? [])].map((s) => [s.id, s]))
      const evidence = result.citations.flatMap((c) => {
        const source = byId.get(c.id)
        return source && !known.has(c.id)
          ? [{ ...source, text: c.quote || source.text.slice(0, 360) }]
          : []
      })
      const turn: ChatTurn = { key, question: q, result, evidence }
      const next = [...turns, turn]
      setMemory({ owner: uid, turns: next })
      try {
        const existing = readMemory(window.localStorage, uid)
        const merged = [...new Map([...existing, ...next].map((t) => [t.key, t])).values()].sort(
          (a, b) => a.key - b.key,
        )
        window.localStorage.setItem(memoryKey(uid), JSON.stringify(merged.filter((t) => t.result)))
        setMemory({ owner: uid, turns: merged })
        setStorageNote('')
      } catch {
        setStorageNote('浏览器存储不可用，本轮对话仅在当前页面保留。')
      }
      if (version === overlay.current) show(result.citations, key)
    } catch (e) {
      if (request.current !== controller || owner.current !== uid) return
      setMemory({
        owner: uid,
        turns: [
          ...turns,
          { key, question: q, error: e instanceof Error ? e.message : '提问未完成。' },
        ],
      })
      if (version === overlay.current) clear()
    } finally {
      if (request.current === controller) {
        request.current = null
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
  onAsk,
  onFocus,
  onPreview,
  enabled,
  greeting,
}: {
  chat: CollectionChat
  contextLabel: string
  prompts: string[]
  enabled: boolean
  greeting: string
  onAsk: (question: string) => void
  onFocus: (turn: ChatTurn, id: string) => void
  onPreview: (q: string) => void
}) {
  const [draft, setDraft] = useState('')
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
            <div className="bot-reply">
              <img className="bot-mini" src="/kanshan-2d-avatar.png" alt="" draggable={false} />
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
                        <div key={c.id}>
                          <button
                            aria-pressed={chat.turnKey === t.key && chat.focused === c.id}
                            title={c.quote}
                            onClick={() => onFocus(t, c.id)}
                          >
                            [{c.rank}] {c.title}
                          </button>
                          <small>
                            {c.origin === 'personal' ? '★ 我的收藏' : '知乎全站'} ·{' '}
                            <a href={c.url} target="_blank" rel="noreferrer">
                              原帖 ↗
                            </a>
                          </small>
                        </div>
                      ))}
                    </details>}
                  </>
                ) : t.error ? (
                  <p role="alert">
                    {t.error}{' '}
                    <button className="link-control" onClick={() => submit(t.question)}>
                      重试
                    </button>
                  </p>
                ) : (
                  <p role="status">正在翻阅相关原帖…</p>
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
        <section className="bot-prompts" aria-label="推荐提问">
          <span className="bot-context" title={contextLabel}>当前围绕：{contextLabel}</span>
          <strong>推荐提问</strong>
          {prompts.map((q) => (
            <button key={q} disabled={!enabled || chat.pending} onClick={() => submit(q)}>{q}</button>
          ))}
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
          <button disabled={!enabled || !draft.trim() || chat.pending}>提问</button>
        </form>
      </footer>
    </div>
  )
}
