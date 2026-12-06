import { NextRequest, NextResponse } from 'next/server'
import path from 'node:path'
import type { Graph } from '@/lib/types'
import { cacheRoot, readCache, writeCache } from '@/lib/zhihu'
import { ask, graphFromSources } from '@/lib/copilot'
import { randomBytes } from 'node:crypto'
import {
  session,
  getGrant,
  confirmedLogin,
  stageLogin,
  matchesState,
  setGrant,
  setSession,
  redirectUri,
  loginHandoffUrl,
  validLoginHandoff,
  requestOrigin,
  validOrigin,
  json,
} from '@/lib/server/session'
import { build, importBookmarks, readGraph, probe, adopt, quota } from '@/lib/engine'

export const runtime = 'nodejs'
export const maxDuration = 300
export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ action: string[] }> }
const field = (v: unknown, max: number) =>
  typeof v === 'string' && v.length <= max ? v.trim() : ''
function reason(e: unknown) {
  return e instanceof Error
    ? e.message.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 400)
    : '知乎请求未完成'
}
type Credentials = { appId: string; appKey: string }
const configFile = path.join(cacheRoot, 'oauth-config.json')
async function credentials(): Promise<Credentials> {
  const appId = process.env.ZHIHU_OAUTH_APP_ID?.trim() || ''
  const appKey = process.env.ZHIHU_OAUTH_APP_KEY?.trim() || ''
  if (appId && appKey) return { appId, appKey }
  return await readCache<Credentials>(configFile) ?? { appId, appKey }
}
const lockedCredentials = () => Boolean(process.env.ZHIHU_OAUTH_APP_ID?.trim() && process.env.ZHIHU_OAUTH_APP_KEY?.trim())

function loginRedirect(url: URL) {
  const res = NextResponse.redirect(url, 303)
  res.headers.set('Cache-Control', 'private, no-store')
  return res
}

function providerError(stage: string, status: number, detail: unknown, secrets: string[]) {
  let message = typeof detail === 'string' ? detail : ''
  for (const secret of secrets.filter(Boolean)) message = message.replaceAll(secret, '[已隐藏]')
  message = message.replace(/(?:bearer\s+|(?:app_key|access_token|refresh_token|code|state)["']?\s*[:=]\s*["']?)[^\s&,"']+/gi, '[已隐藏]')
    .replace(/<[^>]*>|[\x00-\x1f]/g, ' ').trim().slice(0, 160)
  return new Error(stage + '（HTTP ' + status + '）' + message)
}

function beginAuthorization(
  req: NextRequest, creds: Credentials, callback: string, navigate: boolean,
) {
  const grant = { ...creds, redirectUri: callback, state: randomBytes(32).toString('hex') }
  const url = new URL('https://openapi.zhihu.com/authorize')
  url.search = new URLSearchParams({
    redirect_uri: callback, app_id: creds.appId, response_type: 'code', state: grant.state,
  }).toString()
  const res = navigate ? loginRedirect(url) : json({ url: url.href })
  setGrant(res, grant, req)
  return res
}

async function oauthPayload(response: Response, stage: string, secrets: string[]) {
  const raw = await response.text()
  let parsed
  try {
    parsed = JSON.parse(raw.replace(/("uid"\s*:\s*)(\d+)(?=[,}\s])/g, '$1"$2"'))
  } catch {
    throw providerError(stage, response.status, response.ok ? '知乎返回无效响应' : raw, secrets)
  }
  const data = parsed?.data ?? parsed
  const code = parsed?.code !== undefined ? Number(parsed.code) : 0
  if (!response.ok || parsed?.error || data?.error || (code !== 0 && code !== 20000)) {
    const detail = data?.error_description ?? data?.error?.message ?? data?.message ??
      parsed?.error_description ?? parsed?.message ?? data?.error
    throw providerError(stage, response.status, detail, secrets)
  }
  return data
}

