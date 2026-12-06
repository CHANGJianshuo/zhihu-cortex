import { domains } from '../lib/domains'
import { axes, pivot, surfaceRadius } from './anatomy/model'

// Model space: X points right, Y superior, Z anterior.
export type Vec = [number, number, number]
export interface Camera {
  yaw: number
  pitch: number
  zoom: number
}
export interface Projection {
  x: number
  y: number
  z: number
  scale: number
}
export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value))
const { sin, cos, PI } = Math

export function surface(u: number, v: number, side: number, depth = 1): Vec {
  u = clamp(u, -1, 1)
  v = clamp(v, 0, 1)
  const a = (PI * u) / 2,
    b = PI * v
  const r = surfaceRadius(u, v, side) * depth
  return [
    side * (pivot + axes[0] * cos(a) * sin(b) * r),
    axes[1] * cos(a) * cos(b) * r,
    axes[2] * sin(a) * r,
  ]
}
export function transform(camera: Camera, width: number, height: number) {
  const ca = cos(camera.yaw),
    sa = sin(camera.yaw),
    cb = cos(camera.pitch),
    sb = sin(camera.pitch)
  const verticalExtent = Math.hypot(
    1.09 * cb,
    sb * Math.hypot(1.43 * ca, 0.99 * sa),
  )
  const size =
    Math.min(
      width * 0.3,
      (height * (width < 540 ? 0.395 : 0.36)) / verticalExtent,
    ) * camera.zoom
  const centerX = width * 0.5,
    centerY = height * 0.5 - 0.075 * cb * size
  const eyeDistance = 5.7
  const view = (p: Vec): Vec => {
    const across = ca * p[0] - sa * p[2],
      front = sa * p[0] + ca * p[2]
    return [across, cb * p[1] - sb * front, sb * p[1] + cb * front]
  }
  const project = (
    p: Vec,
    radial = 1,
    out: Projection = { x: 0, y: 0, z: 0, scale: 1 },
  ) => {
    const front = sa * p[0] + ca * p[2]
    out.z = (sb * p[1] + cb * front) * radial
    out.scale = eyeDistance / (eyeDistance - out.z)
    const factor = size * out.scale * radial
    out.x = centerX + (ca * p[0] - sa * p[2]) * factor
    out.y = centerY - (cb * p[1] - sb * front) * factor
    return out
  }
  return { ca, sa, cb, sb, size, centerX, centerY, eyeDistance, view, project }
}

/** Nearest domain on the same hemisphere, in cortical surface coordinates. */
export function corticalDomain(u: number, v: number, side: number) {
  let best = 0,
    distance = Infinity
  for (let i = 0; i < domains.length; i++) {
    const d = domains[i]
    if (d.locus && d.locus !== 'cerebrum') continue
    if (side < 0 !== (d.side === 'left')) continue
    const delta = (u - d.u) ** 2 + 2 * (v - d.v) ** 2
    if (delta < distance) {
      best = i
      distance = delta
    }
  }
  return best
}
