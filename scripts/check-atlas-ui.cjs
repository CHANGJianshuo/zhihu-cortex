// Offline component interactions. Mount one component at a time with controlled hooks,
// storage, pointer targets and animation frames. Canvas operations are recorded in memory.
const assert = require('node:assert/strict')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { parse } = require('next/dist/compiled/node-html-parser')
const html = (element) => parse(renderToStaticMarkup(element))

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return React.isValidElement(node) ? [node, ...elements(node.props.children)] : []
}
function find(node, test) {
  const found = elements(node).find(test)
  assert.ok(found, 'Missing element: ' + test)
  return found
}
const component = (tree, type) => find(tree, (el) => el.type === type)
const button = (tree, label) =>
  find(
    tree,
    (el) =>
      el.type === 'button' &&
      (el.props['aria-label'] === label || elementsText(el.props.children).trim() === label),
  )
function elementsText(node) {
  if (Array.isArray(node)) return node.map(elementsText).join('')
  return React.isValidElement(node)
    ? elementsText(node.props.children)
    : typeof node === 'string'
      ? node
      : ''
}

function mount(render, hosts = {}) {
  const slots = []
  let cursor, effects, dirty, tree
  function slot(init) {
    const index = cursor++
    return (slots[index] ??= init())
  }
  function changed(slot, deps) {
    const different = !deps || !slot.deps || deps.some((d, i) => !Object.is(d, slot.deps[i]))
    slot.deps = deps
    return different
  }
  const hooks = {
    useState(initial) {
      const state = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }))
      return [
        state.value,
        (next) => {
          const value = typeof next === 'function' ? next(state.value) : next
          if (!Object.is(value, state.value)) {
            state.value = value
            dirty = true
          }
        },
      ]
    },
    useRef(value) {
      return slot(() => ({ current: value }))
    },
    useMemo(fn, deps) {
      const s = slot(() => ({}))
      if (changed(s, deps)) s.value = fn()
      return s.value
    },
    useCallback(fn, deps) {
      return hooks.useMemo(() => fn, deps)
    },
    useEffect(fn, deps) {
      const s = slot(() => ({}))
      if (changed(s, deps))
        effects.push(() => {
          s.cleanup?.()
          s.cleanup = fn()
        })
    },
  }
  function update() {
    let count = 0
    do {
      assert.ok(++count < 16, 'Component kept rendering')
      dirty = false
      cursor = 0
      effects = []
      const original = Object.fromEntries(Object.keys(hooks).map((k) => [k, React[k]]))
      Object.assign(React, hooks)
      try {
        tree = render()
      } finally {
        Object.assign(React, original)
      }
      for (const el of elements(tree)) {
        const host = hosts[el.props.className] ?? hosts[el.type]
        if (host && el.props.ref) el.props.ref.current = host
      }
      effects.forEach((run) => run())
    } while (dirty)
    return tree
  }
  update()
  return {
    update,
    get tree() {
      return tree
    },
    unmount() {
      slots.forEach((s) => s.cleanup?.())
    },
  }
}

function target(width = 800, height = 420) {
  const listeners = new Map()
  let pointer
  return {
    listeners,
    style: {},
    addEventListener: (k, fn, opts) => listeners.set(k, { fn, opts }),
    removeEventListener: (k) => listeners.delete(k),
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    setPointerCapture: (id) => {
      pointer = id
    },
    hasPointerCapture: (id) => pointer === id,
    closest: () => null,
    focus() {},
    scrollTo() {},
    scrollIntoView() {},
    fire(k, values = {}) {
      const event = {
        deltaX: 0,
        deltaY: 0,
        deltaMode: 0,
        timeStamp: 1000,
        clientX: 400,
        clientY: 10,
        isPrimary: true,
        button: 0,
        pointerId: 1,
        target: this,
        currentTarget: this,
        preventDefault() {
          this.prevented = true
        },
        ...values,
      }
      assert.ok(listeners.has(k), 'Missing listener ' + k)
      listeners.get(k).fn(event)
      return event
    },
  }
}
const idle = () => new Promise((resolve) => setImmediate(resolve))

