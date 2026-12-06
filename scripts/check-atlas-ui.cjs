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
    useSyncExternalStore(subscribe, read) {
      const s = slot(() => ({}))
      s.read = read
      s.value = read()
      hooks.useEffect(() => subscribe(() => {
        if (!Object.is(s.value, s.read())) dirty = true
      }), [subscribe])
      return s.value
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
  const { domainColor } = require('../lib/domains.ts')
  const { CortexPainter } = require('../components/cortex-painter.ts')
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
  const painter = new CortexPainter(context)
  const layout = makeLayout(graph)
  let anchors
  for (const theme of ['light', 'dark', 'light']) {
    const dark = theme === 'dark'
    fills.clear()
    outlines.clear()
    labels.length = 0
    painter.draw(900, 560, 1, camera, layout, { theme, view: 'top', lens: 'all', motion: false, time: 100 })
    assert.ok(fills.has(dark ? '#0B111E' : '#FFFFFF'))
    for (const site of layout.sites.filter(s=>s.kind==='node' && !s.relay)) {
      const color=domainColor(site.domain,dark)
      assert.ok(site.personal ? fills.has(color) : outlines.has(color), theme+' answer marker in '+site.domain)
    }
    assert.ok(painter.scene.fibers.some(f=>outlines.has(f.color)),theme+' neural tract ink')
    assert.ok(outlines.has(dark ? 'rgba(6, 10, 15, 0.92)' : 'rgba(255, 255, 255, 0.95)'))
    assert.ok(labels.some(row => row[3] === (dark ? '#ECF2F8' : '#142238')))
    const positions = labels.map(row => row.slice(0, 3))
    if (anchors) assert.deepEqual(positions, anchors)
    anchors = positions
  }
}

// Record emitted canvas paths, including their ink and endpoints. Ambient
// dust and every bright answer are drawn on the same canvas and hit map.
function checkSparseScaffold() {
  const { CortexPainter } = require('../components/cortex-painter.ts')
  const { makeLayout } = require('../components/cortex-layout.ts')
  const { domains } = require('../lib/domains.ts')
  const { atlasOverview } = require('../components/Panel.tsx')
  const { graph } = atlasFixture()
  for (const sources of [graph.sources, graph.sources.slice(0, 5).map(s => ({ ...s, origin: 'community' })), []]) {
    const layout = makeLayout({ ...graph, sources, insights: [] }, 'content')
    const nodes = layout.sites.filter(s => s.kind === 'node')
    const answers = nodes.filter(s => !s.relay)
    assert.equal(layout.byId.size, layout.sites.length, 'unique physical vertices')
    assert.deepEqual(new Set(answers.map(s => s.id)), new Set(sources.map(s => s.id)))
    assert.ok(layout.hasRelays && nodes.some(s => s.relay))
    for (const d of domains) {
      const region = nodes.filter(s => s.domain === d.region)
      if (d.locus === 'cerebellum') {
        for (const side of [-1, 1]) {
          assert.equal(region.filter(s => s.side === side).length, 34)
          if (sources.length) assert.ok(region.some(s => !s.relay && s.side === side))
        }
      } else assert.equal(region.length, d.locus === 'brainstem' ? 36 : 52)
    }
    const atlas = atlasOverview(sources, layout.byId)
    assert.equal(atlas.regions.reduce((n, r) => n + r.posts.length, 0), sources.length)
    const saved = sources.filter(s => s.origin === 'personal').length
    assert.equal(atlas.regions.reduce((n, r) => n + r.saved, 0), saved)
    const personalSites = new Set(answers.filter(s => s.personal).flatMap(s => [s, s.cluster, s.cluster.cluster]))
    assert.ok(layout.personalFibers.every(f => personalSites.has(f.from) && personalSites.has(f.to)))

    const mist = '#A2B7D0'
    let activeCurves, dust, skeleton, path, strokes, fills
    const context = new Proxy({
      beginPath() { path = [] },
      bezierCurveTo() { path.push('curve') },
      arc(x, y, radius) { path.push(radius) },
      stroke() {
        const curves = path.filter(v => v === 'curve').length
        if (this.strokeStyle === mist) {
          assert.ok(this.globalAlpha > 0 && this.globalAlpha <= 0.115 && !activeCurves)
          skeleton += curves
        } else activeCurves += curves
        strokes.push([this.strokeStyle, this.lineWidth])
      },
      fill() {
        if (this.fillStyle === mist) {
          assert.ok(this.globalAlpha > 0 && this.globalAlpha <= 0.15)
          assert.ok(path.every(r => r === 0.72))
          dust += path.length
        }
        fills.push([this.fillStyle, path[0], this.globalAlpha])
      },
      measureText: text => ({ width: text.length * 7 }),
    }, { get: (obj, key) => obj[key] ?? (() => {}) })
    const painter = new CortexPainter(context)
    function draw(extra = {}, zoom = 1.02) {
      activeCurves = dust = skeleton = 0
      strokes = []; fills = []; path = []
      painter.draw(900, 560, 1, {yaw:1.2, pitch:-0.12, zoom}, layout,
        { theme:'dark', lens:'all', time:0, motion:true, ...extra })
    }
    draw({ personalOnly:true })
    assert.equal(skeleton, layout.fibers.length)
    assert.equal(dust, nodes.length - saved)
    assert.equal(activeCurves, 2 * layout.personalFibers.length)
    assert.equal(painter.scene.sites.filter(m => m.visible && m.site.kind === 'node').length, saved)
    assert.ok(painter.scene.hubs.every(m => m.memberCount > 0 && personalSites.has(m.site)))
    for (const m of painter.scene.sites.filter(m => !m.visible)) {
      const pick = painter.pick(m.p.x, m.p.y)
      assert.ok(!pick || personalSites.has(pick))
    }
    const beforeFirstPost = 2000.5
    draw({ year:beforeFirstPost, temporalCutoff:beforeFirstPost })
    assert.equal(skeleton, layout.fibers.length)
    assert.equal(dust, nodes.length)
    assert.equal(activeCurves, 0)
    assert.ok(!painter.placedLabels.some(b => b.site))
    for (const mode of [{lens:'bridge'}, {domainFilter:'工程与计算'}]) {
      draw(mode)
      assert.equal(skeleton, layout.fibers.length)
      assert.equal(dust, nodes.length)
      assert.equal(activeCurves, 0)
    }
    draw()
    assert.equal(dust, nodes.length - sources.length)
    assert.ok(skeleton > 0)
    assert.equal(activeCurves, 2 * layout.activeFibers.length)
    const personal = answers.find(s => s.personal)
    const community = answers.find(s => !s.personal)
    for (const site of [personal, community].filter(Boolean)) {
      draw()
      const dark = painter.scene.bySite.get(site).radius
      assert.equal(dark, site.personal ? 0.98 : 0.78)
      const color = painter.scene.bySite.get(site).color
      if (site.personal) {
        assert.ok(fills.some(([ink, r, a]) => ink === color && r === dark * 3.1 && a <= 0.19))
        assert.ok(fills.some(([ink, r]) => ink !== color && r === dark))
      } else assert.ok(strokes.some(([ink, width]) => ink === color && width === 0.65))
      draw({ theme:'light' })
      assert.ok(painter.scene.bySite.get(site).radius > dark)
      draw({}, 1.55)
      const middle = painter.scene.bySite.get(site).radius
      draw({}, 1.9)
      assert.ok(dark < middle && middle < painter.scene.bySite.get(site).radius)
      if (!site.personal) assert.ok(strokes.some(([ink, width]) => ink === color && Math.abs(width - 0.95) < 1e-8))
    }
  }
  console.log('PASS ambient and active canvas paths, pinpoint sizing and picking across 13-source, zero-bookmark and empty accounts')
}

