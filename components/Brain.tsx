'use client'

import { useEffect, useMemo, useRef } from 'react'
import type { Graph } from '../lib/types'
import { clamp, type Camera } from './cortex-geometry'
import {
  focusAngles,
  makeLayout,
  shortestAngle,
  type Lens,
  type Site,
  type TargetKind,
} from './cortex-layout'
import { CortexPainter } from './cortex-painter'

export type BrainView = 'oblique' | 'dorsal' | 'lateral'
export interface BrainProps {
  graph: Graph | null
  lens: Lens
  view: BrainView
  resetKey?: number
  year?: number | null
  selectedId?: string | null
  choice?: number
  winningId?: string | null
  focusId?: string | null
  onSelect: (id: string, kind: TargetKind) => void
  onCollide: (a: string, b: string) => void
}
const presets: Record<BrainView, Camera> = {
  oblique: { yaw: 1.03, pitch: 0.56, zoom: 1.09 },
  dorsal: { yaw: Math.PI, pitch: Math.PI / 2, zoom: 1 },
  lateral: { yaw: Math.PI / 2, pitch: 0.025, zoom: 1.04 },
}
export default function Brain(props: BrainProps) {
  const element = useRef<HTMLCanvasElement>(null)
  const layout = useMemo(() => makeLayout(props.graph), [props.graph])
  const state = useRef({ props, layout })
  state.current = { props, layout }
  useEffect(() => {
    const canvas = element.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', {
      alpha: false,
      willReadFrequently: true,
    })
    if (!ctx) return
    const painter = new CortexPainter(ctx)
    const initial = presets[state.current.props.view] ?? presets.oblique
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
      interaction = 0,
      freeDrift = state.current.props.view === 'oblique'
    let energizedAt = -Infinity
    let old = state.current.props,
      oldLayout = state.current.layout
    const resize = () => {
      const box = canvas.getBoundingClientRect()
      w = box.width
      h = box.height
      dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      canvas.width = Math.max(1, Math.round(w * dpr))
      canvas.height = Math.max(1, Math.round(h * dpr))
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
      const firstGraph = !oldLayout.sites.length && network.sites.length > 0
      if (oldLayout !== network) {
        hover = null
        shiftId = null
        oldLayout = network
      }
      if (old.view !== p.view || old.resetKey !== p.resetKey) {
        const next = presets[p.view] ?? presets.oblique
        Object.assign(target, next, {
          yaw: shortestAngle(next.yaw, camera.yaw),
        })
        freeDrift = p.view === 'oblique'
        hover = null
        interaction = time
      } else if (
        !firstGraph &&
        ((p.focusId && old.focusId !== p.focusId) ||
          (p.selectedId && old.selectedId && old.selectedId !== p.selectedId))
      ) {
        const site = network.byId.get(
          (p.focusId !== old.focusId ? p.focusId : p.selectedId) ?? '',
        )
        if (site) {
          const face = focusAngles(site.p)
          target.yaw = shortestAngle(face.yaw, camera.yaw)
          target.pitch = face.pitch
          target.zoom = Math.max(target.zoom, 1.11)
          freeDrift = false
          interaction = time
        }
      }
      if (old.choice !== p.choice || old.winningId !== p.winningId)
        energizedAt = time
      old = p
      if (
        freeDrift &&
        motion &&
        !hover &&
        !pointer &&
        time - interaction > 4000
      )
        target.yaw += dt * 0.005
      const ease = motion ? 1 - Math.exp(-(pointer ? 26 : 7.4) * dt) : 1
      for (const key of ['yaw', 'pitch', 'zoom'] as const)
        camera[key] += (target[key] - camera[key]) * ease
      painter.draw(w, h, dpr, camera, network, {
        ...p,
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
      pointer = { x, y, startX: x, startY: y, dragged: false }
      interaction = performance.now()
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
          freeDrift = false
          canvas.style.cursor = 'grabbing'
        }
        pointer.x = x
        pointer.y = y
      } else {
        hover = painter.pick(x, y, e.shiftKey) ?? null
        canvas.style.cursor = hover ? 'pointer' : 'grab'
      }
      interaction = performance.now()
    }
    const up = (e: PointerEvent) => {
      if (!pointer || !e.isPrimary) return
      const [x, y] = coordinates(e),
        clicked = !pointer.dragged
      pointer = null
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
        freeDrift = false
        state.current.props.onSelect(site.id, site.kind)
      }
    }
    const cancel = () => {
      pointer = null
      hover = null
      canvas.style.cursor = 'grab'
    }
    const leave = () => {
      if (!pointer) hover = null
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      target.zoom = clamp(
        target.zoom *
          Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.035 : 0.0012)),
        0.58,
        2.05,
      )
      interaction = performance.now()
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
          target.zoom = clamp(target.zoom * 1.12, 0.58, 2.05)
        },
        '-': () => {
          target.zoom = clamp(target.zoom / 1.12, 0.58, 2.05)
        },
        Escape: () => {
          shiftId = null
          Object.assign(target, presets[state.current.props.view])
        },
      }
      if (actions[e.key]) {
        actions[e.key]()
        e.preventDefault()
        freeDrift = false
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
    <canvas
      ref={element}
      tabIndex={0}
      role="img"
      aria-label="可旋转的三维大脑。方向键旋转，加减键缩放，按住 Shift 依次点击两个核团可推演关联。"
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        background: '#fff',
        cursor: 'grab',
        touchAction: 'none',
      }}
    />
  )
}