function atlasFixture() {
  const sources = Array.from({length: 13}, (_,i) => ({
    id:'answer-'+i, url:'https://www.zhihu.com/question/1/answer/'+i, author:'作者'+i, headline:'',
    title:'项目复盘与预算规划 '+i, text:('项目复盘时先记录原始预算和进度，再比较真实结果和原本预期。').repeat(3),
    origin:i%3===0?'personal':'community', side:'right', region:'劳动与组织', cluster:'项目复盘',
    votes:4000+i, created:Math.floor(Date.now()/1000)-86400,
    saved:i%3===0?Date.UTC(2020+i%4,2,1)/1000:undefined,
  }))
  const insight={id:'c',kind:'conflict',sources:[sources[0].id,sources[1].id],title:'该如何安排项目预算？',
    quotes:[sources[0].text.slice(0,18),sources[1].text.slice(0,25)],bias:'两位作者来自不同岗位。',explanation:'两方对预算优先级判断不同。',
    variables:[{label:'项目规模',options:['大','小']},{label:'时间预算',options:['充足','有限']}],
    verdicts:Array.from({length:4},()=>({winner:sources[0].id,reason:'资源充足',action:'记录结果'}))}
  const graph={sources,insights:[insight],warnings:[],provenance:[],prompts:[],builtAt:new Date().toISOString()}
  const jan = year => Date.UTC(year, 0, 1) / 1000
  const batch = [
    { ...sources[0], saved:jan(2025), created:jan(2015), edited:jan(2020) },
    { ...sources[3], saved:jan(2025), created:undefined, edited:jan(2021) },
    { ...sources[6], saved:jan(2025), created:undefined },
    { ...sources[1], created:jan(2013) },
    { ...sources[4], created:jan(2021) },
    { ...sources[2], created:undefined },
  ]
  return { graph, sources, insight, batch }
}

function checkBrainPalettes(graph) {
  const { domainColor, domains, shellTint } = require('../lib/domains.ts')
  const { CorticalLayer } = require('../components/anatomy/layer.ts')
  const { CortexPainter } = require('../components/cortex-painter.ts')
  const { transform } = require('../components/cortex-geometry.ts')
  const { makeLayout } = require('../components/cortex-layout.ts')
  const camera = { yaw: 0, pitch: Math.PI / 2, zoom: 1 }
  const fills = new Set(), outlines = new Set(), labels = []
  const gradient = () => ({ addColorStop() {} })
  const context = new Proxy({
    measureText: text => ({ width: text.length * 6 }),
    createRadialGradient: gradient, createLinearGradient: gradient,
    fill() { fills.add(this.fillStyle) },
    stroke() { outlines.add(this.strokeStyle) },
    fillText(text, x, y) { labels.push([text, x, y, this.fillStyle]) },
    strokeText() { outlines.add(this.strokeStyle) },
  }, { get: (obj, key) => obj[key] ?? (() => {}) })
  document.createElement = () => ({ getContext: () => context, remove() {} })
  global.Path2D = class { moveTo() {} lineTo() {} arc() {} }
  const layer = new CorticalLayer({ replaceChildren() {} })
  const painter = new CortexPainter(context)
  const layout = makeLayout(graph)
  const view = transform(camera, 900, 560)
  let anchors
  for (const theme of ['light', 'dark', 'light']) {
    const dark = theme === 'dark'
    fills.clear()
    outlines.clear()
    labels.length = 0
    layer.draw(view, 900, 560, 1, true, null, undefined, dark)
    for (const d of domains) {
      assert.ok(outlines.has(shellTint(domainColor(d.region, dark), dark)), theme + ' fibers in ' + d.region)
    }
    painter.draw(900, 560, 1, camera, layout, { theme, view: 'top', lens: 'all', motion: false, time: 100 })
    assert.ok(fills.has(dark ? '#0B111E' : '#FFFFFF'))
    assert.ok(fills.has(dark ? '#EEF7FF' : domainColor(layout.byId.get(graph.sources[0].id).domain)))
    assert.ok(outlines.has(dark ? 'rgba(6, 10, 15, 0.92)' : 'rgba(255, 255, 255, 0.95)'))
    assert.ok(labels.some(row => row[3] === (dark ? '#ECF2F8' : '#142238')))
    const positions = labels.map(row => row.slice(0, 3))
    if (anchors) assert.deepEqual(positions, anchors)
    anchors = positions
  }
  layer.dispose()
}