function checkTemporalPlayback(graph, advance) {
  const { CortexPainter, siteTemporal } = require('../components/cortex-painter.ts')
  const { makeLayout } = require('../components/cortex-layout.ts')
  const Brain = require('../components/Brain.tsx').default
  const layout = makeLayout(graph, 'content')
  const site = layout.activeFibers.find(f=>f.kind==='dendrite' && f.from.level===2 && f.to.at!=null).to
  const at = site.at
  assert.equal(siteTemporal(site, at - 0.36), 0)
  assert.ok(Math.abs(siteTemporal(site, at - 0.175) - 0.5) < 1e-9)
  assert.equal(siteTemporal(site, at), 1)
  assert.equal(siteTemporal({year: 2020}, 2021), 1)
  assert.equal(siteTemporal({}, 2021), 0)
  assert.equal(siteTemporal({}, null), 1)
  assert.equal(siteTemporal({level: 1}, 2010), 1)

  // Exercise real draw and pick paths with a fixed camera and successive fractional cutoffs.
  const ctx = document.createElement('canvas').getContext('2d')
  const painter = new CortexPainter(ctx)
  const camera = {yaw: 1.2, pitch: -0.12, zoom: 1.02}
  const state = {lens:'all', view:'global', motion:false, time:100, focusId:site.id}
  const draw = cutoff => painter.draw(900, 560, 1, camera, layout, {...state, year:cutoff, temporalCutoff:cutoff})
  draw(at)
  const scene = painter.scene
  const mark = scene.bySite.get(site)
  const radius = mark.radius
  const fiber = scene.fibers.find(f => f.to === mark && f.from.site.level===2)
  assert.ok(fiber)
  draw(at - 0.175)
  assert.equal(painter.scene, scene, 'Scrubbing must reuse the prepared geometry')
  assert.ok(Math.abs(fiber.temporal - 0.5) < 1e-9 && mark.radius < radius)
  assert.equal(painter.pick(mark.p.x, mark.p.y), site)
  draw(at - 0.26)
  assert.notEqual(painter.pick(mark.p.x, mark.p.y), site)
  draw(at - 1)
  assert.equal(fiber.temporal, 0)
  assert.ok(!painter.placedLabels.some(label => label.site === site))
  draw(null)
  assert.equal(mark.temporal, 1)

  // Drive the actual RAF loop to check damping, reset and reduced-motion behavior.
  const originalDraw = CortexPainter.prototype.draw
  const originalMedia = window.matchMedia
  const originalObserver = global.IntersectionObserver
  let cutoff, preference, mounted
  const media = {matches:false, addEventListener(_, fn) { preference = fn }, removeEventListener() {}}
  const canvas = target(900, 560)
  canvas.getContext = () => ctx
  let year = null
  try {
    window.matchMedia = () => media
    global.IntersectionObserver = class { observe() {} disconnect() {} }
    CortexPainter.prototype.draw = function(w,h,dpr,camera,layout,state) { cutoff = state.temporalCutoff }
    mounted = mount(() => Brain({graph, layout, year, view:'global', lens:'all'}),
      { canvas })
    advance(1000)
    assert.equal(cutoff, null)
    year = at
    mounted.update()
    advance(1016)
    assert.ok(cutoff > at && cutoff < layout.maxYear + 1.2)
    const previous = cutoff
    advance(1032)
    assert.ok(cutoff < previous)
    year = null
    mounted.update()
    for (let i = 1; i <= 70; i++) advance(1032 + 16*i)
    assert.equal(cutoff, null)
    media.matches = true
    preference()
    year = at - 0.1
    mounted.update()
    advance(2170)
    assert.equal(cutoff, year)
  } finally {
    mounted?.unmount()
    CortexPainter.prototype.draw = originalDraw
    window.matchMedia = originalMedia
    if (originalObserver) global.IntersectionObserver = originalObserver
    else delete global.IntersectionObserver
  }
}

