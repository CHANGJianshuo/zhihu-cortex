'use client'

import { useEffect, useRef, useState, type PointerEvent as ReactPointer } from 'react'
import CopilotChat, { type CollectionChat } from './CopilotChat'
import { Icon } from './Icon'
import type { ChatTurn } from '../lib/types'

type Point = { x: number; y: number }
type Viewport = { width: number; height: number }
const positionKey = 'zhicortex_kanshan_pos'
const buttonSize = 58,
  margin = 12,
  gap = 10
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high))

export function clampAnchor(point: Point, view: Viewport): Point {
  return { x: clamp(point.x, margin, view.width - 70), y: clamp(point.y, margin, view.height - 70) }
}

export function placePopover(anchor: Point, view: Viewport, bubble = false) {
  const width = Math.min(bubble ? 240 : 376, view.width - 2 * margin)
  const height = Math.min(bubble ? 124 : 520, view.height * 0.72)
  const above = anchor.y - gap - margin
  const below = view.height - margin - anchor.y - buttonSize - gap
  const left = clamp(anchor.x + buttonSize - width, margin, view.width - width - margin)
  if (above >= height) return { left, top: anchor.y - gap - height, width, height }
  if (below >= height) return { left, top: anchor.y + buttonSize + gap, width, height }
  const side =
    anchor.x >= width + gap + margin ? anchor.x - gap - width : anchor.x + buttonSize + gap
  if (side + width <= view.width - margin) {
    return {
      left: side,
      top: clamp(anchor.y - height / 2, margin, view.height - margin - height),
      width,
      height,
    }
  }
  const available = Math.max(1, above, below)
  return {
    left,
    top: above >= below ? margin : anchor.y + buttonSize + gap,
    width,
    height: Math.min(height, available),
  }
}

export type BotContext = {
  kind: 'guest' | 'waiting' | 'overview' | 'node' | 'insight' | 'period' | 'post' | 'lens'
  label: string
  personal: number
  id?: string
}
export function guideFor({ kind, label, personal }: BotContext) {
  switch (kind) {
    case 'guest':
      return {
        tip: '嗨，我是 MindScope 的刘看山！连接知乎后，我可以帮你盘点收藏夹里的干货～',
        action: '连接知乎',
        prompts: [],
      }
    case 'waiting':
      return { tip: '收藏同步完成后，我就能带你回看原帖啦。', action: '查看助手', prompts: [] }
    case 'overview':
      return {
        tip: '我已经读完你的 ' + personal + ' 篇收藏啦！点我随时提问，我会在脑图上帮你点亮答案～',
        action: '总结我收藏最多的领域重点',
        prompts: [
          '总结我在「' + label + '」收藏的重点',
          '这些收藏里有哪些相反的观点？',
          '我可以先实践哪条建议？',
        ],
      }
    case 'node':
      return {
        tip: '正在看「' + label + '」？我可以帮你找出这个话题里的核心经验。',
        action: '看看这个节点的经验',
        prompts: [
          '我在「' + label + '」收藏了哪些核心经验？',
          '哪些做法值得先试？',
          '这些建议有哪些适用条件？',
        ],
      }
    case 'insight':
      return {
        tip: '正在对照「' + label + '」？点我结合你的收藏梳理依据和分歧。',
        action: '让看山结合收藏分析',
        prompts: [
          '结合我的收藏，分析「' + label + '」的依据与适用边界。',
          '两篇原帖在哪些前提上不同？',
          '哪条建议更适合先验证？',
        ],
      }
    case 'period':
      return {
        tip: '想串联看看 ' + label + ' 你关注的重点吗？点我试试。',
        action: '回顾这段时间',
        prompts: [
          '串联一下 ' + label + ' 的原帖，哪些话题最值得回顾？',
          '当时的哪些经验现在还适用？',
          '这一时期有哪些值得再读的收藏？',
        ],
      }
    case 'post':
      return {
        tip: '这篇回答值得记住什么？我可以结合你的其他收藏一起读。',
        action: '结合收藏读原帖',
        prompts: [
          '结合我的收藏，帮我读一读「' + label + '」。',
          '原帖的建议有哪些前提？',
          '我的收藏里有不同经验吗？',
        ],
      }
    case 'lens':
      return {
        tip: '在看「' + label + '」？我可以带你回到原帖比较证据。',
        action: '一起看证据',
        prompts: [
          '结合收藏，梳理「' + label + '」里值得留意的观点。',
          '哪些说法需要核对时间？',
          '我应该先读哪篇原帖？',
        ],
      }
  }
}

