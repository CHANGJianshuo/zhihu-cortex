import {
  brainstemDomain,
  cerebellumDomain,
  domains,
  shellTint,
} from '../../lib/domains'
import { corticalDomain, type transform } from '../cortex-geometry'
import { FiberDrawing, type FiberFrame, type Ink } from './fibers'
import { axes, corticalFibers, pivot } from './model'

function vertexDomains() {
  const { positions, leftVertices, cerebralVertices, cerebellumVertices } =
    corticalFibers()
  const regions = new Uint8Array(positions.length / 3)
  for (let i = 0; i < cerebralVertices; i++) {
    const side = i < leftVertices ? -1 : 1
    const x = Math.max(0, (side * positions[i * 3] - pivot) / axes[0])
    const y = positions[i * 3 + 1] / axes[1],
      z = positions[i * 3 + 2] / axes[2]
    regions[i] = corticalDomain(
      (2 * Math.atan2(z, Math.hypot(x, y))) / Math.PI,
      Math.atan2(x, y) / Math.PI,
      side,
    )
  }
  regions.fill(
    domains.indexOf(cerebellumDomain),
    cerebralVertices,
    cerebellumVertices,
  )
  regions.fill(domains.indexOf(brainstemDomain), cerebellumVertices)
  return regions
}
let regions: Uint8Array | undefined

function inksFor(
  populated: boolean,
  focus?: string | null,
  highlighted?: string[],
): Ink[] {
  const subdued = focus || highlighted?.length
  return domains.map((d) => {
    const selected = d.region === focus || highlighted?.includes(d.region)
    if (d.locus && d.locus !== 'cerebrum') {
      return {
        color: selected ? d.color : shellTint(d.color),
        opacity: selected ? 1 : subdued ? 0.2 : populated ? 0.54 : 0.78,
      }
    }
    return {
      color: selected ? d.color : shellTint(d.color),
      opacity:
        !selected && (focus || highlighted?.length)
          ? 0.24
          : populated
            ? 0.73
            : 1,
    }
  })
}

export class CorticalLayer {
  private canvas = document.createElement('canvas')
  private regions = (regions ??= vertexDomains())
  private drawing?: FiberDrawing
  private worker?: Worker
  private busy = false
  private pending?: FiberFrame
  private last?: FiberFrame
  private filterKey = ''
  private inks = inksFor(false)

  constructor(private host: HTMLElement) {
    host.replaceChildren(this.canvas)
    if (
      typeof Worker === 'undefined' ||
      !this.canvas.transferControlToOffscreen
    ) {
      this.useMainThread()
      return
    }
    try {
      const worker = new Worker(
        new URL('./surface.worker.ts', import.meta.url),
        { type: 'module' },
      )
      this.worker = worker
      worker.onerror = this.useMainThread
      worker.onmessage = () => {
        this.busy = false
        if (this.pending) this.paint(this.pending)
      }
      const canvas = this.canvas.transferControlToOffscreen()
      this.busy = true
      worker.postMessage(
        { canvas, fibers: corticalFibers(), regions: this.regions },
        [canvas],
      )
    } catch {
      this.useMainThread()
    }
  }

  private useMainThread = () => {
    this.worker?.terminate()
    this.worker = undefined
    this.pending = undefined
    this.canvas = document.createElement('canvas')
    this.host.replaceChildren(this.canvas)
    this.drawing = new FiberDrawing(this.canvas, corticalFibers(), this.regions)
    if (this.last) this.drawing.draw(this.last)
  }

  private paint(frame: FiberFrame) {
    if (!this.worker) this.drawing!.draw(frame)
    else if (this.busy) this.pending = frame
    else {
      // Coalesce drag events so the worker always receives the newest camera.
      this.pending = undefined
      this.busy = true
      this.worker.postMessage(frame)
    }
  }

  draw(
    view: ReturnType<typeof transform>,
    w: number,
    h: number,
    dpr: number,
    populated: boolean,
    focus?: string | null,
    highlighted?: string[],
  ) {
    const key = [populated, focus, ...(highlighted ?? [])].join('|')
    const last = this.last
    if (
      last &&
      key === this.filterKey &&
      last.w === w &&
      last.h === h &&
      last.dpr === dpr
    ) {
      const angle =
        Math.abs(view.ca - last.view.ca) +
        Math.abs(view.sa - last.view.sa) +
        Math.abs(view.sb - last.view.sb) +
        Math.abs(view.cb - last.view.cb)
      if (
        (angle * view.size + Math.abs(view.size - last.view.size)) * 1.6 <
        0.4
      )
        return
    }
    if (key !== this.filterKey) {
      this.inks = inksFor(populated, focus, highlighted)
      this.filterKey = key
    }
    const { ca, sa, cb, sb, centerX, centerY, size, eyeDistance } = view
    this.last = {
      view: { ca, sa, cb, sb, centerX, centerY, size, eyeDistance },
      w,
      h,
      dpr,
      inks: this.inks,
    }
    this.paint(this.last)
  }

  dispose() {
    this.worker?.terminate()
    this.canvas.remove()
  }
}