// Validate the actual geometry used by the painter and pointer hit tests.
// Check the full geometry, including the separately rebuilt bookmark-only arbor.
function checkConnectome(layout, graph) {
  const { surface } = require('../components/cortex-geometry.ts')
  const { position, distanceSq, minus, cross, dot } = require('../components/connectome-surface.ts')
  const { restingLayout, curvePoint } = require('../components/cortex-layout.ts')
  const { domainOf } = require('../lib/domains.ts')
  const locations = new Set(layout.sites)
  const nodes = layout.sites.filter((s) => s.kind === 'node')
  const answers = nodes.filter((s) => !s.relay)
  assert.deepEqual(new Set(answers.map((s) => s.id)), new Set(graph.sources.map((s) => s.id)))
  assert.ok(layout.sites.filter(s => s.relay).every(s => !s.personal && s.label === ''))
  const inner = answers.filter((s) => s.depth < 0.88).length
  assert.ok(inner >= answers.length * 0.2 && answers.length - inner >= answers.length * 0.5)
  let min = Infinity
  for (const [i, s] of answers.entries()) {
    assert.ok(s.depth >= 0.72 && s.depth <= 1.01 && (s.depth < 0.88 || s.depth >= 0.89))
    assert.ok(Math.abs(Math.hypot(...s.tangent) - 1) < 1e-6)
    const radial = position(s, s, s.depth).p
    assert.ok(distanceSq(s.p, radial) < 0.08 ** 2, 'only local centre decollision is allowed')
    for (let j = 0; j < i; j++) min = Math.min(min, distanceSq(s.p, answers[j].p))
  }
  assert.ok(min >= 0.016 ** 2 - 1e-10)
  for (const hub of layout.sites.filter((s) => s.level === 1)) {
    assert.ok(hub.depth >= 0.48 && hub.depth <= 0.56)
    if (hub.locus) continue
    const d = domainOf(hub.domain)
    assert.deepEqual(hub.p, surface(d.u, d.v, hub.side, 0.52))
    const rows = nodes.filter((s) => s.cluster.cluster === hub)
    assert.ok(
      rows.reduce((n, s) => n + (s.u - d.u) ** 2 + (s.v - d.v) ** 2, 0) <
        rows.reduce((n, s) => n + (s.u + d.u) ** 2 + (s.v - (1 - d.v)) ** 2, 0),
      'lobe orientation',
    )
  }
  for (const hub of layout.sites.filter((s) => s.level === 2))
    assert.ok(hub.depth >= 0.66 && hub.depth <= 0.78)
  for (const personal of [false, true]) {
    const fibers = personal ? layout.personalFibers : layout.fibers
    const rows = nodes.filter((s) => !personal || (s.personal && !s.relay))
    const real = new Set(rows.flatMap((s) => [s, s.cluster, s.cluster.cluster]))
    const neighbors = new Map([...real].map((s) => [s, new Set()]))
    const parent = new Map(),
      children = new Map(),
      ports = new Map()
    for (const e of fibers) {
      const { from, to, controls } = e
      assert.ok(locations.has(from) && locations.has(to) && from !== to)
      assert.equal(controls[0], from.p)
      assert.equal(controls[3], to.p)
      const chord = minus(to.p, from.p)
      assert.ok(controls.every((p) => p.every(Number.isFinite)))
      assert.ok(
        Math.hypot(...cross(chord, minus(controls[1], from.p))) +
          Math.hypot(...cross(chord, minus(controls[2], from.p))) >
          1e-10,
        'curved control polygon',
      )
      if (e.kind === 'insight') {
        assert.deepEqual([from.id, to.id], e.insight.sources.slice(0, 2))
        assert.deepEqual(layout.byId.get(e.insight.id).p, curvePoint(controls, 0.5))
        if (personal) assert.ok(from.personal && to.personal)
        continue
      }
      assert.ok(neighbors.has(from) && neighbors.has(to) && !neighbors.get(from).has(to))
      neighbors.get(from).add(to)
      neighbors.get(to).add(from)
      if (e.kind === 'dendrite') {
        assert.equal(to.kind, 'node')
        assert.ok(from === to.cluster || from.cluster === to.cluster)
        assert.ok(from.depth <= to.depth && !parent.has(to))
        parent.set(to, from)
        children.set(from, (children.get(from) ?? 0) + 1)
      } else if (e.kind === 'gyral') {
        assert.ok(from.depth >= 0.87 && to.depth >= 0.87)
        assert.equal(from.locus, to.locus)
        assert.equal(from.side, to.side)
        assert.ok(Math.hypot(...chord) >= 0.022 && Math.hypot(...chord) <= 0.16)
        for (const [s, t] of [
          [from, to],
          [to, from],
        ]) {
          const sign = Math.sign(dot(minus(t.p, s.p), s.tangent))
          const used = ports.get(s) ?? new Set()
          assert.ok(!used.has(sign), 'one ribbon per tangent direction')
          used.add(sign)
          ports.set(s, used)
        }
      } else assert.equal(e.kind, 'trunk')
    }
    for (const e of fibers.filter((e) => e.kind === 'gyral'))
      assert.ok(
        ![...neighbors.get(e.from)].some((s) => neighbors.get(e.to).has(s)),
        'no triangular ribbon loops',
      )
    for (const s of rows) {
      assert.ok(neighbors.get(s).size >= 1 && neighbors.get(s).size <= 6)
      assert.ok((children.get(s) ?? 0) <= 3)
      let root = s
      const path = new Set()
      while (parent.has(root)) {
        assert.ok(!path.has(root), 'acyclic dendrite')
        path.add(root)
        root = parent.get(root)
      }
      assert.equal(root, s.cluster, 'same-topic tree reaches its own hub')
    }
    for (const hub of [...real].filter((s) => s.level === 2)) {
      assert.ok((children.get(hub) ?? 0) <= 6 && neighbors.get(hub).size <= 10)
    }
    const stack = [[...real][0]],
      reached = new Set(stack)
    while (stack.length)
      for (const n of neighbors.get(stack.pop()))
        if (!reached.has(n)) {
          stack.push(n)
          reached.add(n)
        }
    assert.equal(reached.size, real.size, 'every active lobe is connected')
    if (graph.sources.length === 1809 && !personal) {
      assert.ok(fibers.length >= 2700 && fibers.length <= 3300)
      assert.ok([...neighbors.values()].filter((n) => n.size >= 2).length >= real.size * 0.95)
    }
  }
  const preview = restingLayout()
  const synapses = preview.sites.filter(s => s.kind === 'node')
  const solid = synapses.filter(s => s.personal).length / synapses.length
  assert.ok(preview.preview && synapses.length >= 1500 && synapses.every(s => !s.relay))
  assert.ok(solid > 0.2 && solid < 0.3)
  assert.ok(preview.fibers.length >= 2800)
  assert.equal(preview.sites.filter(s => s.insight).length, 18)
  assert.ok(preview.fibers.some(f => f.insight && f.from.side !== f.to.side))
  assert.equal(new Set(preview.sites.map((s) => [s.locus ?? 'cortex', s.side].join('/'))).size, 5)
  assert.ok(
    preview.fibers.every((f) => preview.sites.includes(f.from) && preview.sites.includes(f.to)),
  )
  console.log(
    'PASS organic connectome, ' +
      answers.length +
      ' answers, ' +
      inner +
      ' interior, ' +
      layout.fibers.length +
      ' cubic tracts, ' +
      layout.personalFibers.length +
      ' personal tracts',
  )
}

