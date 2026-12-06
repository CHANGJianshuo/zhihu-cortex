/* Run against the local production server. --live makes two real evidence requests. */
import assert from 'node:assert/strict'

const base = process.env.CORTEX_TEST_ORIGIN || 'http://127.0.0.1:3000'
const jar = new Map()
async function request(path, body, expected = 200) {
  const res = await fetch(new URL('/api/' + path, base), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  for (const cookie of res.headers.getSetCookie()) {
    const item = cookie.split(';')[0]
    jar.set(item.slice(0, item.indexOf('=')), item.slice(item.indexOf('=') + 1))
  }
  const data = await res.json()
  assert.equal(res.status, expected, String(data.error || path))
  console.log(res.status, path)
  return data
}
const zhihu = (url) => {
  const parsed = new URL(url)
  return (
    parsed.protocol === 'https:' && /(^|\.)zhihu\.com$/.test(parsed.hostname)
  )
}
function audit(graph, insight) {
  const byId = new Map(graph.sources.map((s) => [s.id, s]))
  assert.equal(byId.size, graph.sources.length)
  for (const s of graph.sources) assert.ok(zhihu(s.url))
  for (const i of insight ? [insight] : graph.insights) {
    assert.notEqual(...i.sources)
    i.sources.forEach((id, k) => {
      const source = byId.get(id)
      assert.ok(
        source &&
          i.quotes[k] &&
          (source.text + source.title).includes(i.quotes[k]),
        '证据引文须逐字对应原帖',
      )
    })
    if (i.kind === 'bridge')
      assert.notEqual(byId.get(i.sources[0]).side, byId.get(i.sources[1]).side)
    if ((i.kind === 'conflict' || i.kind === 'live') && i.variables) {
      assert.equal(i.variables?.length, 2)
      assert.equal(i.verdicts?.length, 4)
      for (const v of i.verdicts)
        assert.ok(i.sources.includes(v.winner) && v.reason && v.action)
    }
  }
}
const initial = await request('session')
assert.equal(initial.user, null)
await request('graph', undefined, 401)
if (initial.oauthConfigured) {
  const { url } = await request('auth/zhihu/start', {})
  assert.equal(new URL(url).origin, 'https://openapi.zhihu.com')
  assert.ok(new URL(url).searchParams.get('state'))
  assert.ok(!new URL(url).searchParams.has('app_key'))
}
await request('auth/host', {})
assert.equal((await request('session')).user.mode, 'host')
const { graph } = await request('graph')
assert.ok(
  graph?.sources.length && graph.insights.length,
  '请先在界面构建真实外脑',
)
audit(graph)
console.log(
  '图谱',
  graph.sources.length,
  '条来源',
  graph.insights.length,
  '条洞察',
)
const quota = await request('quota')
assert.ok(quota.items.length)
if (process.argv.includes('--live')) {
  const conflict = graph.insights.find((i) => i.kind === 'conflict')
  assert.ok(conflict)
  const temporal = graph.insights.find(
    (i) =>
      i.kind === 'detox' &&
      graph.sources.some(
        (s) =>
          s.id === i.sources[1] && s.created > Date.now() / 1000 - 90 * 86400,
      ),
  )
  for (const mode of ['live', 'challenge']) {
    const start = Date.now()
    const context = mode === 'challenge' && temporal ? temporal : conflict
    const topic = graph.sources.find(
      (s) => s.id === context.sources[mode === 'challenge' ? 1 : 0],
    ).title
    const result = await request('probe', {
      question: topic,
      mode,
      ...(mode === 'challenge' ? { sourceIds: context.sources } : {}),
    })
    audit(result.graph, result.insight)
    console.log(mode, Math.round((Date.now() - start) / 100) / 10, 's')
  }
  await request('quota')
}
await request('auth/logout', {})
assert.equal((await request('session')).user, null)