async function callback(req: NextRequest) {
  const query = req.nextUrl.searchParams
  const home = new URL('/', requestOrigin(req))
  const res = NextResponse.redirect(home)
  try {
    const state = query.get('state')
    if (query.get('error') === 'access_denied')
      throw new Error('已取消知乎授权，当前账号没有变更。')
    if (query.has('error'))
      throw new Error('知乎未完成授权，请从账号菜单重新登录。')
    const code = query.get('authorization_code') || query.get('code')
    if (!code)
      throw new Error('知乎回调没有带回授权码，请从本应用发起登录并完成知乎授权。')
    const entry = getGrant(req, state)
    let grant = entry?.grant
    if (!grant) {
      const fallback = await credentials()
      if (!fallback.appId || !fallback.appKey) throw new Error('未找到这次登录，请从当前页面重新发起知乎授权。')
      grant = { ...fallback, redirectUri: redirectUri(req), state: '' }
    }
    const exchange = await fetch('https://openapi.zhihu.com/access_token', {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        app_id: grant.appId,
        app_key: grant.appKey,
        grant_type: 'authorization_code',
        redirect_uri: grant.redirectUri,
        code,
      }),
    })
    const secrets = [grant.appKey, code, grant.state]
    const { access_token, expires_in } = await oauthPayload(exchange, '知乎授权码兑换失败', secrets) ?? {}
    if (typeof access_token !== 'string' || !access_token)
      throw new Error('知乎未返回访问令牌')
    const profile = await fetch('https://openapi.zhihu.com/user', {
      headers: { Authorization: 'Bearer ' + access_token },
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
    })
    const user = await oauthPayload(profile, '读取知乎身份失败', [...secrets, access_token])
    const uid = typeof user?.uid === 'string' || typeof user?.uid === 'number'
      ? String(user.uid).trim() : (typeof user?.hash_id === 'string' ? user.hash_id.trim() : '')
    if (!uid || uid === 'host')
      throw new Error('知乎返回的身份字段不完整')
    const login = {
      user: {
        uid,
        name: (typeof user.fullname === 'string' && user.fullname.trim()) ||
          (typeof user.name === 'string' && user.name.trim()) || '知乎用户',
        avatar: user.avatar_path,
        headline: user.headline,
        mode: 'oauth' as const,
      },
      token: access_token,
    }
    const age = Math.min(Number(expires_in) || 86400, 604800)
    if (!entry || !state?.trim() || !matchesState(state.trim(), entry.grant.state)) {
      const nonce = randomBytes(32).toString('hex')
      const name = login.user.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      const confirm = new NextResponse(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>确认知乎账号</title><main><h1>确认知乎账号</h1><p>使用「' + name + '」登录 MindScope？</p>' +
        '<form method="post" action="/api/auth/zhihu/confirm"><input type="hidden" name="nonce" value="' + nonce + '">' +
        '<button type="submit">确认登录</button> <a href="/">取消</a></form></main></html>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
          'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
          'Referrer-Policy': 'no-referrer' } },
      )
      stageLogin(confirm, req, { login, nonce, expiresAt: Date.now() + age * 1000 })
      return confirm
    }
    setSession(res, login, req, age)
    setGrant(res, null, req)
  } catch (e) {
    const location = new URL(home)
    location.searchParams.set('authError', reason(e))
    res.headers.set('location', location.href)
  }
  res.headers.set('Cache-Control', 'no-store')
  return res
}

async function landingPreview(req: NextRequest) {
  const host = await readGraph('host').catch(() => null)
  if (!host?.sources.length) return json({ graph: null })
  // This endpoint is public. Only send the fields used to draw the demo.
  const graph: Graph = {
    sources: host.sources.map(({ id, url, title, author, origin, side, region, cluster, votes, created, edited, saved }) => ({
      id, url, title, author, origin, side, region, cluster, votes, created, edited, saved, text: '', headline: '',
    })),
    insights: host.insights.map(({ id, kind, title, sources }) => ({
      id, kind, title, sources, quotes: ['', ''], bias: '', explanation: '',
    })),
    builtAt: host.builtAt, regionLabels: host.regionLabels, warnings: [], prompts: [], provenance: [],
  }
  const response = Response.json({ graph }, { headers: { Vary: 'Accept-Encoding', 'Cache-Control': 'public, max-age=60' } })
  return compressJson(req, response)
}

function compressJson(req: NextRequest, response: Response) {
  const gzip = req.headers.get('accept-encoding')?.split(',').some(entry => {
    const [encoding, quality] = entry.trim().toLowerCase().split(/\s*;\s*q=/)
    return encoding === 'gzip' && (quality === undefined || Number(quality) > 0)
  })
  if (!gzip || !response.body) return response
  response.headers.set('Content-Encoding', 'gzip')
  return new Response(response.body.pipeThrough(new CompressionStream('gzip')), { headers: response.headers })
}