function checkPaintedEdges(layout) {
  const { CortexPainter } = require('../components/cortex-painter.ts')
  const { transform } = require('../components/cortex-geometry.ts')
  const { restingLayout } = require('../components/cortex-layout.ts')
  const camera = { yaw: 1.2, pitch: -0.12, zoom: 1.02 }
  const view = transform(camera, 900, 560)
  const edge = layout.activeFibers.find(
    ({ from, to, kind }) =>
      kind === 'gyral' && layout.fibers.some(f => f.from === from && f.to === to) &&
      [from, to].every((s) => s.kind === 'node' && s.at != null && view.view(s.normal)[2] > 0.1),
  )
  assert.ok(edge, 'front-facing dated gyral ribbon')
  const a = view.project(edge.from.p),
    b = view.project(edge.to.p)
  const alpha = []
  let x0,
    y0,
    onPath = false,
    curves = 0
  const context = new Proxy(
    {
      beginPath() {
        onPath = false
      },
      moveTo(x, y) {
        x0 = x
        y0 = y
      },
      lineTo() {
        assert.fail('straight anatomical edge')
      },
      stroke() {
        if (onPath) alpha.push(this.globalAlpha)
      },
      bezierCurveTo(x1, y1, x2, y2, x, y) {
        if (x0 === a.x && y0 === a.y && x === b.x && y === b.y) onPath = true
        curves++
      },
      createLinearGradient() {
        return { addColorStop() {} }
      },
      measureText(text) {
        return { width: text.length * 8 }
      },
    },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  )
  const painter = new CortexPainter(context)
  function draw(data, extra = {}) {
    alpha.length = 0
    curves = 0
    painter.draw(900, 560, 1, camera, data, {
      motion: false,
      time: 0,
      view: 'global',
      lens: 'all',
      ...extra,
    })
  }
  draw(layout)
  const full = Math.max(...alpha),
    macro = curves
  assert.ok(
    full > 0.08 && alpha.length >= 2 && Math.min(...alpha) < 0.1 * full,
    'diffuse aura and crisp core share a curve',
  )
  const endpoint = Math.max(edge.from.at, edge.to.at)
  draw(layout, { temporalCutoff: endpoint - 0.175 })
  assert.ok(Math.abs(Math.max(...alpha) / full - 0.5) < 0.07, 'half-visible cubic neural tract')
  draw(layout, { temporalCutoff: endpoint - 0.36 })
  assert.ok(
    alpha.length === 1 && alpha[0] > 0 && alpha[0] <= 0.125,
    'only the quiet silhouette remains',
  )
  camera.zoom = 1.38
  draw(layout)
  assert.equal(curves, macro, 'zoom retains the same bounded arbor')
  camera.zoom = 1.02
  draw(layout, { selectedId: edge.from.cluster.id })
  assert.ok(curves >= macro)
  draw(restingLayout())
  assert.ok(painter.placedLabels.some(label => label.site?.level === 1))
  const nucleus = painter.scene.sites.find((m) => m.site.level === 1 && m.nz > 0)
  assert.ok(
    nucleus && curves > 0 && painter.pick(nucleus.p.x, nucleus.p.y) === undefined,
    'guest connectome draws without synthetic posts',
  )
}

// Record the labels that survived projection, ranking and collision checks.
function checkSemanticZoom(graph) {
  const { CortexPainter } = require('../components/cortex-painter.ts')
  const { makeLayout } = require('../components/cortex-layout.ts')
  const layout = makeLayout(graph)
  checkConnectome(layout,graph)
  checkPaintedEdges(layout)
  const context = new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    measureText(text) {
      const size = parseFloat(this.font.match(/([\d.]+)px/)[1])
      return { width: Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 0.55 : 1) * size, 0) }
    },
  }, { get: (obj, key) => obj[key] ?? (() => {}) })
  const shots = []
  for (const [view, yaw, pitch] of [['global', 1.2, -0.12], ['top', 0, Math.PI / 2]]) {
    const painter = new CortexPainter(context)
    function draw(zoom, extra = {}) {
      painter.draw(900, 560, 1, { yaw, pitch, zoom }, layout, {
        view, lens: 'all', theme: 'light', motion: false, time: 100, ...extra,
      })
      return painter.placedLabels.map(box => box.site).filter(Boolean)
    }
    for (const zoom of [1.02, 1.159, 1.16, 1.38, 1.719, 1.72, 2.05]) {
      const labels = draw(zoom)
      const majors = labels.filter(s => s.level === 1).length
      const topics = labels.filter(s => s.level === 2).length
      const answers = labels.filter(s => s.kind === 'node').length
      assert.ok(majors > 0, view + ' major regions at ' + zoom)
      assert.ok(zoom < 1.16 ? topics === 0 : topics > 0, view + ' subtopics at ' + zoom)
      if (zoom === 1.38) assert.ok(topics >= 8, view + ' has only ' + topics + ' mid-zoom subtopics')
      assert.ok(zoom <= 1.72 ? answers === 0 : answers > 0, view + ' answer titles at ' + zoom)
      if ([1.02, 1.38, 2.05].includes(zoom)) shots.push(view + ' ' + zoom + ' = ' + [majors, topics, answers].join('/'))
    }
    draw(1.02)
    const back=painter.scene.sites.find(m=>m.visible && m.site.kind==='node' && m.nz < -0.2 && m.p.z < -0.12)
    assert.ok(back && Math.abs(back.front-0.20)<1e-9)
    draw(2.05)
    assert.ok(back.front<=0.031 && painter.pick(back.p.x,back.p.y)!==back.site,'back face fades and cannot be picked')
    assert.ok(painter.placedLabels.every(b=>!b.site || !painter.scene.bySite.get(b.site).far))
    const front=painter.scene.sites.find(m=>m.visible && m.site.kind==='node' && m.nz>0.5 && m.p.x>5 && m.p.x<895 && m.p.y>5 && m.p.y<555)
    assert.ok(front && front.front>0.79 && painter.pick(front.p.x,front.p.y)===front.site)
    draw(1.38,{personalOnly:true})
    assert.equal(painter.scene.fibers.length,layout.personalFibers.length)
    assert.ok(painter.scene.fibers.every(f=>[f.from.site,f.to.site].every(s=>s.level || s.personal)))
    for (const zoom of [1.02, 1.38]) {
      for (const site of [layout.sites.find(s => !s.relay && s.kind === 'node'), layout.sites.find(s => !s.relay && s.level === 2)]) {
        assert.ok(draw(zoom, { hover: site }).includes(site), 'hover label at ' + zoom)
        assert.ok(draw(zoom, { selectedId: site.id }).includes(site), 'selected label at ' + zoom)
      }
    }
  }
  console.log('PASS zoom, ' + graph.sources.length + ' sources (regions/subtopics/answers): ' + shots.join(', '))
}

