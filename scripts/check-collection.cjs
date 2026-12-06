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
  for (const nested of [false, true]) {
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
        payload = '{"uid":'+uid+',"fullname":"验收用户"}'
      }
      return new Response(nested ? '{"data":'+payload+'}' : payload)
    }
    const res = await callback(nested ? 'code=fixture-code' : 'authorization_code=fixture-code&state='+url.searchParams.get('state'))
    assert.equal(res.headers.get('location'),origin+'/')
    cookie = res.headers.getSetCookie().find(h=>h.startsWith('zhicortex_session=')).split(';')[0]
    assert.equal((await (await request('session')).json()).user.uid,uid)
  }
  console.log('PASS OAuth paste, origin, credentials, cookies, state, token errors and exact UID')

  const { atlasFixture, checkAtlasUI } = require('./check-atlas-ui.cjs')
  const { graph, sources, insight, batch } = atlasFixture()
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
  assert.match(timeline,/收藏年份 · 2020 年新增 2 篇 · 累计 2 篇/)
  const period=render(YearPanel,{series:savedSeries,year:2020,domain:s=>s.region})
  assert.match(period,/劳动与组织|职场与求职/)
  assert.doesNotMatch(period,/项目复盘与预算规划 1</)

  assert.equal(timelineBasis(batch),'content')
  assert.equal(timelineBasis([...batch,{...sources[9],saved:Date.UTC(2022,0,1)/1000}]),'content')
  const batchLayout = makeLayout({...graph,sources:batch,insights:[]})
  assert.deepEqual(batch.map(s => batchLayout.byId.get(s.id).year), [2015,2021,2025,2013,2021,undefined])
  for (const personalOnly of [false,true]) {
    const scoped = personalOnly ? batch.filter(s => s.origin === 'personal') : batch
    const series = timelineYears(scoped,'content')
    const bar = render(TimelineBar,{series,year:2021})
    assert.equal(series.minYear,personalOnly ? 2015 : 2013)
    assert.equal(series.maxYear,2025)
    assert.match(bar,/left:0%/)
    assert.match(bar,/left:100%/)
    assert.match(bar, personalOnly ? /内容年份 · 2021 年 1 篇 · 累计 2 篇/ : /内容年份 · 2021 年 2 篇 · 累计 4 篇/)
    const detail = render(YearPanel,{series,year:2021,domain:s=>s.region})
    assert.match(detail,/2021 年的回答/)
    assert.equal(detail.split('class="region-source"').length-1, personalOnly ? 1 : 2)
    const all = render(TimelineBar,{series,year:null})
    assert.match(all,personalOnly ? /共 3 篇/ : /5 篇有日期/)
  }
  const oneYear = timelineYears([batch[0]],'content')
  assert.match(render(TimelineBar,{series:oneYear,year:null}),/left:50%/)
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

  let searches=0
  Zhihu.prototype.data=async endpoint=>{
    assert.equal(endpoint,'/api/v1/content/zhihu_search')
    searches++
    return {Items:[{Url:'https://www.zhihu.com/answer/999',Title:'木工刨刀练习',
      ContentText:'木工刨刀练习时，先检查木料的纹理，再观察薄木屑的厚度。'.repeat(4)}]}
  }
  let citedRank = 3
  let capturedHistory
  Zhihu.prototype.model=async (prompt,_budget,_retry,validate)=>{
    capturedHistory = JSON.parse(prompt.split('\n').at(-1)).history
    assert.ok(!validate({answer:'没有引文'}))
    assert.ok(!validate({answer:'错误引文[98]'}))
    const marker = '[' + citedRank + ']'
    const paragraph = '先把目标与可用条件写清楚，并记录决定背后的理由。执行后定期对照最初预期，检查哪些条件发生了变化，给下一次选择留下具体依据。'
    const result={answer:paragraph + marker + paragraph + marker,keyTakeaways:['保留记录' + marker + '。','核对变化' + marker + '。'],
      followUps:['参数是多少？','我应该优先记录什么？']}
    assert.ok(validate(result))
    assert.ok(!validate({...result,answer:result.answer.replaceAll(marker,'[98]')}))
    assert.ok(!validate({...result,keyTakeaways:['没有来源编号','额外一条']}))
    return result
  }
  const history = Array.from({length:8}, (_,i) => ({question:'问题'+i, answer:'回答'+i}))
  const local=await (await request('ask',{question:'项目复盘与预算规划',history})).json()
  assert.deepEqual(capturedHistory,history.slice(-6))
  assert.ok(local.citations.length===1 && local.citations.every(c=>c.origin==='personal'))
  assert.equal(local.citations[0].rank,1)
  assert.match(local.answer,/\[1\]/)
  assert.equal(local.keyTakeaways[0],'保留记录[1]。')
  citedRank = 1
  assert.equal(searches,0)
  assert.ok(!local.followUps.includes('参数是多少？'))
  const extra=await (await request('ask',{question:'木工刨刀'})).json()
  assert.equal(searches,1)
  assert.ok(extra.citations.some(c=>c.id==='answer-999' && c.origin==='community'))
  assert.ok(extra.graph.sources.some(s=>s.id==='answer-999'))
  assert.equal(await fs.readFile(graphFile,'utf8'),original)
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