export function KanshanFox() {
  return (
    <svg viewBox="0 0 80 80" fill="none" role="img" aria-label="刘看山，戴蓝围巾的白色北极狐">
      <path
        d="M13 43C10 35 10 14 15 9c3-2 13 4 20 12 4-1 9-1 13 0C55 14 62 8 66 10c4 4 4 21 1 30 5 10 1 19-8 24-10 6-28 6-39 0C10 59 8 51 13 43Z"
        fill="white"
        stroke="#4A6FA5"
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      <path d="M16 30c-1-7-1-13 1-15 4 1 8 5 12 10m25 0c3-4 7-8 10-9 1 3 1 8-1 14" fill="#F8D4DE" />
      <path
        d="M12 48l-4 3 5 2m54-5 5 3-5 2"
        stroke="#4A6FA5"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse cx="23" cy="51" rx="6" ry="3" fill="#FECDD3" />
      <ellipse cx="58" cy="51" rx="6" ry="3" fill="#FECDD3" />
      <g fill="#1E293B">
        <ellipse cx="28" cy="42" rx="3.7" ry="4.5" />
        <ellipse cx="52" cy="42" rx="3.7" ry="4.5" />
        <path d="M35.8 47.7c0-2.3 8.4-2.3 8.4 0 0 1.7-2.6 4.1-4.2 4.1s-4.2-2.4-4.2-4.1Z" />
      </g>
      <g fill="white">
        <circle cx="29" cy="40.5" r="1.2" />
        <circle cx="53" cy="40.5" r="1.2" />
      </g>
      <path
        d="M40 51v2c-1 4-5 4-7 1m7-1c1 4 5 4 7 1"
        stroke="#263650"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path d="M53 64c3 2 5 5 8 9l-7 1-3 4-7-12" fill="#1260D3" />
      <path d="M19 61c12 7 29 8 42 0l-1 7c-10 7-28 7-40-1Z" fill="#1772F6" />
      <path d="M24 65c6 3 13 4 20 4" stroke="#82B5FF" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

type Props = {
  chat: CollectionChat
  context: BotContext
  open: boolean
  onOpen: (open: boolean) => void
  onAsk: (q: string) => void
  onFocus: (turn: ChatTurn, id: string) => void
  onPreview: (q: string) => void
  onConnect: () => void
}

export default function KanshanBot({
  chat,
  context,
  open,
  onOpen,
  onAsk,
  onFocus,
  onPreview,
  onConnect,
}: Props) {
  const [view, setView] = useState<Viewport | null>(null)
  const [pos, setPos] = useState<Point | null>(null)
  const [dismissed, setDismissed] = useState('')
  const position = useRef<Point | null>(null)
  const badge = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ id: number; start: Point; origin: Point; moved: boolean } | null>(null)
  const ignoreClick = useRef(false)
  const guide = guideFor(context)
  const key = JSON.stringify([context.kind, context.id ?? context.label])
  const enabled = chat.ready && context.kind !== 'waiting' && context.kind !== 'guest'
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(positionKey) ?? 'null')
      if (Number.isFinite(stored?.x) && Number.isFinite(stored?.y)) position.current = stored
    } catch {
      /* Use the default corner when storage is unavailable. */
    }
    function resize() {
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const point = clampAnchor(
        position.current ?? { x: viewport.width - 86, y: viewport.height - 106 },
        viewport,
      )
      position.current = point
      setView(viewport)
      setPos(point)
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  function close() {
    onOpen(false)
    badge.current?.focus({ preventScroll: true })
  }
  function down(e: ReactPointer<HTMLElement>) {
    if (
      !pos ||
      e.button !== 0 ||
      !e.isPrimary ||
      (e.target as Element).closest('.bot-head-actions')
    )
      return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      id: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      origin: pos,
      moved: false,
    }
    ignoreClick.current = false
  }
  function move(e: ReactPointer<HTMLElement>) {
    const d = drag.current
    if (!view || !d || d.id !== e.pointerId) return
    const dx = e.clientX - d.start.x,
      dy = e.clientY - d.start.y
    if (!d.moved && Math.hypot(dx, dy) < 5) return
    d.moved = true
    const next = clampAnchor({ x: d.origin.x + dx, y: d.origin.y + dy }, view)
    position.current = next
    setPos(next)
  }
  function end(e: ReactPointer<HTMLElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (d.moved) {
      ignoreClick.current = true
      try {
        localStorage.setItem(positionKey, JSON.stringify(position.current))
      } catch {
        /* Position lasts for this visit. */
      }
    }
    drag.current = null
  }
  const handlers = {
    onPointerDown: down,
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  }
  const geometry = view && pos ? placePopover(pos, view, !open) : undefined
  function quick() {
    if (context.kind === 'guest') {
      onConnect()
      return
    }
    onOpen(true)
    if (enabled) onAsk(guide.prompts[0])
  }
  return (
    <div
      className="kanshan"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') close()
      }}
    >
      <button
        ref={badge}
        className="kanshan-badge"
        aria-label="看山助手"
        aria-expanded={open}
        style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
        {...handlers}
        onClick={(e) => {
          if (!ignoreClick.current || e.detail === 0) onOpen(!open)
          ignoreClick.current = false
        }}
      >
        <KanshanFox />
        <i />
        <span>看山助手</span>
      </button>
      {open ? (
        <section className="bot-window" aria-label="刘看山收藏助手" role="dialog" style={geometry}>
          <header className="bot-head" {...handlers}>
            <KanshanFox />
            <div>
              <strong>刘看山</strong>
              <small>记忆中 · {chat.turns.length} 轮</small>
            </div>
            <div className="bot-head-actions">
              <button disabled={!chat.turns.length} onClick={chat.forget}>
                清空记忆
              </button>
              <button aria-label="收起助手" onClick={close}>
                <Icon name="close" />
              </button>
            </div>
          </header>
          {context.kind === 'guest' && (
            <button className="link-control bot-connect" onClick={onConnect}>
              连接知乎
            </button>
          )}
          <CopilotChat
            chat={chat}
            avatar={<KanshanFox />}
            prompts={guide.prompts}
            enabled={enabled}
            greeting={enabled ? '我是刘看山。今天想一起翻翻哪段收藏？' : guide.tip}
            onAsk={onAsk}
            onFocus={onFocus}
            onPreview={onPreview}
          />
        </section>
      ) : (
        dismissed !== key && (
          <aside
            className="bot-tip"
            aria-label="看山提示"
            style={
              geometry
                ? {
                    left: geometry.left,
                    width: geometry.width,
                    maxHeight: geometry.height,
                    ...(pos && view && geometry.top + geometry.height < pos.y
                      ? { bottom: view.height - pos.y + gap }
                      : { top: geometry.top, bottom: 'auto' }),
                  }
                : undefined
            }
          >
            <button
              className="tip-close"
              aria-label="关闭本条提示"
              onClick={() => setDismissed(key)}
            >
              ×
            </button>
            <p>{guide.tip}</p>
            <button className="tip-ask" onClick={quick}>
              {guide.action} →
            </button>
          </aside>
        )
      )}
    </div>
  )
}
