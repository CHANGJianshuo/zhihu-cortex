import { NextRequest, NextResponse } from 'next/server'
import path from 'node:path'
import type { Graph } from '@/lib/types'
import { cacheRoot, readCache, writeCache } from '@/lib/zhihu'
import { ask } from '@/lib/copilot'
import { randomBytes } from 'node:crypto'
import {
  session,
  getGrant,
  setGrant,
  setSession,
  matchesState,
  redirectUri,
  requestOrigin,
  validOrigin,
  json,
} from '@/lib/server/session'
import { build, readGraph, probe, adopt, quota } from '@/lib/engine'

export const runtime = 'nodejs'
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
  const saved = await readCache<Credentials>(configFile)
  if (saved?.appId && saved.appKey) return saved
  return { appId: process.env.ZHIHU_OAUTH_APP_ID?.trim() || '', appKey: process.env.ZHIHU_OAUTH_APP_KEY?.trim() || '' }
}

function providerError(stage: string, status: number, detail: unknown, secrets: string[]) {
  let message = typeof detail === 'string' ? detail : ''
  for (const secret of secrets.filter(Boolean)) message = message.replaceAll(secret, '[已隐藏]')
  message = message.replace(/(?:bearer\s+|(?:app_key|access_token|refresh_token|code|state)["']?\s*[:=]\s*["']?)[^\s&,"']+/gi, '[已隐藏]')
    .replace(/<[^>]*>|[\x00-\x1f]/g, ' ').trim().slice(0, 160)
  return new Error(stage + '（HTTP ' + status + '）' + message)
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
  const grant = getGrant(req)
  const query = req.nextUrl.searchParams
  const home = new URL('/', grant?.redirectUri || requestOrigin(req))
  const res = NextResponse.redirect(home)
  setGrant(res, null, req)
  try {
    const code = query.get('authorization_code') || query.get('code')
    if (!grant || !code || (query.has('state') && !matchesState(query.get('state')!, grant.state)))
      throw new Error('授权状态无效或已过期，请重新登录')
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
    const uid = user?.uid == null
      ? (typeof user?.hash_id === 'string' && user.hash_id.trim())
      : (typeof user.uid === 'string' && /^\d+$/.test(user.uid) && user.uid)
    if (!uid || uid === 'host')
      throw new Error('知乎返回的身份字段不完整')
    setSession(
      res,
      {
        user: {
          uid,
          name: (typeof user.fullname === 'string' && user.fullname.trim()) ||
            (typeof user.name === 'string' && user.name.trim()) || '知乎用户',
          avatar: user.avatar_path,
          headline: user.headline,
          mode: 'oauth',
        },
        token: access_token,
      },
      req,
      Math.min(Number(expires_in) || 86400, 604800),
    )
  } catch (e) {
    const location = new URL(home)
    location.searchParams.set('authError', reason(e))
    res.headers.set('location', location.href)
  }
  res.headers.set('Cache-Control', 'no-store')
  return res
}

async function landingPreview(req: NextRequest) {
  const host = process.env.ZHIHU_ACCESS_SECRET ? await readGraph('host').catch(() => null) : null
  if (!host?.sources.length) return json({ graph: null })
  // This endpoint is public. Only send the fields used to draw the demo.
  const graph: Graph = {
    sources: host.sources.map(({ id, url, title, author, origin, side, region, cluster, votes, created, edited, saved }) => ({
      id, url, title, author, origin, side, region, cluster, votes, created, edited, saved, text: '', headline: '',
    })),
    insights: host.insights.map(({ id, kind, title, sources }) => ({
      id, kind, title, sources, quotes: ['', ''], bias: '', explanation: '',
    })),
    builtAt: host.builtAt, warnings: [], prompts: [], provenance: [],
  }
  const response = Response.json({ graph }, { headers: { Vary: 'Accept-Encoding', 'Cache-Control': 'public, max-age=60' } })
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
    if (route === 'preview') return await landingPreview(req)
    if (route === 'auth/zhihu/callback') return await callback(req)
    const s = session(req)
    if (route === 'session') {
      const { appId, appKey } = await credentials()
      return json({ user: s?.user || null, oauthConfigured: Boolean(appId && appKey), savedAppId: appId || undefined, callbackUrl: redirectUri(req) })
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
    const body = req.headers.get('content-type')?.includes('application/json')
      ? await req.json()
      : {}
    if (route === 'auth/zhihu/start') {
      const submitted = { appId: field(body.appId, 256), appKey: field(body.appKey, 512) }
      const editing = Boolean(submitted.appId || submitted.appKey)
      if ((body.appId != null && (typeof body.appId !== 'string' || body.appId.length > 256)) ||
          (body.appKey != null && (typeof body.appKey !== 'string' || body.appKey.length > 512)))
        return json({ error: '应用凭证格式无效' }, 400)
      const { appId, appKey } = editing ? submitted : await credentials()
      if (!appId || !appKey) return json({ error: '请同时填写 App ID 和 App Key' }, 400)
      const grant = {
        state: randomBytes(32).toString('hex'),
        appId,
        appKey,
        redirectUri: redirectUri(req),
      }
      const url = new URL('https://openapi.zhihu.com/authorize')
      url.search = new URLSearchParams({
        redirect_uri: grant.redirectUri,
        app_id: appId,
        response_type: 'code',
        state: grant.state,
      }).toString()
      const res = json({ url: url.href })
      setGrant(res, grant, req)
      if (editing) await writeCache(configFile, { appId, appKey, updatedAt: new Date().toISOString() })
      return res
    }
    const s = session(req)
    if (!s) return json({ error: '请先连接知乎账号' }, 401)
    if (route === 'ask') {
      const question = field(body.question, 600)
      if (!question) return json({ error: '请输入 1–600 字的问题' }, 400)
      const history = (Array.isArray(body.history) ? body.history.slice(-6) : [])
        .flatMap((turn: { question?: unknown; answer?: unknown } | null) => {
          const q = field(turn?.question, 600), a = field(turn?.answer, 4000)
          return q && a ? [{ question: q, answer: a }] : []
        })
      const anchorIds: string[] = Array.isArray(body.anchorIds)
        ? body.anchorIds.slice(0, 8).map((id: unknown) => field(id, 256)).filter(Boolean) : []
      return json(await ask(s.user.uid, s.token, question, field(body.focusId, 256), history, anchorIds, field(body.topic, 256), req.signal))
    }
    if (route === 'build') {
      return eventStream(async (send) => {
        send({ message: '正在连接知乎收藏夹' })
        const graph = await build(s.user.uid, s.token, (message, progress) =>
          send({ message, progress }),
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
