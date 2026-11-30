/**
 * 回归测试 · `daniel_research_results`（检索结果翻页工具）
 *
 * 要守住的三件事：
 *   ① **参数原样透传**：offset／limit／sortBy 怎么给，worker 就收到什么；
 *   ② **上限夹紧**：limit>50 在插件层就按 50 取（worker 还有一道同样的夹紧，双保险）；
 *   ③ **翻页语义**：还有更多时给「下一页 offset」；没有了就不催翻页（不制造无效轮次）。
 *
 * 测法：用 `__setWorkerForTests` 换掉常驻 worker（不起 python 子进程），
 * 假返回的形状与 worker `research_results` 的 `_result_page()` 一致（中文业务字段已经在里面）。
 *
 * 跑法：node --test tests/research-results-tool.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, __setWorkerForTests } from '../lib/index.js'

function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

const { ctx, got } = fakeCtx()
apply(ctx, { python: 'python3', timeoutMs: 5000, trace: 'off' })

const TOOL = got.find((t) => t.name === 'daniel_research_results')
assert.ok(TOOL, 'daniel_research_results 没注册上')
const PROPS = (TOOL.parameters && TOOL.parameters.properties) || {}

let CALLS = []
let REPLY = null
__setWorkerForTests((op, args) => {
  CALLS.push({ op, args })
  if (typeof REPLY === 'function') return REPLY(op, args)
  return REPLY
})

/** 一次假翻页：默认 20 条结果、总数 137、还有更多。 */
function page (over = {}) {
  const offset = over.offset ?? 0
  const limit = over.limit ?? 20
  const resultCount = over.resultCount ?? limit
  return {
    jobId: 'job-1',
    status: 'done',
    offset,
    limit,
    sortBy: over.sortBy ?? 'avgViews',
    resultCount,
    totalResults: 137,
    hasMore: true,
    results: Array.from({ length: resultCount }, (_, i) => ({
      红人: `Channel ${offset + i}`,
      订阅数: 1_000_000 - (offset + i) * 1000,
      国家: 'US',
      均播: 90_000 - (offset + i) * 100,
      互动率: 0.03,
      品类: 'Tech',
    })),
    ...over,
  }
}

function mock (reply) {
  CALLS = []
  REPLY = reply
  return () => { CALLS = []; REPLY = null }
}

test('offset／limit／sortBy 原样透传到 worker，返回「还有更多」与「下一页 offset」', async () => {
  const restore = mock(page({ offset: 10, limit: 20, sortBy: 'avgViews' }))
  try {
    const out = await TOOL.execute({ jobId: 'job-1', offset: 10, limit: 20, sortBy: 'avgViews' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.deepEqual(CALLS, [{ op: 'research_results', args: { jobId: 'job-1', offset: 10, limit: 20, sortBy: 'avgViews' } }])

    const d = out.data
    assert.equal(d.起始位置, 10)
    assert.equal(d.每页条数, 20)
    assert.equal(d.本页条数, 20)
    assert.equal(d.结果总数, 137)
    assert.equal(d.还有更多, true)
    assert.equal(d['下一页 offset'], 30, '下一页＝offset＋本页条数')
    assert.equal(d.结果.length, 20)
    assert.equal(d.结果[0]['红人'], 'Channel 10')
    assert.equal(d.排序方式, '均播')
    assert.match(d.下一步, /还有更多/)
  } finally {
    restore()
  }
})

test('limit 超过 200：插件层夹到 200 再发给 worker（不把 999 直接透传）', async () => {
  const restore = mock((_op, args) => page({ offset: 0, limit: args.limit, resultCount: args.limit, sortBy: args.sortBy }))
  try {
    const out = await TOOL.execute({ jobId: 'job-1', limit: 999 }, {})
    assert.equal(out.ok, true)
    assert.equal(CALLS[0].args.limit, 200, '发给 worker 的 limit 必须是 200')
    assert.equal(out.data.每页条数, 200)
    assert.equal(out.data.本页条数, 200)
    assert.equal(out.data['下一页 offset'], 200)
  } finally {
    restore()
  }
})

test('默认参数：offset=0、limit=50、sortBy=avgViews（按均播更贴近选人）', async () => {
  const restore = mock(page())
  try {
    const out = await TOOL.execute({ jobId: 'job-1' }, {})
    assert.equal(out.ok, true)
    assert.deepEqual(CALLS[0].args, { jobId: 'job-1', offset: 0, limit: 50, sortBy: 'avgViews' })
  } finally {
    restore()
  }
})

test('没有更多：不给「下一页 offset」，也不催继续翻页', async () => {
  const restore = mock(page({ offset: 120, limit: 20, resultCount: 17, hasMore: false }))
  try {
    const out = await TOOL.execute({ jobId: 'job-1', offset: 120, limit: 20 }, {})
    assert.equal(out.ok, true)
    const d = out.data
    assert.equal(d.还有更多, false)
    assert.equal('下一页 offset' in d, false, '已经取全就不该再给下一页')
    assert.match(d.下一步, /结果齐了/)
    assert.equal(/继续取|下一页/.test(d.下一步), false, '不许催一个不存在的下一页')
  } finally {
    restore()
  }
})

test('worker 报错（任务不存在）：ok=false，错误类型原样带出', async () => {
  const restore = mock(() => {
    const err = new Error('没读到这个任务（任务编号可能不对，或服务端暂时读不到）')
    err.kind = 'job_not_found'
    err.detail = { kind: 'job_not_found', 建议: ['核对 jobId 后重试'] }
    throw err
  })
  try {
    const out = await TOOL.execute({ jobId: 'job-nope' }, {})
    assert.equal(out.ok, false)
    assert.equal(out.error.kind, 'job_not_found')
    assert.match(out.error.message, /没读到这个任务/)
  } finally {
    restore()
  }
})

test('工具描述与参数契约：写明翻页取全量、不要只看第一页、默认按均播排', () => {
  const text = String(TOOL.description || '')
  assert.match(text, /翻页/)
  assert.match(text, /不要只看第一页就下结论/)
  assert.match(text, /默认按均播排/)
  assert.deepEqual(Object.keys(PROPS).sort(), ['jobId', 'limit', 'offset', 'sortBy'])
  assert.deepEqual(PROPS.sortBy.enum, ['subscribers', 'avgViews', 'engagement'])
  assert.equal((TOOL.parameters.required || []).join(','), 'jobId')
})
