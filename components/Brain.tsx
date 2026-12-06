'use client'

import { useEffect, useMemo, useRef } from 'react'
import type { Graph, BrainHighlight } from '../lib/types'
import { CorticalLayer } from './anatomy/layer'
import { clamp, transform, type Camera } from './cortex-geometry'
import {
  focusAngles,
  makeLayout,
  shortestAngle,
  type Lens,
  type Site,
  type TargetKind,
} from './cortex-layout'
import { CortexPainter } from './cortex-painter'

export type BrainView = 'global' | 'left' | 'right' | 'top'
export interface BrainProps {
  graph: Graph | null
  layout?: ReturnType<typeof makeLayout>
  citations?: { rank: number; id: string }[]
  activeHighlight?: BrainHighlight | null
  focusKey?: number
  personalOnly?: boolean
  domainFilter?: string | null
  lens: Lens
  view: BrainView
  resetKey?: number
  year?: number | null
  selectedId?: string | null
  choice?: number
  winningId?: string | null
  focusId?: string | null
  onSelect: (id: string, kind: TargetKind, level?: Site['level']) => void
  onCollide: (a: string, b: string) => void
}
const presets: Record<BrainView, Camera> = {
  global: { yaw: 1.20, pitch: -0.12, zoom: 1.02 },
  top: { yaw: 0, pitch: Math.PI / 2, zoom: 1 },
  left: { yaw: -Math.PI / 2, pitch: 0.08, zoom: 1.08 },
  right: { yaw: Math.PI / 2, pitch: 0.08, zoom: 1.08 },
}
export default function Brain(props: BrainProps) {
  const element = useRef<HTMLCanvasElement>(null)
  const anatomy = useRef<HTMLDivElement>(null)
  const layout = useMemo(() => props.layout ?? makeLayout(props.graph), [props.layout, props.graph])
  const state = useRef({ props, layout })
  state.current = { props, layout }
  useEffect(() => {
    const canvas = element.current
    if (!canvas || !anatomy.current) return
    const ctx = canvas.getContext('2d', {
      alpha: true,
    })
    if (!ctx) return
    const cortex = new CorticalLayer(anatomy.current)
    const painter = new CortexPainter(ctx)
    const initial = presets[state.current.props.view] ?? presets.global
    const camera = { ...initial },
      target = { ...initial }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let motion = !media.matches,
      w = 1,
      h = 1,
      dpr = 1,
      raf = 0,
      tick = 0,
      visible = true
    let pointer: {
      x: number
      y: number
      startX: number
      startY: number
      dragged: boolean
    } | null = null
    let hover: Site | null = null,
      shiftId: string | null = null,
      lastInteractionTime = 0,
      hoverSpeed = 1
    let cursor: { x: number; y: number; clusters: boolean } | null = null
    let energizedAt = -Infinity
    let old = state.current.props,
      oldLayout = state.current.layout
    const resize = () => {
      const box = canvas.getBoundingClientRect()
      w = box.width
      h = box.height
      dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      const width = Math.max(1, Math.round(w * dpr))
      const height = Math.max(1, Math.round(h * dpr))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()
    const visibility = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? true
    })
    visibility.observe(canvas)
    const animate = (time: number) => {
      raf = requestAnimationFrame(animate)
      if (!visible || document.hidden || w < 2 || h < 2) return
      const dt = clamp((time - tick) / 1000, 0, 0.06)
      tick = time
      const { props: p, layout: network } = state.current
      const sceneChanged =
        oldLayout !== network || old.personalOnly !== p.personalOnly
      if (sceneChanged) {
        hover = null
        shiftId = null
        oldLayout = network
      }
      if (old.view !== p.view || old.resetKey !== p.resetKey) {
        const next = presets[p.view] ?? presets.global
        Object.assign(target, next, {
          yaw: shortestAngle(next.yaw, camera.yaw),
        })
        lastInteractionTime = time
        hover = null
      } else if (
        old.personalOnly === p.personalOnly &&
        old.domainFilter !== p.domainFilter &&
        (p.domainFilter || !p.focusId || p.focusId === old.focusId)
      ) {
        const domain = network.sites.find(
          (s) => s.level === 1 && s.domain === p.domainFilter,
        )
        const next = domain
          ? { ...focusAngles(domain.p), zoom: 1.14 }
          : presets[p.view]
        Object.assign(target, next, {
          yaw: shortestAngle(next.yaw, camera.yaw),
        })
        lastInteractionTime = time
      } else if (
        old.graph &&
        old.personalOnly === p.personalOnly &&
        ((p.focusId &&
          (old.focusId !== p.focusId || old.focusKey !== p.focusKey)) ||
          (p.selectedId && old.selectedId !== p.selectedId))
      ) {
        const site = network.byId.get(
          (p.focusId &&
          (p.focusId !== old.focusId || old.focusKey !== p.focusKey)
            ? p.focusId
            : p.selectedId) ?? '',
        )
        if (site) {
          const face = focusAngles(site.p)
          target.yaw = shortestAngle(face.yaw, camera.yaw)
          target.pitch = face.pitch
          target.zoom =
            p.activeHighlight && !old.activeHighlight
              ? 1.09
              : Math.max(target.zoom, 1.11)
          lastInteractionTime = time
        }
      }
      if (old.choice !== p.choice || old.winningId !== p.winningId)
        energizedAt = time
      old = p
      if (cursor && !pointer && !sceneChanged) {
        hover = painter.pick(cursor.x, cursor.y, cursor.clusters) ?? null
        canvas.style.cursor = hover ? 'pointer' : 'grab'
      }
      const idleFactor = lastInteractionTime
        ? clamp((time - lastInteractionTime - 1800) / 1200, 0, 1)
        : 1
      hoverSpeed += ((hover ? 0.15 : 1) - hoverSpeed) * (1 - Math.exp(-9 * dt))
      const orbit =
        motion && !pointer && p.view === 'global' ? idleFactor * hoverSpeed : 0
      target.yaw += dt * 0.095 * orbit
      const bob = 0.045 * Math.sin(time * 0.00055) * orbit
      const ease = motion ? 1 - Math.exp(-(pointer ? 26 : 7.4) * dt) : 1
      camera.yaw += (target.yaw - camera.yaw) * ease
      camera.pitch += (target.pitch + bob - camera.pitch) * ease
      camera.zoom += (target.zoom - camera.zoom) * ease
      cortex.draw(
        transform(camera, w, h),
        w,
        h,
        dpr,
        network.sites.length > 0,
        p.domainFilter ?? network.byId.get(p.selectedId ?? '')?.domain,
        p.activeHighlight?.domains,
      )
      painter.draw(w, h, dpr, camera, network, {
        ...p,
        view: p.view,
        hover,
        shiftId,
        time,
        motion,
        boost: Math.max(0, 1 - (time - energizedAt) / 1250),
      })
    }
    raf = requestAnimationFrame(animate)
    const coordinates = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      return [e.clientX - rect.left, e.clientY - rect.top]
    }
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return
      const [x, y] = coordinates(e)
      lastInteractionTime = performance.now()
      pointer = { x, y, startX: x, startY: y, dragged: false }

      canvas.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!e.isPrimary) return
      const [x, y] = coordinates(e)
      if (pointer) {
        if (Math.hypot(x - pointer.startX, y - pointer.startY) > 4)
          pointer.dragged = true
        if (pointer.dragged) {
          target.yaw -= (x - pointer.x) * 0.007
          target.pitch = clamp(
            target.pitch + (y - pointer.y) * 0.006,
            -1.55,
            1.55,
          )
          hover = null
          lastInteractionTime = performance.now()
          canvas.style.cursor = 'grabbing'
        }
        pointer.x = x
        pointer.y = y
      } else {
        cursor = { x, y, clusters: e.shiftKey }
        hover = painter.pick(x, y, e.shiftKey) ?? null
        canvas.style.cursor = hover ? 'pointer' : 'grab'
      }
    }
    const up = (e: PointerEvent) => {
      if (!pointer || !e.isPrimary) return
      const [x, y] = coordinates(e),
        clicked = !pointer.dragged
      pointer = null
      cursor =
        e.pointerType === 'mouse' && x >= 0 && x <= w && y >= 0 && y <= h
          ? { x, y, clusters: e.shiftKey }
          : null
      hover = null
      canvas.style.cursor = 'grab'
      if (canvas.hasPointerCapture(e.pointerId))
        canvas.releasePointerCapture(e.pointerId)
      if (!clicked) return
      const site = painter.pick(x, y, e.shiftKey)
      if (!site) return
      if (e.shiftKey && site.kind === 'cluster') {
        if (shiftId && site.id !== shiftId) {
          state.current.props.onCollide(shiftId, site.id)
          shiftId = null
        } else shiftId = shiftId === site.id ? null : site.id
      } else {
        shiftId = null
        const angles = focusAngles(site.p)
        target.yaw = shortestAngle(angles.yaw, camera.yaw)
        target.pitch = angles.pitch
        target.zoom = Math.max(target.zoom, 1.11)
        lastInteractionTime = performance.now()
        state.current.props.onSelect(site.id, site.kind, site.level)
      }
    }
    const cancel = () => {
      cursor = null
      pointer = null
      hover = null
      canvas.style.cursor = 'grab'
    }
    const leave = () => {
      cursor = null
      if (!pointer) hover = null
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      lastInteractionTime = performance.now()
      target.zoom = clamp(
        target.zoom *
          Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.035 : 0.0012)),
        0.62,
        3.8,
      )
    }
    const keydown = (e: KeyboardEvent) => {
      const actions: Record<string, () => void> = {
        ArrowLeft: () => {
          target.yaw -= 0.17
        },
        ArrowRight: () => {
          target.yaw += 0.17
        },
        ArrowUp: () => {
          target.pitch = clamp(target.pitch + 0.12, -1.55, 1.55)
        },
        ArrowDown: () => {
          target.pitch = clamp(target.pitch - 0.12, -1.55, 1.55)
        },
        '+': () => {
          target.zoom = clamp(target.zoom * 1.12, 0.62, 3.8)
        },
        '-': () => {
          target.zoom = clamp(target.zoom / 1.12, 0.62, 3.8)
        },
        Escape: () => {
          shiftId = null
          Object.assign(target, presets[state.current.props.view])
        },
      }
      if (actions[e.key]) {
        actions[e.key]()
        e.preventDefault()
        lastInteractionTime = performance.now()
      }
    }
    const preference = () => {
      motion = !media.matches
    }
    media.addEventListener('change', preference)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('keydown', keydown)
    return () => {
      cortex.dispose()
      cancelAnimationFrame(raf)
      observer.disconnect()
      visibility.disconnect()
      media.removeEventListener('change', preference)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('keydown', keydown)
    }
  }, [])
  return (
    <>
      <div className="brain-anatomy" ref={anatomy} aria-hidden="true" />
      <canvas
        ref={element}
        tabIndex={0}
        role="img"
        aria-label="三维知识脑图，包含大脑、小脑与脑干。点击星点查看回答或洞察。方向键旋转，加减键缩放，按住 Shift 依次点击两个话题可对照原帖。"
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          position: 'relative',
          cursor: 'grab',
          touchAction: 'none',
        }}
      />
    </>
  )
}
