import type { transform } from '../cortex-geometry'
import type { corticalFibers } from './model'

type Fibers = ReturnType<typeof corticalFibers>
type View = Pick<
  ReturnType<typeof transform>,
  'ca' | 'sa' | 'cb' | 'sb' | 'size' | 'centerX' | 'centerY' | 'eyeDistance'
>
export interface Ink {
  color: string
  opacity: number
}
export interface FiberFrame {
  view: View
  w: number
  h: number
  dpr: number
  inks: Ink[]
}
export type FiberMessage =
  | { canvas: OffscreenCanvas; fibers: Fibers; regions: Uint8Array }
  | FiberFrame

// Depth affects the ink on each individual fiber. The space between fibers stays clear.
const weights = [
  { width: 0.59, alpha: 0.038 },
  { width: 0.69, alpha: 0.085 },
  { width: 0.76, alpha: 0.2 },
  { width: 0.85, alpha: 0.4 },
  { width: 0.94, alpha: 0.54 },
  { width: 1.05, alpha: 0.68 },
]
const TAU = 2 * Math.PI

export class FiberDrawing {
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  private x: Float32Array
  private y: Float32Array
  private band: Uint8Array
  private z: Float32Array
  private light: Float32Array
  private pixel: Int32Array
  private depth = new Float32Array(0)

  constructor(
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    private fibers: Fibers,
    private regions: Uint8Array,
  ) {
    this.ctx = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
    const { positions } = fibers
    const count = positions.length / 3
    this.x = new Float32Array(count)
    this.y = new Float32Array(count)
    this.band = new Uint8Array(count)
    this.z = new Float32Array(count)
    this.light = new Float32Array(count)
    this.pixel = new Int32Array(count)
  }

  private project(view: View, w: number, h: number) {
    const { ca, sa, cb, sb, size, centerX, centerY, eyeDistance } = view
    const { positions: p, normals: n } = this.fibers
    const cell = Math.max(5, Math.min(18, size * 0.042))
    const cols = Math.ceil(w / cell) + 2,
      rows = Math.ceil(h / cell) + 2
    if (this.depth.length !== cols * rows)
      this.depth = new Float32Array(cols * rows)
    this.depth.fill(-Infinity)
    for (let i = 0, k = 0; i < this.x.length; i++, k += 3) {
      const x = p[k],
        y = p[k + 1],
        z = p[k + 2]
      const front = sa * x + ca * z,
        depth = sb * y + cb * front
      const scale = (size * eyeDistance) / (eyeDistance - depth)
      this.x[i] = centerX + (ca * x - sa * z) * scale
      this.y[i] = centerY - (cb * y - sb * front) * scale
      this.z[i] = depth
      const nx = n[k],
        ny = n[k + 1],
        nz = n[k + 2],
        nf = sa * nx + ca * nz
      this.light[i] =
        -0.38 * (ca * nx - sa * nz) +
        0.57 * (cb * ny - sb * nf) +
        0.73 * (sb * ny + cb * nf)
      const col = Math.floor(this.x[i] / cell) + 1,
        row = Math.floor(this.y[i] / cell) + 1
      const visible = col > 0 && col < cols - 1 && row > 0 && row < rows - 1
      const pixel = visible ? row * cols + col : -1
      this.pixel[i] = pixel
      if (visible && depth > this.depth[pixel]) this.depth[pixel] = depth
    }
    const nearest = this.depth
    for (let i = 0; i < this.pixel.length; i++) {
      const k = this.pixel[i]
      if (k < 0) {
        this.band[i] = 1
        continue
      }
      const front = Math.max(
        nearest[k],
        nearest[k - 1],
        nearest[k + 1],
        nearest[k - cols],
        nearest[k + cols],
      )
      const gap = front - this.z[i],
        light = this.light[i]
      if (gap > 0.16) this.band[i] = gap > 0.56 ? 0 : gap > 0.31 ? 1 : 2
      else this.band[i] = light > 0.72 ? 3 : light > 0.14 ? 4 : 5
    }
  }