export async function GET(req: NextRequest, { params }: Context) {
  const route = (await params).action.join('/')
  try {
    if (route === 'auth/zhihu/login') {
      const creds = await credentials()
      const callback = redirectUri(req)
      const origin = requestOrigin(req)
      if (!creds.appId || !creds.appKey) {
        const home = new URL('/', origin)
        home.searchParams.set('authError', '服务端尚未配置知乎 OAuth 凭证')
        return loginRedirect(home)
      }
      if (origin !== new URL(callback).origin) return loginRedirect(loginHandoffUrl(creds.appId, callback))
      return beginAuthorization(req, creds, callback, true)
    }
    if (route === 'auth/zhihu/continue') {
      const origin = requestOrigin(req)
      const callback = redirectUri(req)
      const creds = await credentials()
      const ticket = req.nextUrl.searchParams.get('ticket')
      if (origin === new URL(callback).origin && creds.appId && creds.appKey &&
          validLoginHandoff(ticket, creds.appId, callback))
        return beginAuthorization(req, creds, callback, true)
      const home = new URL('/', origin)
      home.searchParams.set('authError', '登录链接已失效，请从此页面重新发起知乎授权。')
      return loginRedirect(home)
    }
    if (route === 'preview') return await landingPreview(req)
    if (route === 'auth/zhihu/callback') return await callback(req)
    const s = session(req)
    if (route === 'session') {
      const { appId, appKey } = await credentials()
      return json({ user: s?.user || null, oauthConfigured: Boolean(appId && appKey), oauthLocked: lockedCredentials(), savedAppId: appId || undefined, callbackUrl: redirectUri(req) })
    }
    if (!s) return json({ error: '请先连接知乎账号' }, 401)
    if (route === 'graph') return json({ graph: await readGraph(s.user.uid) })
    if (route === 'quota') return json({ items: await quota(s.token) })
    return json({ error: '接口不存在' }, 404)
  } catch (e) {
    return json({ error: reason(e) }, 502)
  }
}

type Send = (chunk: unknown) => void
function eventStream(run: (send: Send) => Promise<void>) {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      const send: Send = (data) => {
        try {
          controller.enqueue(
            encoder.encode('data: ' + JSON.stringify(data) + '\n\n'),
          )
        } catch {
          /* Browser disconnected. */
        }
      }
      void run(send)
        .catch((e) => send({ error: reason(e) }))
        .finally(() => {
          try {
            controller.close()
          } catch {
            /* Browser disconnected. */
          }
        })
    },
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}

