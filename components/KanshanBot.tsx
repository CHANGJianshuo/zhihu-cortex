'use client'

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointer } from 'react'
import CopilotChat, { type CollectionChat } from './CopilotChat'
import { Icon } from './Icon'
import KanshanButton from './KanshanButton'
import type { ChatTurn } from '../lib/types'

type Point = { x: number; y: number }
type Viewport = { width: number; height: number }
const positionKey = 'zhicortex_kanshan_pos'
const buttonSize = { width: 64, height: 86 },
  margin = 12,
  gap = 10
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high))

export function clampAnchor(point: Point, view: Viewport): Point {
  return {
    x: clamp(point.x, margin, view.width - buttonSize.width - margin),
    y: clamp(point.y, margin, view.height - buttonSize.height - margin),
  }
}

export function placePopover(anchor: Point, view: Viewport, bubble = false) {
  const width = Math.min(bubble ? 240 : 376, view.width - 2 * margin)
  const height = Math.min(bubble ? 124 : 520, view.height * 0.72)
  const above = anchor.y - gap - margin
  const below = view.height - margin - anchor.y - buttonSize.height - gap
  const left = clamp(anchor.x + buttonSize.width - width, margin, view.width - width - margin)
  if (above >= height) return { left, top: anchor.y - gap - height, width, height }
  if (below >= height) return { left, top: anchor.y + buttonSize.height + gap, width, height }
  const side =
    anchor.x >= width + gap + margin ? anchor.x - gap - width : anchor.x + buttonSize.width + gap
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
    top: above >= below ? margin : anchor.y + buttonSize.height + gap,
    width,
    height: Math.min(height, available),
  }
}

export type BotContext = {
  kind: 'guest' | 'waiting' | 'overview' | 'node' | 'insight' | 'period' | 'post' | 'lens'
  label: string
  personal: number
  anchorIds?: string[]
  id?: string
}
export function guideFor({ kind, label, personal }: BotContext): { tip: string; prompts: string[]; extraPrompts: string[] } {
  switch (kind) {
    case 'guest':
      return {
        tip: '嗨，我是 MindScope 的刘看山！连接知乎后，我可以帮你盘点收藏夹里的干货～',
        prompts: [], extraPrompts: [],
      }
    case 'waiting':
      return { tip: '收藏同步完成后，我就能带你回看原帖啦。', prompts: [], extraPrompts: [] }
    case 'overview':
      return {
        tip: '我已经读完你的 ' + personal + ' 篇收藏啦！点我随时提问，我会在脑图上帮你点亮答案～',
        extraPrompts: [
          `从「${label}」出发，我的收藏还关联哪些领域？`,
          `我收藏最多的领域里，有哪些相互印证的经验？`,
          `有哪些我很少收藏、但值得了解的知乎观点？`,
        ],
        prompts: [
          '总结我在「' + label + '」收藏的重点',
          '这些收藏里有哪些相反的观点？',
          '我可以先实践哪条建议？',
        ],
      }
    case 'node':
      return {
        tip: '正在看「' + label + '」？我可以帮你找出这个话题里的核心经验。',
        extraPrompts: [
          `「${label}」和我其他脑区的收藏有什么联系？`,
          `这个主题有哪些少数派观点，依据是什么？`,
          `如果只读两篇入门回答，应该从哪里开始？`,
        ],
        prompts: [
          `梳理我在「${label}」的收藏重点与知乎高赞共识`,
          `「${label}」里大家分歧最大的问题是什么？`,
          `围绕「${label}」有哪些实用的行动建议？`,
        ],
      }
    case 'insight':
      return {
        tip: '正在对照「' + label + '」？点我结合你的收藏梳理依据和分歧。',
        extraPrompts: [
          `关于「${label}」，哪条证据最影响判断？`,
          `双方用到的例子能放在一起比较吗？`,
          `改变哪个条件最可能改变结论？`,
        ],
        prompts: [
          `结合我的收藏和知乎回答，「${label}」该怎么权衡？`,
          '最近知乎上对这个问题有哪些新讨论或补充视角？',
          '这两种观点各自成立的前提和容易踩的坑是什么？',
        ],
      }
    case 'period':
      return {
        tip: '想串联看看 ' + label + ' 你关注的重点吗？点我试试。',
        extraPrompts: [
          `${label} 的收藏主要集中在哪些脑区？`,
          `这段时间和我平时关注的话题有什么不同？`,
          `当时的哪些说法值得用今天的回答再核对？`,
        ],
        prompts: [
          `串联回顾 ${label} 我关注的重点与知乎代表性观点`,
          '当时收藏的这些经验放到现在有哪些新变化？',
          '这一时期哪几篇回答最值得重读？',
        ],
      }
    case 'post':
      return {
        tip: '这篇回答值得记住什么？我可以结合你的其他收藏一起读。',
        extraPrompts: [
          `「${label}」最值得核对的假设是什么？`,
          `我的收藏里有能印证这篇回答的例子吗？`,
          `怎样用一个小实验检验作者的建议？`,
        ],
        prompts: [
          `结合我的收藏和知乎其他回答，怎么评价「${label}」的观点？`,
          '这篇回答里的建议有哪些适用前提或反例？',
          '围绕这个话题，知乎上还有哪些值得看的近期讨论？',
        ],
      }
    case 'lens':
      return {
        tip: '在看「' + label + '」？我可以带你回到原帖比较证据。',
        extraPrompts: [
          `「${label}」中哪些判断仍缺少证据？`,
          `不同领域的收藏对这里的问题有何启发？`,
          `最近的知乎讨论补充了哪些条件？`,
        ],
        prompts: [
          '结合收藏，梳理「' + label + '」里值得留意的观点。',
          '哪些说法需要核对时间？',
          '我应该先读哪篇原帖？',
        ],
      }
  }
}

