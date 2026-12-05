import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import {
  session,
  getGrant,
  setGrant,
  setSession,
  matchesState,
  redirectUri,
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
const oauthConfigured = () =>
  Boolean(process.env.ZHIHU_OAUTH_APP_ID && process.env.ZHIHU_OAUTH_APP_KEY)

async function callback(req: NextRequest) {
  const grant = getGrant(req)
  const query = req.nextUrl.searchParams
  const res = NextResponse.redirect(new URL('/', redirectUri()))
  setGrant(res, null)
  try {
    const code = query.get('authorization_code') || query.get('code')
    if (!grant || !code || !matchesState(query.get('state') || '', grant.state))
      throw new Error('授权状态无效或已过期，请重新登录')
    const exchange = await fetch('https://openapi.zhihu.com/access_token', {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
      body: new URLSearchParams({
        app_id: grant.appId,
        app_key: grant.appKey,
        grant_type: 'authorization_code',
        redirect_uri: grant.redirectUri,
        code,
      }),
    })
    if (!exchange.ok) throw new Error('知乎授权码兑换失败')
    const { access_token, expires_in } = await exchange.json()
    if (typeof access_token !== 'string' || !access_token)
      throw new Error('知乎未返回访问令牌')
    const profile = await fetch('https://openapi.zhihu.com/user', {
      headers: { Authorization: 'Bearer ' + access_token },
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
    })
    if (!profile.ok) throw new Error('读取知乎身份失败')
    const user = JSON.parse(
      (await profile.text()).replace(/"uid"\s*:\s*(\d+)/g, '"uid":"$1"'),
    )
    if (!/^\d+$/.test(user.uid) || typeof user.fullname !== 'string')
      throw new Error('知乎返回的身份字段不完整')
    setSession(
      res,
      {
        user: {
          uid: String(user.uid),
          name: user.fullname,
          avatar: user.avatar_path,
          headline: user.headline,
          mode: 'oauth',
        },
        token: access_token,
      },
      Math.min(Number(expires_in) || 86400, 604800),
    )
  } catch (e) {
    const location = new URL('/', redirectUri())
    location.searchParams.set('authError', reason(e))
    res.headers.set('location', location.href)
  }
  res.headers.set('Cache-Control', 'no-store')
  return res
}

export async function GET(req: NextRequest, { params }: Context) {
  const route = (await params).action.join('/')
  try {
    if (route === 'auth/zhihu/callback') return await callback(req)
    const s = session(req)
    if (route === 'session')
      return json({ user: s?.user || null, oauthConfigured: oauthConfigured() })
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
      setSession(res, { user })
      setGrant(res, null)
      return res
    }
    if (route === 'auth/logout') {
      const res = json({ user: null })
      setSession(res, null)
      setGrant(res, null)
      return res
    }
    const body = req.headers.get('content-type')?.includes('application/json')
      ? await req.json()
      : {}
    if (route === 'auth/zhihu/start') {
      const appId = field(body.appId, 256) || process.env.ZHIHU_OAUTH_APP_ID
      const appKey = field(body.appKey, 512) || process.env.ZHIHU_OAUTH_APP_KEY
      if (!appId || !appKey)
        return json({ error: '请输入赛事下发的 App ID 和 App Key' }, 400)
      const grant = {
        state: randomBytes(32).toString('hex'),
        appId,
        appKey,
        redirectUri: redirectUri(),
      }
      const url = new URL('https://openapi.zhihu.com/authorize')
      url.search = new URLSearchParams({
        redirect_uri: grant.redirectUri,
        app_id: appId,
        response_type: 'code',
        state: grant.state,
      }).toString()
      const res = json({ url: url.href })
      setGrant(res, grant)
      return res
    }
    const s = session(req)
    if (!s) return json({ error: '请先连接知乎账号' }, 401)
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
      if (!question || !['live', 'challenge', 'collision'].includes(body.mode))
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