export async function POST(req: NextRequest, { params }: Context) {
  const route = (await params).action.join('/')
  if (!validOrigin(req)) return json({ error: '请求来源无效' }, 403)
  try {
    if (route === 'auth/zhihu/confirm') {
      const confirmation = confirmedLogin(req, field((await req.formData()).get('nonce'), 64))
      const home = new URL('/', requestOrigin(req))
      if (!confirmation) home.searchParams.set('authError', '确认已过期，请重新登录。')
      const res = loginRedirect(home)
      if (confirmation) {
        setSession(res, confirmation.login, req, Math.ceil((confirmation.expiresAt - Date.now()) / 1000))
        setGrant(res, null, req)
      }
      return res
    }
    if (route === 'auth/host') {
      if (!process.env.ZHIHU_ACCESS_SECRET)
        return json({ error: '服务端未配置知乎访问密钥' }, 503)
      const user = { uid: 'host', name: '绑定知乎账号', mode: 'host' as const }
      const res = json({ user })
      setSession(res, { user }, req)
      setGrant(res, null, req)
      return res
    }
    if (route === 'auth/logout') {
      const res = json({ user: null })
      setSession(res, null, req)
      setGrant(res, null, req)
      return res
    }
    if (route === 'import') {
      const s = session(req)
      if (!s) return json({ error: '请先连接知乎账号' }, 401)
      if (s.user.mode !== 'oauth') return json({ error: '请使用个人知乎账号导入收藏' }, 403)
      const limit = 15 * 1024 * 1024
      const stream = req.headers.get('content-encoding') === 'gzip'
        ? req.body?.pipeThrough(new DecompressionStream('gzip')) : req.body
      const reader = stream?.getReader()
      if (!reader) return json({ error: '请选择收藏文件' }, 400)
      const chunks: Uint8Array[] = []
      let bytes = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > limit * 2 + 4096) {
          await reader.cancel()
          return json({ error: '收藏文件不能超过 15 MB' }, 413)
        }
        chunks.push(value)
      }
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
      catch { return json({ error: '收藏文件格式无效' }, 400) }
      if (body?.graphOwner !== undefined && body.graphOwner !== s.user.uid)
        return json({ error: '账号已切换，请刷新后再导入' }, 409)
      if (typeof body?.content !== 'string' || !body.content.trim()) return json({ error: '请选择收藏文件' }, 400)
      if (Buffer.byteLength(body.content) > limit) return json({ error: '收藏文件不能超过 15 MB' }, 413)
      try {
        const response = json(await importBookmarks(s.user.uid, s.token, body.content))
        response.headers.append('Vary', 'Accept-Encoding')
        return compressJson(req, response)
      }
      catch (error) {
        if (error instanceof Error && error.message === '文件中未找到可导入的知乎收藏。') return json({ error: error.message }, 400)
        throw error
      }
    }
    const body = req.headers.get('content-type')?.includes('application/json')
      ? await req.json()
      : {}
    if (route === 'auth/zhihu/start') {
      const submitted = { appId: field(body.appId, 256), appKey: field(body.appKey, 512) }
      const editing = Boolean(submitted.appId || submitted.appKey)
      if (editing && lockedCredentials()) return json({ error: '服务端已锁定官方应用凭证，无需手动修改' }, 403)
      if ((body.appId != null && (typeof body.appId !== 'string' || body.appId.length > 256)) ||
          (body.appKey != null && (typeof body.appKey !== 'string' || body.appKey.length > 512)))
        return json({ error: '应用凭证格式无效' }, 400)
      const { appId, appKey } = editing ? submitted : await credentials()
      if (!appId || !appKey) return json({ error: '请同时填写 App ID 和 App Key' }, 400)
      const callback = redirectUri(req)
      if (editing) await writeCache(configFile, { appId, appKey, updatedAt: new Date().toISOString() })
      if (requestOrigin(req) !== new URL(callback).origin)
        return json({ url: loginHandoffUrl(appId, callback).href })
      return beginAuthorization(req, { appId, appKey }, callback, false)
    }
    const s = session(req)
    if (!s) return json({ error: '请先连接知乎账号' }, 401)
    if (route === 'ask') {
      if (body.graphOwner !== undefined && body.graphOwner !== s.user.uid)
        return json({ error: '当前账号已切换，请刷新后再提问。' }, 409)
      const question = field(body.question, 600)
      if (!question) return json({ error: '请输入 1–600 字的问题' }, 400)
      const history = (Array.isArray(body.history) ? body.history.slice(-6) : [])
        .flatMap((turn: { question?: unknown; answer?: unknown } | null) => {
          const q = field(turn?.question, 600), a = field(turn?.answer, 4000)
          return q && a ? [{ question: q, answer: a }] : []
        })
      const anchorIds: string[] = Array.isArray(body.anchorIds)
        ? body.anchorIds.slice(0, 8).map((id: unknown) => field(id, 256)).filter(Boolean) : []
      const storedGraph = await readGraph(s.user.uid)
      const context = !storedGraph && s.user.mode === 'oauth' && s.user.uid !== 'host'
        ? { storedGraph, fallbackGraph: graphFromSources(body.fallbackSources) } : { storedGraph }
      return json(await ask(s.user.uid, s.token, question, field(body.focusId, 256), history, anchorIds, field(body.topic, 256), req.signal, context))
    }
    if (route === 'build') {
      return eventStream(async (send) => {
        const graph = await build(s.user.uid, s.token, (message, progress, meta) =>
          send({ message, progress, ...meta }), req.signal,
        )
        send({ graph })
      })
    }
    if (route === 'probe') {
      const question = field(body.question, 600)
      if (!question || !['live', 'challenge'].includes(body.mode))
        return json({ error: '请输入 1–600 字的议题并选择有效模式' }, 400)
      const ids = Array.isArray(body.sourceIds)
        ? body.sourceIds
            .filter((x: unknown) => typeof x === 'string')
            .slice(0, 2)
        : []
      if (req.headers.get('accept')?.includes('text/event-stream')) {
        return eventStream(async (send) => {
          send({ message: '正在检索与你的处境相关的证据' })
          const result = await probe(
            s.user.uid,
            s.token,
            question,
            body.mode,
            ids,
            (message) => send({ message }),
          )
          send(result)
        })
      }
      return json(await probe(s.user.uid, s.token, question, body.mode, ids))
    }
    if (route === 'adopt') {
      if (
        !field(body.id, 180) ||
        !Number.isInteger(body.choice) ||
        body.choice < 0 ||
        body.choice > 3
      )
        return json({ error: '处境选择无效' }, 400)
      return json({ graph: await adopt(s.user.uid, body.id, body.choice) })
    }
    return json({ error: '接口不存在' }, 404)
  } catch (e) {
    return json({ error: reason(e) }, 502)
  }
}