type Props = {
  chat: CollectionChat
  context: BotContext
  promptRevision?: number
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
  promptRevision,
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
  const [dragging, setDragging] = useState(false)
  const [landed, setLanded] = useState(false)
  const [tilt, setTilt] = useState(0)
  const [fresh, setFresh] = useState(false)
  const swingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const landTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingKey = useRef<number | undefined>(undefined)
  const last = chat.turns.at(-1)
  useEffect(() => {
    if (chat.pending) pendingKey.current = last?.key
    const arrived = !chat.pending && !!last?.result && last.key === pendingKey.current
    if (!chat.pending) pendingKey.current = undefined
    setFresh(arrived)
    if (arrived) {
      const timer = setTimeout(() => setFresh(false), 420)
      return () => clearTimeout(timer)
    }
  }, [chat.pending, last?.key, last?.result])
  const position = useRef<Point | null>(null)
  const badge = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ id: number; start: Point; origin: Point; moved: boolean; lastX: number; time: number; animate: boolean } | null>(null)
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
    return () => {
      window.removeEventListener('resize', resize)
      clearTimeout(swingTimer.current)
      clearTimeout(landTimer.current)
    }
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
      lastX: e.clientX,
      time: e.timeStamp,
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    }
    clearTimeout(landTimer.current)
    setLanded(false)
    ignoreClick.current = false
  }
  function move(e: ReactPointer<HTMLElement>) {
    const d = drag.current
    if (!view || !d || d.id !== e.pointerId) return
    const dx = e.clientX - d.start.x,
      dy = e.clientY - d.start.y
    if (!d.moved && Math.hypot(dx, dy) < 5) return
    d.moved = true
    setDragging(true)
    if (d.animate) {
      const dt = Math.max(8, e.timeStamp - d.time || 16)
      setTilt(clamp((e.clientX - d.lastX) * 16 / dt * 0.55, -15, 15))
      clearTimeout(swingTimer.current)
      swingTimer.current = setTimeout(() => setTilt(0), 85)
    }
    d.lastX = e.clientX
    d.time = e.timeStamp
    const next = clampAnchor({ x: d.origin.x + dx, y: d.origin.y + dy }, view)
    position.current = next
    setPos(next)
  }
  function end(e: ReactPointer<HTMLElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (d.moved) {
      ignoreClick.current = true
      clearTimeout(swingTimer.current)
      setTilt(0)
      setDragging(false)
      if (d.animate) {
        setLanded(true)
        landTimer.current = setTimeout(() => setLanded(false), 340)
      }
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
    onLostPointerCapture: end,
  }
  const geometry = view && pos ? placePopover(pos, view, !open) : undefined
  function quick() {
    if (context.kind === 'guest') {
      onConnect()
      return
    }
    onOpen(true)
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
        data-dragging={dragging}
        data-landed={landed}
        data-thinking={chat.pending}
        aria-label="问问看山"
        aria-expanded={open}
        style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
        {...handlers}
        onClick={(e) => {
          if (!ignoreClick.current || e.detail === 0) onOpen(!open)
          ignoreClick.current = false
        }}
      >
        <span className="kanshan-motion" style={{ '--kanshan-tilt': tilt + 'deg' } as CSSProperties}>
          <img className="kanshan-standing" src="/kanshan-2d-full.png" alt="" draggable={false}
            style={{ transform: !pos || !view || pos.x > view.width * 0.5 ? 'scaleX(-1)' : 'scaleX(1)' }} />
        </span>
        {chat.pending && <span className="kanshan-thinking" aria-hidden="true">···</span>}
        <span className="kanshan-name">问问看山</span>
      </button>
      {open ? (
        <section className="bot-window" data-dragging={dragging} aria-label="知乎智能助手刘看山" role="dialog" style={geometry}>
          <header className="bot-head" {...handlers}>
            <span className="bot-head-avatar" data-pending={chat.pending} data-fresh={fresh} data-ready={enabled}>
              <img src="/kanshan-2d-avatar.png" width={34} height={34} alt="" draggable={false} />
            </span>
            <div>
              <strong>刘看山</strong>
              <small role="status">{chat.pending ? '正在翻阅思考…' : `记忆中 · ${chat.turns.length} 轮`}</small>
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
            contextLabel={context.label}
            prompts={guide.prompts}
            extraPrompts={guide.extraPrompts}
            promptScope={JSON.stringify([key, promptRevision])}
            enabled={enabled}
            greeting={enabled ? '我是刘看山。想聊聊你的收藏，还是看看知乎上的其他观点？' : guide.tip}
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
            {guide.prompts.length ? (
              <KanshanButton compact onClick={quick} />
            ) : (
              <button className="tip-ask" onClick={quick}>{context.kind === 'guest' ? '连接知乎' : '查看助手'}</button>
            )}
          </aside>
        )
      )}
    </div>
  )
}