async function checkAtlasUI(graph) {
  const { TimelineBar } = require('../components/TimelineBar.tsx')
  const { timelineBasis, timelineYears } = require('../lib/insight-lens.ts')
  const { default: River, PeriodPanel, datedSources } = require('../components/TimelineRiver.tsx')
  const {
    default: Bot,
    clampAnchor,
    placePopover,
    guideFor,
  } = require('../components/KanshanBot.tsx')
  const { default: Chat, readMemory, recentHistory } = require('../components/CopilotChat.tsx')
  const { OverviewPanel, NodeDetailPanel, InsightPanel } = require('../components/Panel.tsx')
  const Brain = require('../components/Brain.tsx').default
  const Page = require('../app/page.tsx').default
  const original = new Map(
    [
      'window',
      'document',
      'localStorage',
      'ResizeObserver',
      'Path2D',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'fetch',
    ].map((k) => [k, global[k]]),
  )
  const data = new Map()
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  }
  const win = Object.assign(target(), {
    innerWidth: 1024,
    innerHeight: 768,
    location: { search: '' },
    localStorage: storage,
    devicePixelRatio: 1,
    matchMedia: (q) => ({ matches: q.includes('reduced-motion') }),
    setTimeout,
    clearTimeout,
  })
  let frame
  Object.assign(global, {
    window: win,
    localStorage: storage,
    document: { hidden: false, documentElement: { dataset: {} } },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (fn) => {
      frame = fn
      return 1
    },
    cancelAnimationFrame: () => {
      frame = null
    },
  })
  try {
    checkBrainPalettes(graph)
    const series = timelineYears(graph.sources, timelineBasis(graph.sources))
    const bar = target(),
      track = target()
    let year = null
    const control = mount(
      () =>
        TimelineBar({
          series,
          year,
          onYear: (v) => {
            year = v
          },
          onOpen() {},
        }),
      { 'timeline-bar': bar, 'year-track': track },
    )
    const slider = find(control.tree, (e) => e.props.role === 'slider').props
    slider.onPointerDown({ button: 0, currentTarget: track, pointerId: 1, clientX: 0 })
    assert.equal(year, series.minYear)
    slider.onPointerMove({ currentTarget: track, pointerId: 1, clientX: 800 })
    assert.equal(year, series.maxYear)
    control.update()
    assert.equal(bar.listeners.get('wheel').opts.passive, false)
    assert.ok(bar.fire('wheel', { deltaX: -80 }).prevented)
    assert.equal(year, series.maxYear - 1)
    bar.fire('wheel', { deltaY: 90, timeStamp: 1500 })
    bar.fire('wheel', { deltaY: 90, timeStamp: 1800 })
    assert.equal(year, null)
    control.unmount()
    assert.ok(!bar.listeners.has('wheel'))

    const events = datedSources(graph.sources)
    assert.deepEqual(
      events.map((e) => Math.floor(e.at)),
      [2013, 2015, 2021, 2021, 2025],
    )
    const labels = [],
      periods = [],
      posts = []
    let riverTheme = 'light'
    const backgrounds = []
    const canvas = target()
    canvas.getContext = () =>
      new Proxy(
        { fillRect() { backgrounds.push(this.fillStyle) }, measureText: (t) => ({ width: t.length * 6 }), fillText: (t) => labels.push(t) },
        { get: (obj, key) => obj[key] ?? (() => {}) },
      )
    const river = mount(
      () =>
        River({
          theme: riverTheme,
          events,
          onPeriod: (p) => periods.push(p),
          onPost: (id) => posts.push(id),
          selected: null,
        }),
      { canvas },
    )
    frame(100)
    assert.ok(labels.some((t) => t.startsWith('中心定位 ')))
    assert.equal(periods.at(-1).months, 12)
    assert.equal(canvas.listeners.get('wheel').opts.passive, false)
    const center = () => labels.filter((t) => t.startsWith('中心定位')).at(-1)
    const before = center()
    canvas.fire('pointerdown', { clientX: 280 })
    canvas.fire('pointermove', { clientX: 90, timeStamp: 1200 })
    canvas.fire('pointerup', { clientX: 90, timeStamp: 1205 })
    frame(1300)
    assert.notEqual(center(), before)
    component(river.tree, 'select').props.onChange({ target: { value: String(2021 * 12) } })
    for (let i = 0; i < 5; i++) {
      canvas.fire('wheel', { deltaY: -400, clientX: 315 })
      frame(1600 + i * 150)
    }
    assert.ok(periods.some((p) => p.months === 1))
    assert.ok(posts.length)
    const centered = center(), reports = posts.length
    assert.equal(backgrounds.at(-1), '#FFFFFF')
    for (const [theme, paper] of [['dark', '#0D1117'], ['light', '#FFFFFF']]) {
      riverTheme = theme
      river.update()
      frame(2600)
      assert.equal(backgrounds.at(-1), paper)
      assert.equal(center(), centered)
      assert.equal(posts.length, reports)
    }
    component(river.tree, 'select').props.onChange({ target: { value: String(2015 * 12) } })
    assert.deepEqual(periods.at(-1), { start: 2015 * 12, months: 12 })
    river.unmount()

    const supplemental = { ...graph.sources[1], id:'answer-extra', origin:'community', url:'https://www.zhihu.com/answer/99999' }
    const citations = [graph.sources[0], supplemental]
      .map((s, i) => ({ ...s, rank: i + 1, quote: s.text, domain: s.region, stance: '原帖摘录' }))
    const result = {
      answer: '核对两篇原帖[1][2]。',
      keyTakeaways: ['第一篇[1]', '第二篇[2]'],
      citations,
      followUps: ['展开说说第 2 点', '我该先做什么？'],
    }
    const seed = Array.from({ length: 8 }, (_, i) => ({ key: i + 1, question: '讨论' + i, result }))
    storage.setItem('zhicortex_kanshan_chat_reader', JSON.stringify(seed))
    const sent = []
    let finish,
      uid = 'reader'
    global.fetch = async (url, options) => {
      if (url === '/api/session')
        return { ok: true, json: async () => ({ user: { uid, name: '离线读者' } }) }
      if (url === '/api/graph') return { ok: true, json: async () => ({ graph }) }
      assert.equal(url, '/api/ask')
      sent.push(JSON.parse(options.body))
      return new Promise((resolve) => {
        finish = () => resolve({ ok: true, json: async () => ({...result,graph:{...graph,sources:[...graph.sources,supplemental]}}) })
      })
    }
    let app = mount(Page)
    await idle()
    app.update()
    const bot = () => component(app.tree, Bot).props
    const brain = () => component(app.tree, Brain).props
    assert.equal(bot().chat.turns.length, 8)
    const toggleTheme = () => {
      button(app.tree, '切换浅色与深色模式').props.onClick()
      app.update()
      return document.documentElement.dataset.theme
    }
    assert.equal(brain().theme, 'light')
    assert.match(elementsText(find(app.tree, el => el.props.className === 'brand')), /MindScope基于知乎收藏的个人脑图及知识管理助手/)
    assert.equal(bot().context.kind, 'overview')
    const overview = component(app.tree, OverviewPanel)
    const overviewHtml = html(overview)
    assert.ok(overviewHtml.querySelector('.major-title'))
    assert.ok(overviewHtml.querySelector('.subnodes button'))
    const votes = overviewHtml
      .querySelectorAll('.zh-vote')
      .map((e) => Number(e.textContent.replace(/[^0-9]/g, '')))
    assert.deepEqual(
      votes,
      graph.sources
        .map((s) => s.votes ?? 0)
        .sort((a, b) => b - a)
        .slice(0, 10),
    )
    const major = overview.props.atlas.regions[0]
    overview.props.onNode(major.site.id)
    app.update()
    let detail = component(app.tree, NodeDetailPanel)
    assert.equal(brain().focusId, major.site.id)
    const selection = brain()
    assert.equal(toggleTheme(), 'dark')
    assert.equal(brain().theme, 'dark')
    assert.equal(brain().layout, selection.layout)
    assert.equal(brain().focusId, selection.focusId)
    assert.equal(brain().resetKey, selection.resetKey)
    assert.equal(button(app.tree, '切换浅色与深色模式').props['aria-pressed'], true)
    assert.equal(storage.getItem('zhicortex_theme'), 'dark')
    detail.props.onNode(major.children[0].site.id)
    app.update()
    detail = component(app.tree, NodeDetailPanel)
    assert.equal(bot().context.kind, 'node')
    assert.ok(html(detail).querySelector('.answer-excerpt'))
    button(app.tree, '收藏时间轴').props.onClick()
    app.update()
    assert.ok(!elements(app.tree).some((e) => e.type === Brain || e.type === TimelineBar))
    const time = component(app.tree, River)
    time.props.onPeriod({ start: 2021 * 12, months: 12 })
    app.update()
    assert.equal(bot().context.kind, 'period')
    assert.equal(component(app.tree, River).props.theme, 'dark')
    assert.equal(toggleTheme(), 'light')
    assert.equal(component(app.tree, River).props.theme, 'light')
    const pp = component(app.tree, PeriodPanel)
    assert.equal(html(pp).querySelectorAll('.period-post').length, 2)
    pp.props.onLocate(major.site.id)
    app.update()
    assert.equal(brain().focusId, major.site.id)
    button(app.tree, '收藏时间轴').props.onClick()
    app.update()
    component(app.tree, River).props.onPeriod({ start: 2021 * 12, months: 12 })
    app.update()
    bot().onAsk(guideFor(bot().context).prompts[0])
    app.update()
    assert.ok(bot().open)
    assert.ok(brain().citations.length > 0)
    assert.ok(sent[0].anchorIds.length)
    assert.deepEqual(sent[0].history, recentHistory(seed))
    assert.ok(!('scope' in sent[0]) && !('personalOnly' in sent[0]))
    finish()
    await idle()
    app.update()
    assert.deepEqual(
      brain().citations.map((c) => c.id),
      citations.map((c) => c.id),
    )
    assert.equal(readMemory(storage, uid).length, 9)
    const memory = bot().chat.turns
    assert.equal(toggleTheme(), 'dark')
    assert.equal(bot().chat.turns, memory)
    assert.equal(bot().open, true)
    assert.deepEqual(brain().citations.map(c => c.id), citations.map(c => c.id))
    const latest = bot().chat.turns.at(-1)
    const oldKey = brain().focusKey
    bot().onFocus(latest, citations[1].id)
    app.update()
    assert.equal(brain().activeHighlight.focusedId, citations[1].id)
    assert.ok(brain().focusKey > oldKey)
    for (const c of citations)
      assert.ok(brain().activeHighlight.domains.includes(brain().layout.byId.get(c.id).domain))
    brain().onSelect(graph.insights[0].id, 'insight')
    app.update()
    const insight = component(app.tree, InsightPanel)
    assert.match(renderToStaticMarkup(insight), /让看山结合收藏分析/)
    insight.props.onAsk()
    app.update()
    assert.equal(sent.length, 2)
    assert.equal(sent[1].focusId, graph.insights[0].id)
    finish()
    await idle()
    app.update()
    const aside = component(app.tree, 'aside')
    assert.doesNotMatch(renderToStaticMarkup(aside), /收藏问答|含外部补充|刘看山/)
    const chatHtml = html(
      React.createElement(Chat, {
        chat: bot().chat,
        enabled: true,
        prompts: ['下一个问题'],
        onAsk() {},
        onFocus() {},
        greeting: '你好',
      }),
    )
    assert.doesNotMatch(chatHtml.toString(), /仅看收藏|含外部补充/)
    assert.equal(chatHtml.querySelectorAll('.bot-prompts button').length, 3)
    assert.ok(!chatHtml.querySelector('.bot-citations').hasAttribute('open'))
    assert.ok(chatHtml.querySelector('.chat-footer form'))
    app.unmount()
    app = mount(Page)
    await idle()
    app.update()
    assert.equal(bot().chat.turns.length, 10)

    let open = false,
      ctx = bot().context
    const widget = mount(() =>
      Bot({
        ...bot(),
        context: ctx,
        open,
        onOpen: (value) => {
          open = value
        },
      }),
    )
    const badge = () => button(widget.tree, '看山助手').props
    assert.match(renderToStaticMarkup(widget.tree), /白色北极狐/)
    button(widget.tree, '关闭本条提示').props.onClick()
    widget.update()
    assert.ok(!elements(widget.tree).some((e) => e.props.className === 'bot-tip'))
    ctx = { kind: 'node', label: '项目复盘', personal: 3 }
    widget.update()
    assert.match(renderToStaticMarkup(widget.tree), /正在看「项目复盘」/)
    const dragTarget = target()
    function drag(start, dx, dy) {
      const ev = {
        button: 0,
        isPrimary: true,
        pointerId: 1,
        currentTarget: dragTarget,
        target: dragTarget,
        clientX: 100,
        clientY: 100,
      }
      start.onPointerDown(ev)
      start.onPointerMove({ ...ev, clientX: 100 + dx, clientY: 100 + dy })
      start.onPointerUp(ev)
    }
    drag(badge(), -4000, -4000)
    badge().onClick({ detail: 1 })
    widget.update()
    assert.equal(open, false)
    assert.deepEqual(JSON.parse(storage.getItem('zhicortex_kanshan_pos')), { x: 12, y: 12 })
    drag(badge(), 2, 2)
    badge().onClick({ detail: 1 })
    widget.update()
    assert.equal(open, true)
    drag(component(widget.tree, 'header').props, 4000, 4000)
    widget.update()
    assert.deepEqual(JSON.parse(storage.getItem('zhicortex_kanshan_pos')), { x: 954, y: 698 })
    win.innerWidth = 390
    win.innerHeight = 680
    win.fire('resize')
    widget.update()
    assert.equal(badge().style.left, 320)
    for (const [width, height] of [
      [390, 680],
      [320, 520],
      [1440, 900],
      [720, 360],
    ]) {
      for (const [x, y] of [
        [-300, -100],
        [width, height],
        [width / 2, height / 2],
        [width, 0],
        [0, height],
      ]) {
        const viewport = { width, height },
          anchor = clampAnchor({ x, y }, viewport)
        const box = placePopover(anchor, viewport)
        assert.ok(
          box.left >= 12 &&
            box.top >= 12 &&
            box.left + box.width <= width - 12 &&
            box.top + box.height <= height - 12,
        )
        assert.ok(
          box.left + box.width <= anchor.x ||
            box.left >= anchor.x + 58 ||
            box.top + box.height <= anchor.y ||
            box.top >= anchor.y + 58,
        )
      }
    }
    widget.unmount()
    app.unmount()
    uid = 'other'
    app = mount(Page)
    await idle()
    app.update()
    assert.equal(bot().chat.turns.length, 0)
    assert.equal(readMemory(storage, 'reader').length, 10)
    app.unmount()
    uid = 'reader'
    app = mount(Page)
    await idle()
    app.update()
    assert.equal(brain().theme, 'dark')
    assert.ok(!brain().layout.byId.has(supplemental.id))
    bot().onFocus(bot().chat.turns.at(-1), supplemental.id)
    app.update()
    assert.ok(brain().layout.byId.has(supplemental.id))
    assert.equal(brain().activeHighlight.focusedId, supplemental.id)
    bot().onAsk('展开说说第 2 点')
    app.update()
    bot().chat.forget()
    finish()
    await idle()
    app.update()
    assert.equal(bot().chat.turns.length, 0)
    assert.equal(storage.getItem('zhicortex_kanshan_chat_reader'), null)
    app.unmount()
    console.log(
      'PASS light/dark brain and river redraws, theme persistence, pan/zoom, year scrubber, ranked nodes, assistant memory and live pins',
    )
  } finally {
    for (const [k, v] of original) {
      if (v === undefined) delete global[k]
      else global[k] = v
    }
  }
}
module.exports = { atlasFixture, checkAtlasUI }

if (require.main === module) {
  require('tsx/cjs')
  const { graph, batch } = atlasFixture()
  checkAtlasUI({ ...graph, sources: batch }).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