function zoomFixture() {
  const { domains } = require('../lib/domains.ts')
  const { graph, sources } = atlasFixture()
  const rows = domains.flatMap(d => Array.from({ length: 32 }, (_, i) => {
    const id = d.region + '-' + i
    return { ...sources[i % sources.length], id, title: '回答 ' + id, region: d.region, side: d.side,
      cluster: '子主题' + (i % 8), votes: 100 * i }
  }))
  return { ...graph, sources: rows, insights: [] }
}

async function checkAtlasUI(graph, zoomGraph) {
  const { TimelineBar, TimelinePosition, YearPanel } = require('../components/TimelineBar.tsx')
  const { timelineBasis, timelineYears } = require('../lib/insight-lens.ts')
  const { default: River, PeriodPanel, datedSources } = require('../components/TimelineRiver.tsx')
  const {
    default: Bot,
    clampAnchor,
    placePopover,
    guideFor,
  } = require('../components/KanshanBot.tsx')
  const { default: Chat, readMemory, recentHistory } = require('../components/CopilotChat.tsx')
  const { Intro, OverviewPanel, NodeDetailPanel, InsightPanel, SourcePanel } = require('../components/Panel.tsx')
  const KanshanButton = require('../components/KanshanButton.tsx').default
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
    const brainFile=require('node:path').join(__dirname,'../components/Brain.tsx')
    assert.doesNotMatch(require('node:fs').readFileSync(brainFile,'utf8'),/CorticalLayer|brain-anatomy/)
    for (const [name, width, height] of [['kanshan-2d-full', 231, 320], ['kanshan-2d-avatar', 160, 160]]) {
      const png = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public', name + '.png'))
      assert.equal(png.toString('ascii', 1, 4), 'PNG')
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [width, height, 6])
    }
    checkBrainPalettes(graph)
    checkSparseScaffold()
    checkTemporalPlayback(graph, time => frame(time))
    // Supply a local cache path for a read-only run against a real collection.
    checkSemanticZoom(zoomGraph ?? (process.env.ATLAS_CHECK_GRAPH
      ? JSON.parse(require('node:fs').readFileSync(process.env.ATLAS_CHECK_GRAPH, 'utf8'))
      : zoomFixture()))
    const series = timelineYears(graph.sources, timelineBasis(graph.sources))
    const bar = target(),
      track = target()
    let year = null, opened = 0
    const control = mount(
      () =>
        TimelineBar({
          series,
          year,
          onYear: (v) => {
            year = v
          },
          onOpen() { opened++ },
        }),
      { 'timeline-bar': bar, 'year-track': track },
    )
    const slider = find(control.tree, (e) => e.props.role === 'slider').props
    slider.onPointerDown({ button: 0, currentTarget: track, pointerId: 1, clientX: 0 })
    assert.equal(year, series.minYear)
    const end = series.maxYear + 0.999
    slider.onPointerMove({ currentTarget: track, pointerId: 1, clientX: 221 })
    assert.equal(year, series.minYear + (221 / 800) * (end - series.minYear))
    assert.notEqual(year, Math.floor(year))
    control.update()
    const barHtml = html(control.tree)
    assert.equal(barHtml.querySelector('.scrubber-thumb').getAttribute('style'), 'left:' + 100 * ((year - series.minYear) / (end - series.minYear)) + '%')
    assert.equal(barHtml.querySelectorAll('.scrubber-tick').length, 2)
    assert.ok(barHtml.querySelectorAll('.scrubber-tick').every(t => !t.textContent))
    assert.doesNotMatch(barHtml.textContent, /全部年份|篇有日期|点击.*拖拽/)
    find(control.tree, el => el.props.title === '在侧边栏查看当年列表').props.onClick()
    assert.equal(opened, 1)
    slider.onPointerMove({ currentTarget: track, pointerId: 1, clientX: 800 })
    assert.equal(year, end)
    control.update()
    assert.equal(bar.listeners.get('wheel').opts.passive, false)
    assert.ok(bar.fire('wheel', { deltaX: -2 }).prevented)
    assert.equal(year, end - 2 * 0.0038 * (series.maxYear - series.minYear + 1))
    const beforeWheel = year
    bar.fire('wheel', { deltaY: -1, deltaMode: 1 })
    assert.equal(year, beforeWheel - 1.25)
    bar.fire('wheel', { deltaY: 1, deltaMode: 2 })
    bar.fire('wheel', { deltaY: 1, deltaMode: 2 })
    assert.equal(year, null)
    slider.onKeyDown({key: 'Home', preventDefault() {}})
    assert.equal(year, series.minYear)
    control.update()
    find(control.tree, el => el.props.role === 'slider').props.onKeyDown({key: 'ArrowRight', preventDefault() {}})
    assert.equal(year, series.minYear + 1)
    button(control.tree, '重置').props.onClick()
    assert.equal(year, null)
    control.update()
    assert.match(html(control.tree).textContent, /2025 · 全部/)
    slider.onKeyDown({key:'End', preventDefault() {}})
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
      .map((s, i) => ({ ...s, rank: i + 1, quote: s.text, domain: s.region, stance: i ? '原帖摘录' : '支持' }))
    const result = {
      answer: '核对两篇原帖[1][2]。',
      keyTakeaways: ['第一篇[1]', '第二篇[2]'],
      citations,
      followUps: ['展开说说第 2 点', '我该先做什么？'],
    }
    const seed = Array.from({ length: 8 }, (_, i) => ({ key: i + 1, question: '讨论' + i, result }))
    storage.setItem('zhicortex_kanshan_chat_reader', JSON.stringify(seed))
    const sent = [], signals = []
    for (const configured of [true, false]) {
      const official = 'https://openapi.zhihu.com/authorize?state=offline'
      const redirects = []
      let starts = 0, previews = 0
      win.location.assign = url => redirects.push(url)
      let user = null
      global.fetch = async (url, options) => {
        if (url === '/api/session') return Response.json({user, oauthConfigured:configured})
        if (url === '/api/preview') {
          previews++
          if (!configured) throw Error('Offline preview')
          return Response.json({graph})
        }
        if (url === '/api/graph') return Response.json({graph})
        assert.equal(url, '/api/auth/zhihu/start')
        assert.deepEqual(JSON.parse(options.body), {})
        starts++
        return Response.json({url:official})
      }
      const page = mount(Page)
      await idle()
      page.update()
      assert.equal(previews, 1)
      const landing = component(page.tree, TimelinePosition).props.children(null).props
      assert.equal(landing.personalOnly, false)
      assert.equal(landing.layout.preview, !configured)
      if (configured) {
        assert.deepEqual(landing.graph.sources, JSON.parse(JSON.stringify(graph.sources)))
        landing.onSelect(graph.sources[0].id, 'node')
        page.update()
      }
      const intro = component(page.tree, Intro)
      assert.equal(html(intro).querySelector('h2').innerHTML, '唤醒沉睡收藏，<br>点亮个人知识脑图')
      const setupButton = elements(Intro(intro.props)).find(el => el.type === 'button' && elementsText(el) === '配置应用凭证')
      assert.equal(Boolean(setupButton), !configured)
      assert.match(html(intro).textContent, /免登录 · 体验示例脑图/)
      assert.match(html(intro).textContent, /核心功能一览/)
      assert.match(elementsText(find(page.tree, el => el.props.className === 'chamber-head')), /开始探索 MindScope/)
      const hasSetup = () => elements(page.tree).some(el => el.type?.name === 'OAuthForm')
      for (const start of [intro.props.oauth, button(page.tree, '连接知乎').props.onClick]) {
        start()
        await idle()
        page.update()
        assert.equal(hasSetup(), !configured)
      }
      assert.equal(starts, configured ? 2 : 0)
      if (!configured) {
        setupButton.props.onClick()
        page.update()
        assert.ok(hasSetup())
      }
      page.unmount()
      user = {uid:'host', name:'演示账号', mode:'host'}
      const account = mount(Page)
      await idle()
      account.update()
      button(account.tree, '演示账号').props.onClick()
      account.update()
      button(account.tree, '使用知乎账号登录').props.onClick()
      await idle()
      account.update()
      assert.equal(elements(account.tree).some(el => el.type?.name === 'OAuthForm'), !configured)
      assert.deepEqual(redirects, configured ? [official, official, official] : [])
      assert.equal(previews, 1)
      account.unmount()
    }
    let finish,
      uid = 'reader'
    global.fetch = async (url, options) => {
      if (url === '/api/session')
        return { ok: true, json: async () => ({ user: { uid, name: '离线读者' } }) }
      if (url === '/api/graph') return { ok: true, json: async () => ({ graph }) }
      assert.equal(url, '/api/ask')
      sent.push(JSON.parse(options.body))
      signals.push(options.signal)
      return new Promise((resolve) => {
        finish = () => resolve({ ok: true, json: async () => ({...result,graph:{...graph,sources:[...graph.sources,supplemental]}}) })
      })
    }
    let app = mount(Page)
    await idle()
    app.update()
    const bot = () => component(app.tree, Bot).props
    function playback(type) {
      for (const el of elements(app.tree).filter(el => el.type === TimelinePosition)) {
        const position = mount(() => TimelinePosition(el.props))
        const child = position.tree
        position.unmount()
        if (child.type === type) return child.props
      }
      assert.fail('Missing timeline subscriber')
    }
    const brain = () => playback(Brain)
    const yearToggle = () => button(app.tree, '按年份回看').props
    assert.equal(yearToggle()['aria-expanded'], false)
    assert.ok(find(app.tree, el => el.props.className === 'timeline-reveal').props.inert)
    yearToggle().onClick()
    app.update()
    assert.equal(yearToggle()['aria-expanded'], true)
    playback(TimelineBar).onYear(2021.25)
    app.update()
    const yearlyAtlas = component(app.tree, OverviewPanel).props.atlas
    playback(TimelineBar).onYear(2021.85)
    app.update()
    assert.equal(component(app.tree, OverviewPanel).props.atlas, yearlyAtlas)
    assert.equal(brain().year, 2021.85)
    playback(TimelineBar).onOpen()
    app.update()
    assert.equal(component(app.tree, YearPanel).props.year, 2021)
    assert.equal(bot().context.label, '2021 年')
    yearToggle().onClick()
    app.update()
    assert.equal(brain().year, null)
    assert.equal(yearToggle()['aria-expanded'], false)
    function checkOpen(panel, kind, id, label, anchorIds, compact = false) {
      bot().onOpen(false)
      app.update()
      const before = sent.length
      const mounted = mount(() => panel.type(panel.props))
      const action = find(mounted.tree, el => el.type === KanshanButton && !!el.props.compact === compact)
      const control = KanshanButton(action.props)
      assert.equal(html(control).querySelector('img').getAttribute('src'), '/kanshan-2d-avatar.png')
      control.props.onClick()
      mounted.unmount()
      app.update()
      assert.ok(bot().open)
      assert.equal(bot().context.kind, kind)
      assert.equal(bot().context.id, id)
      assert.deepEqual(bot().context.anchorIds, anchorIds)
      assert.ok(bot().chat.turns.length >= 8)
      const dialog = html(React.createElement(Bot, bot())).querySelector('.bot-window')
      assert.equal(dialog.querySelector('.bot-head img').getAttribute('src'), '/kanshan-2d-avatar.png')
      assert.equal(dialog.querySelector('.bot-mini').getAttribute('src'), '/kanshan-2d-avatar.png')
      assert.equal(dialog.querySelector('.bot-context').textContent, '当前围绕：' + label)
      const chips = dialog.querySelectorAll('.bot-prompts button').map(el => el.textContent)
      assert.deepEqual(chips, guideFor(bot().context).prompts)
      assert.ok(chips.length >= 3 && chips.some(q => q.includes(label)))
      assert.equal(sent.length, before)
    }
    function clickPrompt(index) {
      const widget = mount(() => Bot(bot()))
      const props = component(widget.tree, Chat).props
      const chatWindow = mount(() => Chat(props))
      button(chatWindow.tree, props.prompts[index]).props.onClick()
      chatWindow.unmount()
      widget.unmount()
    }
    assert.equal(bot().chat.turns.length, 8)
    const toggleTheme = () => {
      button(app.tree, '切换浅色与深色模式').props.onClick()
      app.update()
      return document.documentElement.dataset.theme
    }
    const topbar = html(find(app.tree, el => el.props.className === 'topbar'))
    assert.ok(!topbar.querySelector('form') && !topbar.querySelector('input'))
    assert.doesNotMatch(topbar.textContent, /推演|Ctrl K/i)
    assert.equal(topbar.querySelectorAll('svg.brand-mark path').length, 2)
    const legend = () => html(find(app.tree, el => el.props['aria-label'] === '脑图图例'))
    const savedCount = graph.sources.filter(s => s.origin === 'personal').length
    assert.deepEqual(legend().querySelectorAll('span').map(el => el.textContent.trim()), [
      '不同颜色对应不同脑区', '实心点 · 我的收藏 ' + savedCount,
      '空心环 · 知乎补充 ' + (graph.sources.length - savedCount), '✦星标 · 分歧与关联 ' + graph.insights.length,
    ])
    assert.equal(new Set(legend().querySelectorAll('.region-swatch i').map(dot => dot.getAttribute('style'))).size, 3)
    button(app.tree, '仅看收藏').props.onClick()
    app.update()
    assert.ok(!legend().querySelector('.community-dot'))
    button(app.tree, '仅看收藏').props.onClick()
    app.update()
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
    const child = detail.props.node
    checkOpen(detail, 'node', child.site.id, child.site.label, child.posts.slice(0, 8).map(s => s.id))
    bot().onOpen(false)
    app.update()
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
    const periodPosts = pp.props.events.filter(e => Math.floor(e.month / 12) === 2021)
    const periodIds = [...periodPosts].sort((a, b) => b.source.votes - a.source.votes).map(e => e.source.id)
    checkOpen(pp, 'period', 'period-' + 2021 * 12 + '-12', '2021 年', periodIds)
    const first = periodPosts[0].source
    checkOpen(pp, 'post', first.id, first.title, [first.id], true)
    const periodView = mount(() => PeriodPanel(pp.props))
    button(periodView.tree, first.title).props.onClick()
    app.update()
    const sourcePanel = component(app.tree, SourcePanel)
    assert.equal(sourcePanel.props.source.id, first.id)
    assert.ok(html(sourcePanel).querySelector('.evidence-card .locate'))
    checkOpen(sourcePanel, 'post', first.id, first.title, [first.id])
    periodView.unmount()
    bot().onOpen(false)
    app.update()
    pp.props.onLocate(major.site.id)
    app.update()
    assert.equal(brain().focusId, major.site.id)
    button(app.tree, '收藏时间轴').props.onClick()
    app.update()
    component(app.tree, River).props.onPeriod({ start: 2021 * 12, months: 12 })
    app.update()
    checkOpen(component(app.tree, PeriodPanel), 'period', 'period-' + 2021 * 12 + '-12', '2021 年', periodIds)
    clickPrompt(0)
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
    assert.equal(component(app.tree, SourcePanel).props.source.id, citations[1].id)
    assert.deepEqual(brain().citations.map(c => c.id), citations.map(c => c.id))
    for (const c of citations)
      assert.ok(brain().activeHighlight.domains.includes(brain().layout.byId.get(c.id).domain))
    brain().onSelect(graph.insights[0].id, 'insight')
    app.update()
    const insight = component(app.tree, InsightPanel)
    assert.equal(html(insight).querySelectorAll('.panel-actions button').length, 1)
    const item = graph.insights[0]
    checkOpen(insight, 'insight', item.id, item.title, item.sources)
    clickPrompt(1)
    app.update()
    assert.equal(sent.length, 2)
    assert.equal(sent[1].focusId, graph.insights[0].id)
    assert.deepEqual(sent[1].anchorIds, item.sources)
    assert.equal(sent[1].topic, item.title)
    finish()
    await idle()
    app.update()
    const aside = component(app.tree, 'aside')
    assert.doesNotMatch(renderToStaticMarkup(aside), /收藏问答|含外部补充|刘看山/)
    const chatHtml = html(
      React.createElement(Chat, {
        chat: bot().chat,
        enabled: true,
        prompts: guideFor(bot().context).prompts,
        contextLabel: item.title,
        onAsk() {},
        onFocus() {},
        greeting: '你好',
      }),
    )
    assert.doesNotMatch(chatHtml.toString(), /仅看收藏|含外部补充/)
    assert.equal(chatHtml.querySelectorAll('.bot-prompts button').length, 3)
    assert.ok(!chatHtml.querySelector('.bot-citations').hasAttribute('open'))
    assert.ok(chatHtml.querySelector('.chat-footer form'))
    const drawer = chatHtml.querySelector('.bot-citations')
    assert.deepEqual(drawer.querySelectorAll('.cite-quote').map(el => el.textContent), citations.map(c => c.quote))
    assert.equal(drawer.querySelectorAll('.cite-stance').length, 1)
    assert.equal(drawer.querySelector('.cite-stance').textContent, '支持')
    assert.deepEqual(drawer.querySelectorAll('a').map(el => el.getAttribute('href')), citations.map(c => c.url))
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
    const badge = () => button(widget.tree, '问问看山').props
    const mascot = () => find(widget.tree, el => el.props.className === 'kanshan-standing').props
    assert.equal(mascot().src, '/kanshan-2d-full.png')
    assert.equal(mascot().draggable, false)
    assert.equal(mascot().style.transform, 'scaleX(-1)')
    button(widget.tree, '关闭本条提示').props.onClick()
    widget.update()
    assert.ok(!elements(widget.tree).some((e) => e.props.className === 'bot-tip'))
    ctx = { kind: 'node', label: '项目复盘', personal: 3 }
    widget.update()
    assert.match(renderToStaticMarkup(widget.tree), /正在看「项目复盘」/)
    const dragTarget = target()
    function drag(start, dx, dy, checkMove) {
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
      widget.update()
      checkMove?.()
      start.onPointerUp(ev)
    }
    const tilt = () => find(widget.tree, e => e.props.className === 'kanshan-motion').props.style['--kanshan-tilt']
    drag(badge(), -4000, -4000, () => {
      assert.equal(badge()['data-dragging'], true)
      assert.equal(tilt(), '0deg', 'reduced motion keeps the actual drag without swing')
    })
    widget.update()
    assert.equal(badge()['data-landed'], false)
    badge().onClick({ detail: 1 })
    widget.update()
    assert.equal(open, false)
    assert.equal(mascot().style.transform, 'scaleX(1)')
    assert.deepEqual(JSON.parse(storage.getItem('zhicortex_kanshan_pos')), { x: 12, y: 12 })
    drag(badge(), 2, 2)
    badge().onClick({ detail: 1 })
    widget.update()
    assert.equal(open, true)
    const oldMedia = win.matchMedia
    win.matchMedia = () => ({matches:false})
    drag(component(widget.tree, 'header').props, 4000, 4000, () => {
      assert.equal(tilt(), '15deg')
      assert.equal(find(widget.tree, e => e.props.className === 'bot-window').props['data-dragging'], true)
    })
    win.matchMedia = oldMedia
    widget.update()
    assert.equal(badge()['data-dragging'], false)
    assert.equal(badge()['data-landed'], true)
    assert.equal(tilt(), '0deg')
    await new Promise(resolve => setTimeout(resolve, 355))
    widget.update()
    assert.equal(badge()['data-landed'], false)
    assert.deepEqual(JSON.parse(storage.getItem('zhicortex_kanshan_pos')), { x: 948, y: 670 })
    win.innerWidth = 390
    win.innerHeight = 680
    win.fire('resize')
    widget.update()
    assert.equal(badge().style.left, 314)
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
            box.left >= anchor.x + 64 ||
            box.top + box.height <= anchor.y ||
            box.top >= anchor.y + 86,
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
    assert.equal(component(app.tree, SourcePanel).props.source.id, supplemental.id)
    const assistant = mount(() => Bot(bot()))
    const conversation = mount(() => Chat(component(assistant.tree, Chat).props))
    const updateChat = () => { app.update(); assistant.update(); conversation.update() }
    const chips = () => elements(find(conversation.tree, e => e.props.className === 'bot-prompts')).filter(e => e.type === 'button')
    const beforeShuffle = sent.length
    button(conversation.tree, '换一批').props.onClick()
    conversation.update()
    assert.deepEqual(chips().map(e => e.props.children), guideFor(bot().context).extraPrompts)
    button(conversation.tree, '收起').props.onClick()
    conversation.update()
    assert.equal(button(conversation.tree, '推荐提问').props['aria-expanded'], false)
    component(app.tree, SourcePanel).props.onAsk()
    updateChat()
    assert.deepEqual(chips().map(e => e.props.children), guideFor(bot().context).prompts)
    assert.equal(sent.length, beforeShuffle)
    chips()[0].props.onClick()
    updateChat()
    assert.equal(button(conversation.tree, '推荐提问').props['aria-expanded'], false)
    const head = () => find(assistant.tree, e => e.props.className === 'bot-head-avatar').props
    assert.equal(head()['data-pending'], true)
    assert.equal(button(assistant.tree, '问问看山').props['data-thinking'], true)
    assert.ok(renderToStaticMarkup(assistant.tree).includes('正在翻阅思考…'))
    const reading = html(conversation.tree)
    assert.equal(reading.querySelectorAll('.bot-mini[data-pending="true"]').length, 1)
    assert.equal(reading.querySelectorAll('.typing-dots i').length, 3)
    button(conversation.tree, '停止').props.onClick()
    updateChat()
    assert.ok(signals.at(-1).aborted)
    assert.equal(head()['data-pending'], false)
    finish()
    await idle()
    updateChat()
    assert.equal(bot().chat.turns.length, 10)
    assert.equal(brain().citations.length, 0)
    assert.equal(readMemory(storage, uid).length, 10)

    bot().onAsk('再比较两篇原帖')
    updateChat()
    const deletedKey = bot().chat.turns[0].key
    button(conversation.tree, '删除').props.onClick()
    updateChat()
    assert.ok(bot().chat.pending && !bot().chat.turns.some(t => t.key === deletedKey))
    finish()
    await idle()
    updateChat()
    assert.equal(head()['data-fresh'], true)
    assert.equal(readMemory(storage, uid).length, 10)
    assert.ok(!readMemory(storage, uid).some(t => t.key === deletedKey))
    const lastReply = elements(conversation.tree).filter(el => el.props.className === 'reply-actions').at(-1)
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let copied
    try {
      Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText: async text => { copied = text }}})
      button(lastReply, '复制').props.onClick()
      await idle()
      conversation.update()
      assert.equal(copied, [result.answer, ...result.keyTakeaways.map(s => '• ' + s)].join('\n'))
      assert.ok(button(conversation.tree, '已复制'))
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete navigator.clipboard
    }
    component(lastReply, 'button').props.onClick()
    updateChat()
    assert.equal(component(app.tree, SourcePanel).props.source.id, citations[0].id)
    assert.deepEqual(brain().activeHighlight.nodeIds, citations.map(c => c.id))
    button(lastReply, '删除').props.onClick()
    updateChat()
    assert.equal(readMemory(storage, uid).length, 9)
    assert.equal(brain().citations.length, 0)
    // Delete the turn holding the shared snapshot and reload its remaining citations.
    const snapshotOwner = bot().chat.turns.find(t => t.evidence?.some(s => s.id === supplemental.id))
    assert.ok(snapshotOwner)
    bot().chat.removeTurn(snapshotOwner.key)
    updateChat()
    const surviving = readMemory(storage, uid)
    assert.ok(!surviving.some(t => t.key === snapshotOwner.key))
    assert.ok(surviving.some(t => t.evidence?.some(s => s.id === supplemental.id)))
    conversation.unmount()
    assistant.unmount()
    console.log('PASS mascot drag, landing and thinking states, prompt rotation, stop, copy, deletion and citation detail')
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
      'PASS light/dark brain and river redraws, theme persistence, pan/zoom, year scrubber, ranked nodes, official mascot, context prompts with prior memory, explicit ask and live pins',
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
