// Run with node --test scripts/check-fast-pagination.cjs. All HTTP and elapsed time are simulated.
require('tsx/cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: nextTurn } = require('node:timers/promises')
const { Zhihu } = require('../lib/zhihu.ts')

test('5,000 bookmarks use 100 ordered offsets, with paced, overlapping requests', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1800000000000 })
  const previous = process.env.ZHIHU_ACCESS_SECRET
  process.env.ZHIHU_ACCESS_SECRET = 'offline-fixture'
  t.after(() => {
    if (previous === undefined) delete process.env.ZHIHU_ACCESS_SECRET
    else process.env.ZHIHU_ACCESS_SECRET = previous
  })
  const starts = [], offsets = [], counts = []
  let active = 0, peak = 0
  t.mock.method(globalThis, 'fetch', async url => {
    const start = Number(url.searchParams.get('Offset'))
    starts.push(Date.now())
    offsets.push(start)
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, start % 150 === 50 ? 950 : 430))
    active--
    return Response.json({ Code: 0, Data: {
      Items: Array.from({ length: 50 }, (_, i) => ({ ID: start + i })),
      Paging: { Totals: 5000, NextOffset: start + 50, IsEnd: start === 4950 },
    } })
  })
  const request = new Zhihu('test').pages('/api/v1/user/favlist_contents', {}, 50, (n, total) => {
    assert.equal(total, 5000)
    counts.push(n)
  })
  for (let i = 0; i < 2400 && counts.at(-1) !== 5000; i++) {
    await nextTurn()
    t.mock.timers.tick(25)
  }
  assert.equal(counts.at(-1), 5000)
  const result = await request
  assert.deepEqual(result.map(r => r.ID), Array.from({ length: 5000 }, (_, i) => i))
  assert.deepEqual(offsets, Array.from({ length: 100 }, (_, i) => i * 50))
  assert.deepEqual(counts, offsets.map(n => n + 50))
  assert.ok(starts.slice(1).every((n, i) => n - starts[i] >= 355))
  assert.equal(peak, 3)
  assert.ok(Date.now() - starts[0] < 45000)
})

test('opaque cursors preserve order and maxItems clips the last request', async () => {
  const calls = []
  const api = new Zhihu('cursor')
  api.data = async (_, { Offset, Limit }) => {
    calls.push([Offset, Limit])
    return { Items: Array.from({ length: Limit }, (_, i) => ({ ID: String(Offset) + '/' + i })),
      Paging: { NextOffset: 'page-' + calls.length } }
  }
  assert.equal((await api.pages('/cursor', {}, 50, undefined, 115)).length, 115)
  assert.deepEqual(calls, [[0,50],['page-1',50],['page-2',15]])
})

test('4,200 slots with two deletions per slice return all 4,032 survivors in one pass', async () => {
  const api = new Zhihu('deleted')
  const calls = [], counts = []
  api.data = async (_, { Offset, Limit }) => {
    assert.equal(Limit, 50)
    calls.push(Offset)
    return { Items: Array.from({ length: 48 }, (_, i) => ({ ID: Offset + i })),
      Paging: { Totals: '4200', NextOffset: String(Offset + (Offset === 0 ? 48 : 50)), IsEnd: Offset <= 50 } }
  }
  const rows = await api.pages('/api/v1/user/favlist_contents', {}, 50, (n, total) => {
    assert.equal(total, 4200)
    counts.push(n)
  })
  const offsets = Array.from({ length: 84 }, (_, i) => i * 50)
  assert.deepEqual(calls, offsets)
  assert.deepEqual(counts, offsets.map((_, i) => (i + 1) * 48))
  assert.deepEqual(rows.map(r => r.ID), offsets.flatMap(start => Array.from({ length: 48 }, (_, i) => start + i)))
})

test('empty slices separated by a slow nonempty slice do not stop dispatch', async () => {
  const api = new Zhihu('holes')
  api.data = async (_, { Offset }) => {
    if (Offset === 100) await nextTurn()
    return { Items: [50, 150].includes(Offset) ? [] : [{ ID: Offset }],
      Paging: { Totals: 300, IsEnd: true } }
  }
  assert.deepEqual((await api.pages('/holes')).map(r => r.ID), [0, 100, 200, 250])
})

test('two adjacent empty offsets stop dispatch even if they finish in reverse order', async () => {
  const api = new Zhihu('gap')
  const calls = []
  api.data = async (_, { Offset }) => {
    calls.push(Offset)
    if (Offset !== 100) await nextTurn()
    return { Items: [50, 100].includes(Offset) ? [] : [{ ID: Offset }],
      Paging: { Totals: 5000, NextOffset: Offset + 50 } }
  }
  const rows = await api.pages('/gap')
  assert.deepEqual(calls, [0, 50, 100, 150, 200])
  assert.deepEqual(rows.map(r => r.ID), [0, 150, 200])
})
