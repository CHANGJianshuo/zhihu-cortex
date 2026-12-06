import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'

export interface Profile {
  uid: string
  name: string
  mode: 'host' | 'oauth'
  avatar?: string
  headline?: string
}
interface Session {
  user: Profile
  token?: string
}
export interface Grant {
  state: string
  appId: string
  appKey: string
  redirectUri: string
}
const cookie = 'zhicortex_session'
const pending = 'zhicortex_oauth'

function key(purpose: string) {
  const secret = process.env.SESSION_SIGNING_SECRET
  if (!secret) throw new Error('服务端会话密钥未配置')
  return createHmac('sha256', secret).update(purpose).digest()
}
function seal(value: unknown, name: string, age: number) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(name + '/encrypt'), iv)
  const encoded = Buffer.from(
    JSON.stringify({ exp: Date.now() + age * 1000, value }),
  )
  const body = Buffer.concat([
    iv,
    cipher.update(encoded),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64url')
  const signature = createHmac('sha256', key(name + '/sign'))
    .update(body)
    .digest('base64url')
  return body + '.' + signature
}
function unseal<T>(raw: string | undefined, name: string): T | null {
  try {
    if (!raw || raw.length > 4096) return null
    const [body, sig] = raw.split('.')
    const mac = createHmac('sha256', key(name + '/sign'))
      .update(body)
      .digest()
    if (!timingSafeEqual(mac, Buffer.from(sig, 'base64url'))) return null
    const buf = Buffer.from(body, 'base64url')
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key(name + '/encrypt'),
      buf.subarray(0, 12),
    )
    decipher.setAuthTag(buf.subarray(-16))
    const data = JSON.parse(
      Buffer.concat([
        decipher.update(buf.subarray(12, -16)),
        decipher.final(),
      ]).toString(),
    )
    return data.exp > Date.now() ? data.value : null
  } catch {
    return null
  }
}
function write(res: NextResponse, name: string, value: unknown, age: number, req: NextRequest) {
  const secure = new URL(requestOrigin(req)).protocol === 'https:'
  res.cookies.set(name, value === null ? '' : seal(value, name, age), {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: age,
  })
}
export function requestOrigin(req: NextRequest) {
  const first = (name: string) => req.headers.get(name)?.split(',')[0].trim()
  const proto = first('x-forwarded-proto') ?? req.nextUrl.protocol.slice(0, -1)
  const host = first('x-forwarded-host') ?? first('host') ?? req.nextUrl.host
  if (/^https?$/.test(proto) && /^[a-z0-9.[\]:-]+$/i.test(host)) {
    try { return new URL(proto + '://' + host).origin } catch { /* Invalid authority. */ }
  }
  return req.nextUrl.origin
}
export function redirectUri(req?: NextRequest) {
  const configured = process.env.ZHIHU_OAUTH_REDIRECT_URI?.trim()
  const origin = req ? requestOrigin(req) : undefined
  if (configured) {
    const url = new URL(configured)
    const localDefault = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.port === '3000'
    if (!origin || !localDefault || url.origin === origin) return url.href
  }
  return new URL('/api/auth/zhihu/callback', origin ?? 'http://localhost').href
}
export const session = (req: NextRequest) =>
  unseal<Session>(req.cookies.get(cookie)?.value, cookie)
export const getGrant = (req: NextRequest) =>
  unseal<Grant>(req.cookies.get(pending)?.value, pending)
export const setGrant = (res: NextResponse, data: Grant | null, req: NextRequest) =>
  write(res, pending, data, data ? 600 : 0, req)
export const setSession = (
  res: NextResponse,
  data: Session | null,
  req: NextRequest,
  age = 86400,
) => write(res, cookie, data, data ? age : 0, req)
export function matchesState(actual: string, expected: string) {
  return timingSafeEqual(
    createHash('sha256').update(actual).digest(),
    createHash('sha256').update(expected).digest(),
  )
}
export function validOrigin(req: NextRequest) {
  const origin = req.headers.get('origin')
  return (!origin || origin === requestOrigin(req)) &&
    req.headers.get('sec-fetch-site') !== 'cross-site'
}
export function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  })
}