  draw({ view, w, h, dpr, inks }: FiberFrame) {
    const width = Math.max(1, Math.round(w * dpr)),
      height = Math.max(1, Math.round(h * dpr))
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    const ctx = this.ctx
    ctx.setTransform(width / w, 0, 0, height / h, 0, 0)
    ctx.clearRect(0, 0, w, h)
    this.project(view, w, h)
    const compact = view.size < 135 || (w < 540 && view.size < 235)
    const weight = Math.max(0.78, Math.min(1.38, Math.sqrt(view.size / 230)))
    const paths = weights.map(() => inks.map(() => new Path2D()))
    const dots = weights.map(() => inks.map(() => new Path2D()))
    const { x, y, band, regions } = this
    let start = 0
    for (const [strand, count] of this.fibers.lengths.entries()) {
      let previous: Path2D | undefined
      const bank = this.fibers.banks[strand]
      const posterior = start >= this.fibers.cerebralVertices
      const end = start + count,
        spacing = (bank ? 8 : 5) + (strand % 5)
      if (bank >= 4) {
        // Short edges sampled directly from the MRI carry the shading of a sulcal bank.
        if (
          band[start] >= 2 &&
          (!compact || (band[start] >= 3 && strand % 3 === 0))
        ) {
          const shade =
            0.12 +
            (bank - 4) * 0.16 +
            0.48 * (1 - Math.max(0, this.light[start]))
          const level = Math.min(
            band[start],
            Math.min(5, Math.floor(shade * 6)),
          )
          const path = paths[level][regions[start]]
          path.moveTo(x[start], y[start])
          path.lineTo(x[end - 1], y[end - 1])
          if (strand % 3 === 0) {
            const dotsAtBank = dots[level][regions[start]]
            const r = (0.58 + 0.37 * shade) * weight
            dotsAtBank.moveTo(x[start] + r, y[start])
            dotsAtBank.arc(x[start], y[start], r, 0, TAU)
          }
        }
        start = end
        continue
      }
      if (
        compact &&
        (bank === 3 ||
          (bank === 1 && strand % 2 === 0) ||
          (bank === 0 && strand % 6 === 0))
      ) {
        start = end
        continue
      }
      for (let i = start; i < end; i++) {
        if ((compact || posterior) && band[i] === 0) {
          previous = undefined
          continue
        }
        const level =
            bank === 2 && band[i] >= 3 ? Math.min(5, band[i] + 1) : band[i],
          domain = regions[i]
        if (i > start && !(posterior && band[i - 1] === 0)) {
          const path = paths[level][domain]
          if (previous !== path) path.moveTo(x[i - 1], y[i - 1])
          path.lineTo(x[i], y[i])
          previous = path
        }
        if (
          i === start ||
          i === end - 1 ||
          (i - start + strand) % spacing === 0
        ) {
          const r =
            (i === start && strand % 4 === 0
              ? 1.78
              : (bank ? 0.84 : 1.04) + (strand % 3) * 0.16) * weight * (posterior ? 0.68 : 1)
          const dot = dots[level][domain]
          dot.moveTo(x[i] + r, y[i])
          dot.arc(x[i], y[i], r, 0, TAU)
        }
      }
      start = end
    }
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const [level, style] of weights.entries()) {
      ctx.lineWidth = style.width * weight
      for (const [region, ink] of inks.entries()) {
        ctx.strokeStyle = ctx.fillStyle = ink.color
        ctx.globalAlpha = style.alpha * ink.opacity
        ctx.stroke(paths[level][region])
        if (level >= 3) {
          // Batch the penumbra of nearby stellar points by pigment and depth.
          ctx.globalAlpha *= 0.16
          ctx.lineWidth = 2.4 * weight
          ctx.stroke(dots[level][region])
          ctx.lineWidth = style.width * weight
        }
        ctx.globalAlpha = Math.min(0.9, style.alpha * 1.24) * ink.opacity
        ctx.fill(dots[level][region])
      }
    }
    ctx.globalAlpha = 1
  }
}
