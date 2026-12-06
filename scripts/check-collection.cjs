// Offline integration checks. All cache writes and provider responses are isolated fixtures.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const root = path.resolve(__dirname, '..')
process.env.TSX_TSCONFIG_PATH = path.join(root, 'tsconfig.json')
require('tsx/cjs')
const { NextRequest } = require('next/server')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))

async function check(tmp) {
  process.chdir(tmp)
  const { GET, POST } = require('../app/api/[...action]/route.ts')
  const { cacheRoot, scope, writeCache, Zhihu } = require('../lib/zhihu.ts')
  assert.equal(cacheRoot, path.join(tmp, '.runtime_cache'))
  const origin = 'http://localhost:3002' // Construct Requests only. No port is opened.
  process.env.SESSION_SIGNING_SECRET = 'offline-session-signing-fixture'
  process.env.ZHIHU_OAUTH_REDIRECT_URI = 'http://localhost:3000/api/auth/zhihu/callback'
  process.env.ZHIHU_OAUTH_APP_ID = 'env-id'
  process.env.ZHIHU_OAUTH_APP_KEY = 'env-key'
  let cookie = ''
  function request(route, body, headers, query = '') {
    const method = body === undefined ? 'GET' : 'POST'
    const req = new NextRequest(origin + '/api/' + route + query, {
      method, headers: { origin, cookie, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return (method === 'GET' ? GET : POST)(req, { params: Promise.resolve({ action: route.split('/') }) })
  }
  const { parseOAuthPaste } = require('../lib/oauth-paste.ts')
  const creds = { appId: '200', appKey: 'c114abc8ebd73848' }
  for (const paste of ['APP_ID: 200\nAPP_KEY: c114abc8ebd73848', 'APP_KEY=c114abc8ebd73848\nAPP_ID：200', '200\nc114abc8ebd73848'])
    assert.deepEqual(parseOAuthPaste(paste), creds)
  assert.deepEqual(parseOAuthPaste('APP_KEY: example'), { appKey: 'example' })
  assert.equal((await (await request('session')).json()).savedAppId, 'env-id')
  assert.equal((await request('auth/zhihu/start', creds, { origin: 'https://foreign.invalid' })).status, 403)
  const start = await request('auth/zhihu/start', creds)
  const url = new URL((await start.json()).url)
  assert.equal(url.searchParams.get('redirect_uri'), origin + '/api/auth/zhihu/callback')
  assert.equal(url.searchParams.has('app_key'), false)
  const file = path.join(cacheRoot, 'oauth-config.json')
  const savedConfig = JSON.parse(await fs.readFile(file))
  assert.equal(savedConfig.appKey, creds.appKey)
  assert.ok(Date.parse(savedConfig.updatedAt))
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600)
  const meta = await (await request('session')).json()
  assert.equal(meta.savedAppId, creds.appId)
  assert.ok(!JSON.stringify(meta).includes(creds.appKey))
  const proxy = await request('auth/zhihu/start', {}, {
    origin: 'https://atlas.example', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'atlas.example',
  })
  assert.equal(new URL((await proxy.json()).url).searchParams.get('redirect_uri'), 'https://atlas.example/api/auth/zhihu/callback')
  assert.ok(proxy.headers.get('set-cookie').includes('Secure'))
  const grant = start.headers.get('set-cookie').split(';')[0]
  const callback = q => request('auth/zhihu/callback', undefined, {}, '?' + q)
  global.fetch = () => { throw Error('Unexpected upstream call') }
  assert.match((await callback('code=unused')).headers.get('location'), /authError/)
  cookie = grant
  assert.match((await callback('code=unused&state=wrong')).headers.get('location'), /authError/)
  global.fetch = async () => Response.json({ error: 'invalid_grant', error_description: 'redirect_uri mismatch ' + creds.appKey }, {status: 400})
  const error = new URL((await callback('code=fixture-code')).headers.get('location')).searchParams.get('authError')
  assert.match(error, /redirect_uri mismatch/)
  assert.ok(!error.includes(creds.appKey))
  const uid = '9223372036854775807'
  const hashId = '0e4f7a0b594b21e2'
  for (const [status, profile, expectedId, expectedName] of [
    [undefined, '{"uid":'+uid+',"fullname":"验收用户"}', uid, '验收用户'],
    [0, '{"uid":'+uid+',"fullname":"  验收用户  ","name":"备用名"}', uid, '验收用户'],
    ['20000', JSON.stringify({hash_id:hashId, fullname:'  ', name:'  昵称  '}), hashId, '昵称'],
    [20000, '{"uid":'+uid+'}', uid, '知乎用户'],
  ]) {
    cookie = grant
    global.fetch = async (uri, init) => {
      let payload
      if (uri.endsWith('/access_token')) {
        assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded')
        assert.equal(init.body.get('app_key'), creds.appKey)
        assert.equal(init.body.get('redirect_uri'), origin + '/api/auth/zhihu/callback')
        payload = '{"access_token":"test-token","expires_in":900}'
      } else {
        assert.equal(uri,'https://openapi.zhihu.com/user')
        assert.equal(init.headers.Authorization,'Bearer test-token')
        payload = profile
      }
      return new Response(status === undefined ? payload : '{"code":'+JSON.stringify(status)+',"data":'+payload+'}')
    }
    const res = await callback(status === 0 ? 'code=fixture-code' : status === undefined ? 'authorization_code=fixture-code&state='+url.searchParams.get('state') : 'authorization_code=fixture-code')
    assert.equal(res.headers.get('location'),origin+'/')
    cookie = res.headers.getSetCookie().find(h=>h.startsWith('zhicortex_session=')).split(';')[0]
    const session = (await (await request('session')).json()).user
    assert.equal(session.uid,expectedId)
    assert.equal(session.name,expectedName)
  }
  const loggedIn = cookie
  cookie = grant
  for (const [token, profile] of [
    [{code:404, data:{access_token:'invalid'}}, {uid}],
    [{code:20000, data:{access_token:'valid'}}, {code:404, data:{uid}}],
    [{code:20000, data:{access_token:'valid'}}, {code:20000, data:{hash_id:'   ', name:'缺少身份'}}],
  ]) {
    global.fetch = async uri => Response.json(uri.endsWith('/access_token') ? token : profile)
    const rejected = await callback('authorization_code=fixture-code')
    assert.match(rejected.headers.get('location'), /authError/)
    assert.ok(!rejected.headers.getSetCookie().some(h => h.startsWith('zhicortex_session=')))
  }
  cookie = loggedIn
  console.log('PASS OAuth paste, origin, credentials, cookies, state, token errors and exact UID')

  const { atlasFixture, checkAtlasUI } = require('./check-atlas-ui.cjs')
  const { graph, sources, insight, batch } = atlasFixture()
  // The anonymous projection reads the demonstration account only.
  cookie = ''
  process.env.ZHIHU_ACCESS_SECRET = 'offline-demo-only'
  assert.deepEqual(await (await request('preview')).json(), { graph:null })
  await writeCache(path.join(scope('host'), 'graph.json'), graph)
  const response = await request('preview', undefined, {'accept-encoding':'gzip'})
  assert.equal(response.headers.get('content-encoding'), 'gzip')
  const {graph: preview} = JSON.parse(require('node:zlib').gunzipSync(Buffer.from(await response.arrayBuffer())))
  assert.deepEqual(preview.sources.map(s => s.id), sources.map(s => s.id))
  assert.ok(preview.sources.every(s => s.text === '' && !s.headline))
  assert.deepEqual(preview.insights.map(i => [i.id, i.kind, i.title, i.sources]), graph.insights.map(i => [i.id, i.kind, i.title, i.sources]))
  assert.ok(!JSON.stringify(preview).includes(insight.quotes[0]))
  assert.deepEqual(await (await request('preview', undefined, {'accept-encoding':'gzip;q=0'})).json(), {graph:preview})
  assert.equal((await request('graph')).status, 401)
  cookie = loggedIn
  const graphFile = path.join(scope(uid),'graph.json')
  await writeCache(graphFile,graph)
  const original=await fs.readFile(graphFile,'utf8')
  const { relatedPosts }=require('../lib/recommendations.ts')
  for(const context of [insight,sources[0]]) {
    const rows=relatedPosts(context,[...sources,{...sources[3],id:'duplicate',url:sources[3].url+'?a=1'}],false)
    assert.equal(rows.length,6)
    assert.equal(new Set(rows.map(r=>r.source.title)).size,6)
    assert.ok(rows.every(r=>!(context.sources??[context.id]).includes(r.source.id)))
    assert.equal(new Set(rows.map(r=>r.source.origin)).size,2)
  }
  const { InsightPanel,SourcePanel }=require('../components/Panel.tsx')
  const props={graph,sources,choice:0}
  const practical=render(InsightPanel,{...props,insight})
  assert.match(practical,/不同前提下的侧重参考/)
  assert.match(practical,/更多相关回答（6）/)
  const legal={...insight,title:'立法对象的界定',rule:'适用对象不同'}
  assert.doesNotMatch(render(InsightPanel,{...props,insight:legal}),/不同前提下的侧重参考/)
  assert.match(render(InsightPanel,{...props,insight:{...legal,variables:undefined}}),/核心分歧焦点与各方前提/)
  assert.match(render(SourcePanel,{...props,source:sources[0]}),/更多相关回答（6）/)
  const { TimelineBar,YearPanel }=require('../components/TimelineBar.tsx')
  const { timelineBasis,timelineYears }=require('../lib/insight-lens.ts')
  const { makeLayout }=require('../components/cortex-layout.ts')
  assert.equal(timelineBasis(sources),'saved')
  const savedSeries=timelineYears(sources,'saved')
  const timeline=render(TimelineBar,{series:savedSeries,year:2020})
  assert.equal(timeline.split('role="slider"').length-1,1)
  assert.match(timeline,/2020 年 · 2 篇/)
  const period=render(YearPanel,{series:savedSeries,year:2020,domain:s=>s.region})
  assert.match(period,/劳动与组织|职场与求职/)
  assert.doesNotMatch(period,/项目复盘与预算规划 1</)

  assert.equal(timelineBasis(batch),'content')
  assert.equal(timelineBasis([...batch,{...sources[9],saved:Date.UTC(2022,0,1)/1000}]),'content')
  const batchLayout = makeLayout({...graph,sources:batch,insights:[]})
  const reversedLayout = makeLayout({...graph,sources:[...batch].reverse(),insights:[]})
  for (const s of batch) {
    const site=batchLayout.byId.get(s.id), reordered=reversedLayout.byId.get(s.id)
    assert.deepEqual(site.p,reordered.p,'source positions survive a cache reordering')
    assert.equal(site.cluster.id,reordered.cluster.id)
    assert.ok(batchLayout.fibers.some(e=>e.kind==='dendrite' && e.to===site && (e.from===site.cluster || e.from.cluster===site.cluster)))
  }
  assert.equal(batchLayout.sites.filter(s=>s.kind==='node' && !s.relay).length,batch.length)
  assert.ok(batchLayout.fibers.every(e=>batchLayout.byId.get(e.from.id)===e.from && batchLayout.byId.get(e.to.id)===e.to && e.controls[0]===e.from.p && e.controls[3]===e.to.p))
  assert.deepEqual(batch.map(s => batchLayout.byId.get(s.id).year), [2015,2021,2025,2013,2021,undefined])
  const leap = {...batch[0], created:Date.UTC(2020, 6, 2)/1000}
  const late = {...batch[1], created:Date.UTC(2020, 11, 31, 23, 59)/1000}
  const paired = {...insight, sources:[leap.id, late.id]}
  const datedLayout = makeLayout({...graph, sources:[leap, late], insights:[paired]}, 'content')
  const firstSite = datedLayout.byId.get(leap.id), lastSite = datedLayout.byId.get(late.id)
  assert.equal(firstSite.at, 2020.5)
  assert.equal(lastSite.at, 2020.998)
  assert.equal(firstSite.cluster.at, Math.min(...[firstSite, lastSite].filter(s => s.cluster === firstSite.cluster).map(s => s.at)))
  assert.equal(datedLayout.byId.get(paired.id).at, lastSite.at)
  assert.equal(batchLayout.byId.get(batch[5].id).at, undefined)
  for (const personalOnly of [false,true]) {
    const scoped = personalOnly ? batch.filter(s => s.origin === 'personal') : batch
    const series = timelineYears(scoped,'content')
    const bar = render(TimelineBar,{series,year:2021})
    assert.equal(series.minYear,personalOnly ? 2015 : 2013)
    assert.equal(series.maxYear,2025)
    assert.match(bar,/class="scrubber-thumb"/)
    assert.match(bar, personalOnly ? /2021 年 · 2 篇/ : /2021 年 · 4 篇/)
    const detail = render(YearPanel,{series,year:2021,domain:s=>s.region})
    assert.match(detail,/2021 年的回答/)
    assert.equal(detail.split('class="region-source"').length-1, personalOnly ? 1 : 2)
    const all = render(TimelineBar,{series,year:null})
    assert.match(all, /2025 · 全部/)
    assert.match(all, personalOnly ? /<small>3 篇/ : /<small>5 篇/)
  }
  const oneYear = timelineYears([batch[0]],'content')
  assert.match(render(TimelineBar,{series:oneYear,year:null}),/left:100%/)
  assert.equal(timelineYears([batch[5]],'content'),null)

  const {atlasOverview,OverviewPanel} = require('../components/Panel.tsx')
  const atlas = atlasOverview(sources,makeLayout(graph).byId)
  const {parse} = require('next/dist/compiled/node-html-parser')
  const top = parse(render(OverviewPanel,{atlas})).querySelectorAll('.ranked-answers .zh-vote')
  assert.equal(top.length,10)
  assert.deepEqual(top.map(el => Number(el.textContent.replace(/\D/g,''))),sources.map(s => s.votes).sort((a,b) => b-a).slice(0,10))
  await checkAtlasUI({ ...graph, sources:batch, insights:[insight] })
  const { infer }=require('../lib/mining.ts')
  for(const kind of ['live','conflict']) {
    const row={p:0,title:legal.title,why:legal.explanation,bias:legal.bias,q:legal.quotes,rule:legal.rule}
    const mock={model:async(_p,_b,_r,validate)=>{
      assert.ok(validate({items:[row]}))
      assert.ok(!validate({items:[{...row,rule:''}]}))
      return {items:[row]}
    }}
    const [parsed]=await infer(mock,kind,[{a:sources[0],b:sources[1],score:1}],1,{left:1})
    assert.equal(parsed.rule,legal.rule)
    assert.equal(parsed.variables,undefined)
  }
  console.log('PASS recommendations, adaptive panels, saved/content timelines and brain years')

  let searches = 0
  let items = []
  let failSearch = false
  let lastQuery
  Zhihu.prototype.data = async (endpoint, params, ttl) => {
    assert.equal(endpoint, '/api/v1/content/zhihu_search')
    assert.equal(params.Count, 10)
    assert.equal(ttl, 300000)
    searches++
    lastQuery = params.Query
    if (failSearch) throw Error('Offline search fixture')
    return { Items: items }
  }
  let captured
  let reply
  Zhihu.prototype.model = async (prompt, _budget, _retry, validate) => {
    captured = JSON.parse(prompt.split('\n').at(-1))
    assert.ok(!validate(null))
    assert.ok(!validate({answer: '太短'}))
    assert.ok(!validate({answer: '作为一个人工智能，我无法提供答复。'}))
    assert.ok(validate(reply))
    return reply
  }
  async function askFixture(question, result, context = {}) {
    reply = result
    const res = await request('ask', { question, ...context })
    assert.equal(res.status, 200)
    return res.json()
  }
  const history = Array.from({length:8}, (_,i) => ({question:'问题'+i, answer:'回答'+i}))
  const short = '把预算和工期分开记录，再核对实际结果。'
  const local = await askFixture('项目复盘与预算规划', {
    answer: short + '【3】[99][0]',
    keyTakeaways: ['先记预算（3）', '', '作为一个人工智能', '再核对工期(3)', '保留复盘记录[来源3]', '额外一条'],
    followUps: ['参数是多少？','我应该优先记录什么？'],
  }, {history})
  assert.deepEqual(captured.history, history.slice(-6))
  assert.equal(captured.evidence.length, 8)
  assert.deepEqual(captured.topDomains, [{name:sources[0].region, count:sources.filter(s => s.origin === 'personal').length}])
  for (const item of captured.evidence) {
    const source = sources.find(s => s.title === item.title)
    assert.equal(item.region, source.region)
    assert.equal(item.cluster, source.cluster)
  }
  assert.deepEqual(new Set(captured.evidence.map(e => e.origin)), new Set(['我的收藏', '知乎全站回答']))
  assert.equal(searches, 0)
  assert.equal(local.answer, short + '[1]')
  assert.deepEqual(local.keyTakeaways, ['先记预算[1]', '再核对工期[1]', '保留复盘记录[1]'])
  assert.equal(local.citations.length, 1)
  assert.equal(local.citations[0].title, captured.evidence[2].title)
  assert.ok(!local.followUps.includes('参数是多少？'))

  const recentTitle = '项目复盘与预算规划的新方法'
  items = [{Url:'https://www.zhihu.com/answer/998', Title:recentTitle,
    ContentText:short.repeat(5), LikeCount:9000, CreatedAt:Math.floor(Date.now()/1000)-30}]
  const medium = short.repeat(8)
  const combined = await askFixture('最近知乎有哪些新讨论？', {
    answer: medium, keyTakeaways:['先核对记录。'],
  }, {focusId: insight.id, topic: insight.title, anchorIds: insight.sources})
  assert.ok(medium.length > 100 && medium.length < 250)
  assert.ok(lastQuery.includes(insight.title))
  assert.equal(searches, 1)
  assert.ok(captured.evidence.some(e => e.title === recentTitle))
  assert.ok(captured.evidence.some(e => e.origin === '我的收藏'))
  assert.ok(captured.evidence.some(e => e.origin === '知乎全站回答' && e.title !== recentTitle))
  assert.equal(combined.answer, medium)
  assert.deepEqual(combined.citations.map(c => c.title), captured.evidence.slice(0, 3).map(e => e.title))
  assert.deepEqual(combined.keyTakeaways, ['先核对记录。'])

  items = [{Url:'https://www.zhihu.com/answer/999',Title:'木工刨刀练习',
    ContentText:'木工刨刀练习时，先检查木料的纹理，再观察薄木屑的厚度。'.repeat(4)}]
  const long = '木工刨刀练习时，先检查木料的纹理，再观察薄木屑的厚度。'.repeat(11)
  assert.ok(long.length > 250)
  const extra = await askFixture('木工刨刀', {answer: long + '[98]'})
  assert.equal(searches, 2)
  assert.equal(extra.answer, long)
  assert.deepEqual(extra.keyTakeaways, [])
  assert.deepEqual(extra.citations.map(c => c.id), ['answer-999'])
  assert.ok(extra.graph.sources.some(s=>s.id==='answer-999'))

  failSearch = true
  const greeting = await askFixture('你好呀', {answer:'你好呀，想一起看看你常收藏的话题吗？[1]'})
  assert.equal(searches, 3)
  assert.deepEqual(captured.evidence, [])
  assert.ok(captured.topDomains.some(d => d.name === sources[0].region && d.count > 0))
  assert.ok(captured.searchNote)
  assert.deepEqual(greeting.citations, [])
  assert.doesNotMatch(greeting.answer, /\[\d+\]/)
  assert.equal(await fs.readFile(graphFile,'utf8'),original)
  // Each graph is separate from the read-only fixture used by the API route.
  const { ask } = require('../lib/copilot.ts')
  const stopped = new AbortController()
  stopped.abort()
  const beforeCancel = searches
  await assert.rejects(ask(uid, undefined, '已停止的问题', '', [], [], '', stopped.signal), {name:'AbortError'})
  assert.equal(searches, beforeCancel)
  reply = {answer: short}
  const stale = sources.map(s => ({...s, created: Date.UTC(2015, 0, 1) / 1000}))
  for (const [name, rows] of [['few', sources.slice(0, 4)], ['stale', stale],
    ['personal', sources.filter(s => s.origin === 'personal')]]) {
    const id = 'retrieval-' + name
    await writeCache(path.join(scope(id), 'graph.json'), {...graph, sources:rows})
    const before = searches
    const answer = await ask(id, undefined, '项目复盘与预算规划', '', [], [])
    assert.equal(searches, before + 1)
    assert.ok(answer.citations.length > 0)
    assert.ok(captured.evidence.length > 0 && captured.searchNote)
  }
  const {highlightFor}=require('../lib/qa-retrieval.ts')
  const layout=makeLayout(extra.graph)
  const mapped=extra.citations.map(c=>({ ...c, domain:layout.byId.get(c.id).domain,cluster:layout.byId.get(c.id).cluster.id }))
  const lit=highlightFor(mapped,mapped[0].id)
  assert.equal(lit.focusedId,mapped[0].id)
  assert.deepEqual(lit.domains,[...new Set(mapped.map(c=>c.domain))])
  console.log('PASS unified Q&A, six-turn context, model validation, supplemental citations and read-only graph')
}
;(async()=>{
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'zhiyu-collection-check-'))
  try { await check(tmp) } finally { process.chdir(root); await fs.rm(tmp,{recursive:true,force:true}) }
})().catch(e=>{ console.error(e);process.exitCode=1 })
