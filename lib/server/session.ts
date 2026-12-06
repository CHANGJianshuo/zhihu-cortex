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
  startedAt?: number
}
const cookie = 'zhicortex_session'
const pending = 'zhicortex_oauth'
const grantLifetime = 60 * 60
const grantLimit = 4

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
function write(res: NextResponse, name: string, value: unknown, age: number, req: NextRequest, path = '/') {
  const secure = new URL(requestOrigin(req)).protocol === 'https:'
  res.cookies.set(name, value === null ? '' : seal(value, name, age), {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path,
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
  if (configured) return new URL(configured).href
  const origin = req ? requestOrigin(req) : undefined
  return new URL('/api/auth/zhihu/callback', origin ?? 'http://localhost').href
}

const handoffLifetime = 2 * 60 * 1000

function signedHandoff(appId: string, callback: string, expiresAt: number) {
  const signature = createHmac('sha256', key('oauth-handoff'))
    .update(JSON.stringify([appId, callback, expiresAt]))
    .digest('base64url')
  return expiresAt + '.' + signature
}

export function loginHandoffUrl(appId: string, callback: string) {
  const url = new URL('/api/auth/zhihu/continue', callback)
  url.searchParams.set('ticket', signedHandoff(appId, callback, Date.now() + handoffLifetime))
  return url
}

export function validLoginHandoff(ticket: string | null, appId: string, callback: string) {
  if (!ticket || !/^\d{13}\.[a-zA-Z0-9_-]{43}$/.test(ticket)) return false
  const expiresAt = Number(ticket.slice(0, 13))
  const now = Date.now()
  return expiresAt > now && expiresAt <= now + handoffLifetime &&
    matchesState(ticket, signedHandoff(appId, callback, expiresAt))
}
export const session = (req: NextRequest) =>
  unseal<Session>(req.cookies.get(cookie)?.value, cookie)
function grantCookies(req: NextRequest) {
  // Include a pending login started before the per-attempt cookies were deployed.
  return req.cookies.getAll().filter(({ name }) =>
    name === pending || /^zhicortex_oauth_[0-9a-f]{64}$/.test(name),
  )
}
function pendingGrants(req: NextRequest) {
  return grantCookies(req).flatMap(({ name, value }) => {
    const grant = unseal<Grant>(value, name)
    return grant ? [{ name, grant }] : []
  }).sort((a, b) => (b.grant.startedAt ?? 0) - (a.grant.startedAt ?? 0))
}
export function getGrant(req: NextRequest, state: string | null) {
  // Cookies are shared between ports. The token exchange must use this callback's origin.
  const pendingHere = pendingGrants(req).filter(({ grant }) =>
    new URL(grant.redirectUri).origin === requestOrigin(req),
  )
  const cleanState = state?.trim() || null
  return (cleanState && pendingHere.find(({ grant }) => matchesState(cleanState, grant.state))) || pendingHere[0]
}
function clearGrant(res: NextResponse, name: string, req: NextRequest) {
  // ResponseCookies keys by name alone. Append both path variants after all cookie writes.
  const secure = requestOrigin(req).startsWith('https:') ? '; Secure' : ''
  for (const path of ['/', '/api/auth'])
    res.headers.append('Set-Cookie', name + '=; Path=' + path + '; Max-Age=0; HttpOnly; SameSite=Lax' + secure)
}
export function setGrant(res: NextResponse, data: Grant | null, req: NextRequest) {
  if (!data) {
    for (const { name } of grantCookies(req)) clearGrant(res, name, req)
    return
  }
  const grants = pendingGrants(req)
  write(res, pending + '_' + data.state, { ...data, startedAt: Date.now() }, grantLifetime, req)
  for (const { name } of grants.slice(grantLimit - 1))
    clearGrant(res, name, req)
}
const confirmationCookie = 'zhicortex_login_confirmation'
interface LoginConfirmation { login: Session; nonce: string; expiresAt: number }
export function stageLogin(res: NextResponse, req: NextRequest, confirmation: LoginConfirmation) {
  write(res, confirmationCookie, confirmation, 300, req, '/api/auth/zhihu/confirm')
}
export function confirmedLogin(req: NextRequest, nonce: string) {
  const value = unseal<LoginConfirmation>(req.cookies.get(confirmationCookie)?.value, confirmationCookie)
  return value && value.expiresAt > Date.now() && matchesState(value.nonce, nonce) ? value : null
}
export const setSession = (
  res: NextResponse,
  data: Session | null,
  req: NextRequest,
  age = 86400,
) => {
  write(res, confirmationCookie, null, 0, req, '/api/auth/zhihu/confirm')
  write(res, cookie, data, data ? age : 0, req)
}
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
