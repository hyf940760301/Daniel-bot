/**
 * 回归测试 · 大池子检索（targetCount ＋ daniel_pool）＋ 二筛吃池子
 *
 * 要守住的事（对应本次改造的验收面）：
 *   ① `targetCount` 默认 100、上限 500，「目标／已取回／还差多少」算得对；
 *   ② 任务完成但还差人时，补搜建议给的是**可执行参数**（换词＋放宽门槛＋可直接调用的入参），
 *      不是"建议扩大检索"这类空话；且只建议下一轮，不自动重搜；
 *   ③ pool append **幂等**（同 jobId 二次追加不重复）、按频道编号去重并保留最早来源；
 *   ④ pool read 的分页与排序跟 research_results 同口径（缺失值排最后）；
 *   ⑤ screen 吃池子与吃 handles 的结果完全一致；
 *   ⑥ 写操作**没确认就不落盘**（append／dedupe 的第一步只出计划）。
 *
 * 跑法：node --test tests/pool-and-target.test.mjs
 *
 * 落点隔离：所有写操作都指向 `tests/.tmp-pool-*`（用例结束删掉），
 * 不碰真实数据落点、不联网（worker 全部用 `__setWorkerForTests` 换掉）。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, __setWorkerForTests } from '../lib/index.js'
import { __clearJobMetaForTests } from '../lib/pool.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = mkdtempSync(join(HERE, '.tmp-pool-'))
const POOLS = join(ROOT, 'pools')

after(() => { rmSync(ROOT, { recursive: true, force: true }) })

function registerTools () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { danielHome: ROOT, python: 'python3', timeoutMs: 5000, trace: 'off' })
  return Object.fromEntries(got.map((t) => [t.name, t]))
}

const TOOLS = registerTools()
const POOL = TOOLS.daniel_pool
const SCREEN = TOOLS.daniel_kol_screen
assert.ok(POOL, 'daniel_pool 没注册上')
assert.ok(SCREEN, 'daniel_kol_screen 没注册上')

/* ── worker 假实现：不同用例换 handler，断言"发生了什么" ── */
let HANDLER = null
__setWorkerForTests((op, args) => {
  if (!HANDLER) throw new Error(`这次没有配置 worker handler，却调了 ${op}`)
  return HANDLER(op, args)
})
function useHandler (fn) { HANDLER = fn }

/** 一次检索任务的完整结果（字段与 worker `_result_brief` 同源）。 */
const JOB_ROWS = {
  'job-A': [
    { 红人: 'Alpha Tech', 频道编号: 'UC-A', 订阅数: 120000, 国家: 'US', 均播: 30000, 互动率: 0.041, 品类: 'Tech', 体量档: '中' },
    { 红人: 'Beta Reviews', 频道编号: 'UC-B', 订阅数: 80000, 国家: 'CA', 均播: 12000, 互动率: 0.035, 品类: 'Tech', 体量档: '小' },
    { 红人: 'Gamma Gadgets', 频道编号: 'UC-C', 订阅数: 450000, 国家: 'GB', 均播: 90000, 互动率: 0.052, 品类: 'Tech', 体量档: '大' },
    { 红人: 'Delta Daily', 频道编号: 'UC-D', 订阅数: null, 国家: 'US', 均播: 7000, 互动率: null, 品类: 'Lifestyle' },
    { 红人: 'Epsilon Lab', 频道编号: 'UC-E', 订阅数: 25000, 国家: 'AU', 均播: 5000, 互动率: 0.02, 品类: 'Tech', 体量档: '小' },
  ],
  'job-B': [
    { 红人: 'Alpha Tech', 频道编号: 'UC-A', 订阅数: 121000, 国家: 'US', 均播: 31000, 互动率: 0.042, 品类: 'Tech' },
    { 红人: 'Zeta Vision', 频道编号: 'UC-Z', 订阅数: 60000, 国家: 'US', 均播: 15000, 互动率: 0.03, 品类: 'Tech' },
    { 红人: 'Eta Audio', 频道编号: 'UC-H', 订阅数: 32000, 国家: 'DE', 均播: 8000, 互动率: 0.025, 品类: 'Audio' },
  ],
}

/** research_results 的分页（与 worker 同口径：limit 上限 50、hasMore）。 */
function resultsReply (jobId, args) {
  const all = JOB_ROWS[jobId] || []
  let offset = Number(args && args.offset)
  if (!Number.isFinite(offset) || offset < 0) offset = 0
  let limit = Number(args && args.limit)
  if (!Number.isFinite(limit) || limit <= 0) limit = 50
  limit = Math.min(50, limit)
  const page = all.slice(offset, offset + limit)
  return {
    jobId,
    status: 'done',
    offset,
    limit,
    sortBy: 'subscribers',
    resultCount: page.length,
    totalResults: all.length,
    hasMore: offset + page.length < all.length,
    results: page,
    resultsTruncated: offset + page.length < all.length,
  }
}

/** 默认 handler：能出计划／提交／查状态／翻结果／取档案；单个用例按需覆盖。 */
function defaultHandler (over = {}) {
  const brandName = over.brandName || 'Halliday'
  const planReply = over.plan || {
    query: over.query || 'AI glasses review',
    queryChars: 17,
    maxQueryChars: 501,
    brand: { id: 3690002, name: brandName, category: 'AR Glasses', competitors: [{ name: 'X' }] },
  }
  return (op, args) => {
    if (op === 'research_plan') return planReply
    if (op === 'research_submit') {
      return over.submit ? over.submit(op, args) : {
        channel: 'deep',
        jobId: over.jobId || 'job-submit-1',
        query: planReply.query,
        brand: { id: 3690002, name: brandName },
        status: 'queued',
        results: [],
      }
    }
    if (op === 'open_submit') return over.openSubmit || {
      channel: 'open', jobId: over.jobId || 'job-open-1', topic: (args && args.topic) || 'AI glasses travel',
      brand: { id: 3690002, name: brandName },
      autoSelections: { scenarios: ['商务出行'] }, autoSource: '按主题扩写自动全选', defaults: [], status: 'queued', results: [],
    }
    if (op === 'research_results') return resultsReply(String(args.jobId), args)
    if (op === 'research_status') {
      return over.status ? over.status(op, args) : {
        jobId: args.jobId, status: 'done', progressCompleted: 10, progressTotal: 10,
        totalResults: 10, resultCount: 0, results: [], hasMore: false,
      }
    }
    if (op === 'kol_profile') {
      if (over.profile) return over.profile(op, args)
      throw new Error(`测试没给 ${args.handle} 造档案`)
    }
    throw new Error(`意外的 op: ${op}`)
  }
}

/** 先出计划、再提交（两段式；提交会写目标账本）。 */
async function planAndCommitDeep (args) {
  const plan = await TOOLS.daniel_deep_research.execute(args, {})
  assert.equal(plan.ok, true, JSON.stringify(plan))
  assert.ok(plan.data.planId)
  const commit = await TOOLS.daniel_deep_research_commit.execute({ planId: plan.data.planId }, {})
  assert.equal(commit.ok, true, JSON.stringify(commit))
  return { plan, commit }
}

async function planAndCommitOpen (args) {
  const plan = await TOOLS.daniel_open_research.execute(args, {})
  assert.equal(plan.ok, true, JSON.stringify(plan))
  const commit = await TOOLS.daniel_open_research_commit.execute({ planId: plan.data.planId }, {})
  assert.equal(commit.ok, true, JSON.stringify(commit))
  return { plan, commit }
}

/** 池子文件路径（文件名与 lib/pool.js 的 key 规则一致：业务名直出）。 */
function poolPath (brand) { return join(POOLS, `${brand}.json`) }

function readPoolJson (brand) {
  return JSON.parse(readFileSync(poolPath(brand), 'utf8'))
}

/* ══════════════════════════════════════════════════════════════════
 * ① targetCount：默认／上限／还差多少
 * ══════════════════════════════════════════════════════════════════ */

test('① targetCount 默认 100、上限 500、非法值拒绝；「目标／已取回／还差多少」按任务实际结果算', async () => {
  __clearJobMetaForTests()
  useHandler(defaultHandler({ jobId: 'job-target-1' }))

  const dflt = await TOOLS.daniel_deep_research.execute({ brand: 'TargetBrand', query: 'AI glasses review' }, {})
  assert.equal(dflt.ok, true, JSON.stringify(dflt))
  assert.equal(dflt.data['目标条数'], 100, '不传 targetCount 默认 100')
  assert.deepEqual(dflt.data['目标进度'], { 目标条数: 100, 已取回: 0, 还差多少: 100, 是否达标: false })

  const capped = await TOOLS.daniel_deep_research.execute({ brand: 'TargetBrand', query: 'AI glasses review', targetCount: 9999 }, {})
  assert.equal(capped.data['目标条数'], 500, '超过上限按 500 计')
  assert.match(capped.data['目标说明'], /上限 500/)

  const small = await TOOLS.daniel_deep_research.execute({ brand: 'TargetBrand', query: 'AI glasses review', targetCount: 120 }, {})
  assert.equal(small.data['目标条数'], 120)

  const bad = await TOOLS.daniel_deep_research.execute({ brand: 'TargetBrand', query: 'AI glasses review', targetCount: 0 }, {})
  assert.equal(bad.ok, false)
  assert.equal(bad.error.kind, 'usage')
  assert.match(bad.error.message, /targetCount 必须是正整数/)

  // 提交 120 人的任务：目标记进账本，提交返回「还差 120」
  const commit = await TOOLS.daniel_deep_research_commit.execute({ planId: small.data.planId }, {})
  assert.equal(commit.ok, true, JSON.stringify(commit))
  assert.equal(commit.data['目标条数'], 120)
  assert.equal(commit.data['jobId'], 'job-target-1')

  // 任务完成但只回来 37 人 → 已取回 37、还差 83（不把"没取完的页"算成已取回）
  useHandler((op, args) => {
    if (op === 'research_status') {
      return {
        jobId: args.jobId, status: 'done', progressCompleted: 37, progressTotal: 37,
        foundCount: 37, totalResults: 37, resultCount: 2, hasMore: true, sortBy: 'subscribers',
        keywords: ['AI glasses review'],
        results: [
          { 红人: 'A', 频道编号: 'UC-1', 订阅数: 1, 国家: 'US', 均播: 2, 互动率: 0.1, 品类: 'Tech' },
          { 红人: 'B', 频道编号: 'UC-2', 订阅数: 3, 国家: 'CA', 均播: 4, 互动率: 0.2, 品类: 'Tech' },
        ],
      }
    }
    if (op === 'research_results') {
      return {
        jobId: args.jobId, status: 'done', offset: 0, limit: 20, sortBy: 'avgViews',
        resultCount: 2, totalResults: 37, hasMore: true, resultsTruncated: true,
        results: [{ 红人: 'A', 订阅数: 1, 国家: 'US', 均播: 2, 互动率: 0.1, 品类: 'Tech' }],
      }
    }
    throw new Error(`意外的 op: ${op}`)
  })

  const status = await TOOLS.daniel_research_status.execute({ jobId: 'job-target-1' }, {})
  assert.equal(status.ok, true, JSON.stringify(status))
  assert.equal(status.data['目标条数'], 120)
  assert.equal(status.data['已取回'], 37)
  assert.equal(status.data['还差多少'], 83)
  assert.equal(status.data['是否达标'], false)
  assert.ok(status.data['补搜建议'], '完成且差人时必须给补搜建议')

  const page = await TOOLS.daniel_research_results.execute({ jobId: 'job-target-1' }, {})
  assert.equal(page.data['目标条数'], 120)
  assert.equal(page.data['已取回'], 37)
  assert.equal(page.data['还差多少'], 83)

  // 没有本机目标记录的任务：目标按默认 100，差多少照算；给不出可执行参数就明说原因
  const unknown = await TOOLS.daniel_research_status.execute({ jobId: 'job-unknown-target' }, {})
  assert.equal(unknown.data['目标条数'], 100)
  assert.equal(unknown.data['还差多少'], 63)
  assert.equal(unknown.data['补搜建议'], undefined)
  assert.match(unknown.data['补搜说明'], /没有本机的目标／检索式记录|没有本机记录/)

  // 达标后不给补搜建议
  useHandler((op, args) => {
    if (op === 'research_status') {
      return { jobId: args.jobId, status: 'done', totalResults: 130, resultCount: 1, hasMore: true, results: [{ 红人: 'A' }] }
    }
    throw new Error(`意外的 op: ${op}`)
  })
  const met = await TOOLS.daniel_research_status.execute({ jobId: 'job-target-1' }, {})
  assert.equal(met.data['还差多少'], 0)
  assert.equal(met.data['是否达标'], true)
  assert.equal(met.data['补搜建议'], undefined)
  assert.match(met.data['下一步'], /目标已达成/)
})

/* ══════════════════════════════════════════════════════════════════
 * ② 补搜建议：给的是可执行参数，不是空话
 * ══════════════════════════════════════════════════════════════════ */

test('② 补搜建议给出换词／放宽门槛／可直接调用的参数；只建议下一轮、不自动重搜', async () => {
  __clearJobMetaForTests()
  useHandler(defaultHandler({ jobId: 'job-refill-1', brandName: 'RefillBrand' }))
  await planAndCommitDeep({
    brand: 'RefillBrand',
    query: 'AI glasses review',
    country: 'US',
    min_subscribers: 10000,
    max_subscribers: 300000,
    targetCount: 80,
  })

  useHandler((op, args) => {
    if (op === 'research_status') {
      return {
        jobId: args.jobId, status: 'done', progressCompleted: 30, progressTotal: 200,
        foundCount: 30, totalResults: 30, resultCount: 2, hasMore: false, sortBy: 'subscribers',
        keywords: ['AI glasses review'],
        results: [{ 红人: 'A', 频道编号: 'UC-1' }, { 红人: 'B', 频道编号: 'UC-2' }],
      }
    }
    if (op === 'research_results') {
      return {
        jobId: args.jobId, status: 'done', offset: 0, limit: 20, sortBy: 'avgViews',
        resultCount: 2, totalResults: 30, hasMore: false, resultsTruncated: false,
        results: [{ 红人: 'A' }, { 红人: 'B' }],
      }
    }
    throw new Error(`意外的 op: ${op}`)
  })

  const out = await TOOLS.daniel_research_results.execute({ jobId: 'job-refill-1' }, {})
  assert.equal(out.ok, true, JSON.stringify(out))
  const s = out.data['补搜建议']
  assert.ok(s, '完成且差人必须有补搜建议')
  assert.equal(out.data['已取回'], 30)
  assert.equal(out.data['还差多少'], 50)

  // 可执行：工具名 + 入参齐全，参数能直接传给出计划工具
  assert.equal(s['工具'], 'daniel_deep_research')
  assert.equal(s['参数']['brand'], 'RefillBrand')
  assert.ok(String(s['参数']['query']).trim(), '参数里必须有检索式')
  assert.notEqual(s['参数']['query'], 'AI glasses review', '换词后检索式必须和原来不同')
  assert.equal(s['参数']['targetCount'], 80)
  assert.equal(s['参数']['min_subscribers'], 5000, '订阅数下限砍半')
  assert.equal(s['参数']['max_subscribers'], 450000, '订阅数上限放宽一半')
  assert.match(String(s['参数']['country']), /^US,/, '市场在 US 基础上加同语种市场')

  // 换词：给出原式、建议式、备选与依据
  assert.equal(s['换词']['原检索式'], 'AI glasses review')
  assert.equal(s['换词']['建议检索式'], s['参数']['query'])
  assert.ok(Array.isArray(s['换词']['备选检索式']) && s['换词']['备选检索式'].length >= 1)
  assert.ok(String(s['换词']['依据']).length > 10)

  // 放宽：逐条写「哪一项、现在、建议、理由」，一条都不是空话
  assert.ok(Array.isArray(s['放宽']) && s['放宽'].length >= 3, `放宽条目不足：${JSON.stringify(s['放宽'])}`)
  for (const r of s['放宽']) {
    assert.ok(String(r['项']).trim())
    assert.ok(String(r['现在']).trim())
    assert.ok(String(r['建议']).trim())
    assert.ok(String(r['理由']).trim())
  }
  assert.equal(s['放宽'].find((r) => r['项'] === '订阅数下限')['建议'], '5,000')

  // 只建议下一轮：话术里明确不自动重搜、下一轮仍要先出计划
  assert.match(s['轮次'], /下一轮/)
  assert.match(s['提醒'], /不会自己循环|不会自动|先出计划/)
  assert.match(out.data['下一步'], /不要自己直接提交/)

  // open 通道：参数用 topic／minSubscribers，同样可执行
  __clearJobMetaForTests()
  useHandler(defaultHandler({ jobId: 'job-refill-open' }))
  await planAndCommitOpen({ brand: 'Halliday', topic: 'AI glasses travel', country: 'US', minSubscribers: 8000, targetCount: 60 })
  useHandler((op, args) => {
    if (op === 'research_status') {
      return { jobId: args.jobId, status: 'done', totalResults: 20, resultCount: 1, hasMore: false, results: [{ 红人: 'A' }] }
    }
    throw new Error(`意外的 op: ${op}`)
  })
  const openOut = await TOOLS.daniel_research_status.execute({ jobId: 'job-refill-open' }, {})
  const os = openOut.data['补搜建议']
  assert.equal(os['工具'], 'daniel_open_research')
  assert.equal(os['参数']['topic'], os['换词']['建议检索式'])
  assert.equal(os['参数']['brand'], 'Halliday')
  assert.equal(os['参数']['minSubscribers'], 4000)
  assert.equal(os['参数']['targetCount'], 60)
})

/* ══════════════════════════════════════════════════════════════════
 * ③ pool append：未确认不落盘、同 jobId 幂等、按频道编号去重
 * ══════════════════════════════════════════════════════════════════ */

test('③ pool append 第一步只出计划（不落盘）；确认后写入并回读；同 jobId 二次追加幂等', async () => {
  __clearJobMetaForTests()
  useHandler(defaultHandler())
  const BRAND = 'PoolIdemBrand'

  const plan = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-A' }, {})
  assert.equal(plan.ok, true, JSON.stringify(plan))
  assert.equal(plan.exitCode, 3, '第一步必须返回「待确认」')
  assert.ok(plan.data.planId)
  assert.equal(plan.data['计划']['将新增'], 5)
  assert.equal(plan.data['计划']['重复跳过'], 0)
  assert.equal(plan.data['计划']['池子现有'], 0)
  assert.equal(plan.data['计划']['追加后'], 5)
  assert.match(plan.data['影响']['本次是否落盘'], /没有/)
  assert.equal(existsSync(poolPath(BRAND)), false, '没确认前不许落盘')

  const commit = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-A', planId: plan.data.planId }, {})
  assert.equal(commit.ok, true, JSON.stringify(commit))
  assert.equal(commit.exitCode, 0)
  assert.equal(commit.data['池子人数'], 5)
  assert.equal(commit.data['本轮新增'], 5)
  assert.equal(commit.data['重复跳过'], 0)
  assert.equal(commit.data['回读']['已落盘'], true)
  assert.equal(commit.data['回读']['池子人数'], 5)
  assert.equal(readPoolJson(BRAND)['人数'], 5)

  // 同一份计划只能执行一次
  const replay = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-A', planId: plan.data.planId }, {})
  assert.equal(replay.ok, false)
  assert.equal(replay.error.kind, 'plan_used')

  const before = readFileSync(poolPath(BRAND), 'utf8')
  const again = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-A' }, {})
  assert.equal(again.ok, true, JSON.stringify(again))
  assert.equal(again.exitCode, 0)
  assert.equal(again.data['本轮新增'], 0, '同 jobId 二次追加不重复')
  assert.equal(again.data['重复跳过'], 5)
  assert.equal(again.data['已追加过'], true)
  assert.equal(readFileSync(poolPath(BRAND), 'utf8'), before, '幂等命中时文件一个字节都不该变')

  // 第二个任务：重叠的频道按编号跳过，只补新人；重叠那条的来源保留最早一次（job-A）
  const planB = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-B' }, {})
  assert.equal(planB.exitCode, 3)
  assert.equal(planB.data['计划']['将新增'], 2)
  assert.equal(planB.data['计划']['重复跳过'], 1)
  const commitB = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-B', planId: planB.data.planId }, {})
  assert.equal(commitB.ok, true, JSON.stringify(commitB))
  assert.equal(commitB.data['池子人数'], 7)
  assert.equal(commitB.data['本轮新增'], 2)

  const pool = readPoolJson(BRAND)
  const alpha = pool['人员'].find((e) => e['频道编号'] === 'UC-A')
  assert.equal(alpha['来源'], 'job-A', '重复频道保留最早一次来源')
  assert.equal(pool['人员'].length, 7)

  // 只写池子目录：ROOT 下一层只有 pools，池子文件名就是品牌名
  assert.equal(existsSync(poolPath(BRAND)), true)
  assert.deepEqual(Object.keys(readPoolJson(BRAND)).includes('人员'), true)

  // 读池子：人数／本轮新增／重复跳过（最近一次追加）可核对
  const read = await POOL.execute({ action: 'read', brand: BRAND }, {})
  assert.equal(read.ok, true, JSON.stringify(read))
  assert.equal(read.data['池子人数'], 7)
  assert.equal(read.data['本轮新增'], 2)
  assert.equal(read.data['重复跳过'], 1)
  assert.equal(read.data['最近追加']['jobId'], 'job-B')
  assert.equal(read.data['结果'].length, 7)
})

/* ══════════════════════════════════════════════════════════════════
 * ④ pool read：分页与排序（与 research_results 同口径，缺失排最后）
 * ══════════════════════════════════════════════════════════════════ */

test('④ pool read 支持 offset／limit／sortBy；排序对全量生效、缺失值排最后、limit 上限 200', async () => {
  const BRAND = 'PoolReadBrand'
  mkdirSync(POOLS, { recursive: true })
  const pool = {
    版本: 1,
    品牌: BRAND,
    创建时间: '2026-11-01T00:00:00.000Z',
    更新时间: '2026-11-20T00:00:00.000Z',
    已追加任务: ['job-read'],
    最近追加: { jobId: 'job-read', 新增: 4, 重复跳过: 2, 时间: '2026-11-20T00:00:00.000Z' },
    人数: 4,
    人员: [
      { 红人: 'LowSubs', 频道编号: 'UC-1', 订阅数: 100, 国家: 'US', 均播: 500, 互动率: 0.01, 档案标识: '@low' },
      { 红人: 'HighSubs', 频道编号: 'UC-2', 订阅数: 300, 国家: 'CA', 均播: 100, 互动率: 0.02, 档案标识: '@high' },
      { 红人: 'TopViews', 频道编号: 'UC-3', 均播: 5000, 国家: 'GB', 互动率: 0.03, 档案标识: '@views' },
      { 红人: 'MidSubs', 频道编号: 'UC-4', 订阅数: 200, 国家: 'AU', 互动率: 0.04, 档案标识: '@mid' },
    ],
  }
  writeFileSync(poolPath(BRAND), JSON.stringify(pool, null, 2))

  const p1 = await POOL.execute({ action: 'read', brand: BRAND, sortBy: 'avgViews', offset: 0, limit: 2 }, {})
  assert.equal(p1.ok, true, JSON.stringify(p1))
  assert.deepEqual(p1.data['结果'].map((r) => r['红人']), ['TopViews', 'LowSubs'])
  assert.equal(p1.data['本页人数'], 2)
  assert.equal(p1.data['还有更多'], true)
  assert.equal(p1.data['下一页 offset'], 2)
  assert.equal(p1.data['本轮新增'], 4)
  assert.equal(p1.data['重复跳过'], 2)
  assert.equal(p1.data['结果'][0]['订阅数'], '未取到', '缺数据不补 0，显示未取到')

  const p2 = await POOL.execute({ action: 'read', brand: BRAND, sortBy: 'avgViews', offset: 2, limit: 2 }, {})
  assert.deepEqual(p2.data['结果'].map((r) => r['红人']), ['HighSubs', 'MidSubs'], '缺失均播排最后')
  assert.equal(p2.data['还有更多'], false)

  const bySubs = await POOL.execute({ action: 'read', brand: BRAND, sortBy: 'subscribers', limit: 50 }, {})
  assert.deepEqual(bySubs.data['结果'].map((r) => r['红人']), ['HighSubs', 'MidSubs', 'LowSubs', 'TopViews'])

  const clamped = await POOL.execute({ action: 'read', brand: BRAND, limit: 999 }, {})
  assert.equal(clamped.data['每页条数'], 200, 'limit 上限 200，与 SEO 明细分页一致')
  assert.equal(clamped.data['本页人数'], 4)

  // 排序对全量生效：第 0 页拿到的是全池最大的均播
  assert.equal(p1.data['结果'][0]['均播'], 5000)
})

/* ══════════════════════════════════════════════════════════════════
 * ⑤ dedupe：按频道 id 去重、保留最早来源；未确认不落盘
 * ══════════════════════════════════════════════════════════════════ */

test('⑤ dedupe 按频道编号去重、保留最早一次来源；第一步只出计划、确认后才写', async () => {
  const BRAND = 'PoolDedupeBrand'
  mkdirSync(POOLS, { recursive: true })
  const pool = {
    版本: 1,
    品牌: BRAND,
    已追加任务: ['job-old', 'job-new'],
    人数: 4,
    人员: [
      { 红人: 'Keep最早', 频道编号: 'UC-X', 订阅数: 1000, 来源: 'job-old', 入池时间: '2026-01-01T00:00:00.000Z', 档案标识: '@x' },
      { 红人: 'KeepY', 频道编号: 'UC-Y', 订阅数: 2000, 来源: 'job-old', 入池时间: '2026-01-01T00:00:01.000Z', 档案标识: '@y' },
      { 红人: 'DupLater', 频道编号: 'UC-X', 订阅数: 9999, 来源: 'job-new', 入池时间: '2026-02-01T00:00:00.000Z', 档案标识: '@x2' },
      { 红人: 'NoIdOne', 覆盖率: 1 },
    ],
  }
  writeFileSync(poolPath(BRAND), JSON.stringify(pool, null, 2))
  const before = readFileSync(poolPath(BRAND), 'utf8')

  const plan = await POOL.execute({ action: 'dedupe', brand: BRAND }, {})
  assert.equal(plan.ok, true, JSON.stringify(plan))
  assert.equal(plan.exitCode, 3)
  assert.equal(plan.data['计划']['将移除'], 1)
  assert.equal(plan.data['计划']['去重后'], 3)
  assert.equal(plan.data['计划']['无频道编号'], 1)
  assert.match(plan.data['计划']['保留口径'], /最早一次来源/)
  assert.equal(readFileSync(poolPath(BRAND), 'utf8'), before, '没确认前不许改文件')

  const commit = await POOL.execute({ action: 'dedupe', brand: BRAND, planId: plan.data.planId }, {})
  assert.equal(commit.ok, true, JSON.stringify(commit))
  assert.equal(commit.data['移除'], 1)
  assert.equal(commit.data['池子人数'], 3)
  assert.equal(commit.data['回读']['已落盘'], true)

  const after = readPoolJson(BRAND)
  assert.equal(after['人数'], 3)
  const x = after['人员'].find((e) => e['频道编号'] === 'UC-X')
  assert.equal(x['红人'], 'Keep最早', '保留最早那条记录（不是后来的覆盖）')
  assert.equal(x['来源'], 'job-old')
  assert.equal(after['人员'].some((e) => e['红人'] === 'NoIdOne'), true, '没有频道编号的条目不猜、保留')

  // 没有重复时：直接返回 0，不给计划、也不改文件
  const clean = await POOL.execute({ action: 'dedupe', brand: BRAND }, {})
  assert.equal(clean.exitCode, 0)
  assert.equal(clean.data['移除'], 0)
  assert.equal(clean.data['planId'], undefined)
})

/* ══════════════════════════════════════════════════════════════════
 * ⑥ screen 吃池子 == 吃 handles
 * ══════════════════════════════════════════════════════════════════ */

/** 造一份 `kol_profile` 原始载荷（与 kol-screen 测试同一形态）。 */
function profilePayload ({ title, subs = 200000, country = 'US', longViews = 50000, shortViews = 40000, male = 0.62, top1 = 'US' } = {}) {
  const now = Date.now()
  const videos = [
    { title: 'long', views: longViews, likes: 100, comments: 10, publishTime: new Date(now - 86400000).toISOString(), contentType: 'VIDEO_ON_DEMAND' },
    { title: 'short', views: shortViews, likes: 50, comments: 5, publishTime: new Date(now - 86400000).toISOString(), contentType: 'SHORTS' },
  ]
  const locations = { [top1]: 0.5 }
  if (top1 !== 'US') locations.US = 0.2
  return {
    seconds: 0.1,
    raw: {
      detail: { title, channelId: `UC-${title}`, subscriberCount: subs, country, viewCount: 9000000, videoCount: 280 },
      videos,
      videosAll: videos,
      insight: { audience: { genderDistribution: { male, female: Number((1 - male).toFixed(2)), userSpecified: 0 }, locationDistribution: locations } },
      insightStatus: 'ok',
    },
  }
}

test('⑥ daniel_kol_screen 吃池子与吃 handles 结果完全一致；池子为空／两处都给时明确拒绝', async () => {
  const BRAND = 'PoolScreenBrand'
  mkdirSync(POOLS, { recursive: true })
  const entries = [
    { 红人: 'Alpha', 频道编号: 'UC-A', 档案标识: '@alpha', 来源: 'job-1' },
    { 红人: 'Beta', 频道编号: 'UC-B', 档案标识: '@beta', 来源: 'job-1' },
    { 红人: 'Gamma', 频道编号: 'UC-C', 档案标识: '@gamma', 来源: 'job-2' },
  ]
  writeFileSync(poolPath(BRAND), JSON.stringify({ 版本: 1, 品牌: BRAND, 人数: 3, 人员: entries }, null, 2))

  const profiles = {
    '@alpha': profilePayload({ title: 'Alpha', subs: 120000, longViews: 50000, shortViews: 40000 }),
    '@beta': profilePayload({ title: 'Beta', subs: 8000, longViews: 5000, shortViews: 3000 }),
    '@gamma': profilePayload({ title: 'Gamma', subs: 300000, longViews: 90000, shortViews: 70000, country: 'IN', top1: 'IN', male: 0.4 }),
  }
  const seen = []
  useHandler((op, args) => {
    if (op !== 'kol_profile') throw new Error(`意外的 op: ${op}`)
    seen.push(String(args.handle))
    return profiles[String(args.handle)]
  })

  const rules = { minSubscribers: 10000, minAvgViewsLong: 20000, excludeAudienceTop1: ['IN'], minMaleShare: 0.6 }
  const byHandles = await SCREEN.execute({ handles: ['@alpha', '@beta', '@gamma'], rules }, {})
  assert.equal(byHandles.ok, true, JSON.stringify(byHandles))
  const handlesCalls = seen.slice()
  seen.length = 0

  const byPool = await SCREEN.execute({ pool: BRAND, rules }, {})
  assert.equal(byPool.ok, true, JSON.stringify(byPool))
  assert.deepEqual(seen, ['@alpha', '@beta', '@gamma'], '池子里的档案标识原样传去取档案')
  assert.deepEqual(byPool['逐个'], byHandles['逐个'], '吃池子与吃 handles 的逐人结论必须一致')
  assert.deepEqual(byPool['汇总'], byHandles['汇总'])
  assert.deepEqual(byPool['候选来源'], {
    池子: BRAND,
    池子人数: 3,
    参与筛人: 3,
    说明: '候选来自候选池（按频道编号去重后的全部人）；筛的规则与口径跟直接传 handles 完全一致。',
  })
  assert.equal(handlesCalls.length, 3)

  const both = await SCREEN.execute({ pool: BRAND, handles: ['@alpha'] }, {})
  assert.equal(both.ok, false)
  assert.equal(both.error.kind, 'usage')
  assert.match(both.error.message, /只能给一个/)

  const neither = await SCREEN.execute({ handles: [] }, {})
  assert.equal(neither.ok, false)
  assert.equal(neither.error.kind, 'usage')

  const empty = await SCREEN.execute({ pool: 'NoSuchPoolBrand' }, {})
  assert.equal(empty.ok, false)
  assert.equal(empty.error.kind, 'pool_empty')
  assert.match(empty.error.message, /没有任何候选|还没有人/)

  // 池子超过一次上限时明确拒绝，并给可执行的分批办法（不静默丢人）
  const BIG = 'PoolBigBrand'
  const bigEntries = Array.from({ length: 31 }, (_, i) => ({ 红人: `P${i}`, 频道编号: `UC-P${i}`, 档案标识: `@p${i}` }))
  writeFileSync(poolPath(BIG), JSON.stringify({ 版本: 1, 品牌: BIG, 人数: 31, 人员: bigEntries }, null, 2))
  const tooMany = await SCREEN.execute({ pool: BIG }, {})
  assert.equal(tooMany.ok, false)
  assert.equal(tooMany.error.kind, 'pool_too_many')
  assert.match(tooMany.error.message, /daniel_pool read/)
})

/* ══════════════════════════════════════════════════════════════════
 * ⑦ 落点边界：只写 <数据落点>/pools/<品牌>.json
 * ══════════════════════════════════════════════════════════════════ */

test('⑦ 池子只落在 <数据落点>/pools/ 下；写失败/读坏文件时不静默覆盖', async () => {
  __clearJobMetaForTests()
  useHandler(defaultHandler())
  const BRAND = 'PathBrand'
  const plan = await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-A' }, {})
  assert.equal(plan.exitCode, 3)
  assert.equal(plan.data['计划']['池子落点'], poolPath(BRAND))
  await POOL.execute({ action: 'append', brand: BRAND, jobId: 'job-A', planId: plan.data.planId }, {})
  assert.equal(existsSync(poolPath(BRAND)), true)

  // 坏 JSON：明确报损坏，不当空池子（否则下一次追加会覆盖它）
  const BAD = 'BrokenPoolBrand'
  mkdirSync(POOLS, { recursive: true })
  writeFileSync(poolPath(BAD), '{ not json')
  const badRead = await POOL.execute({ action: 'read', brand: BAD }, {})
  assert.equal(badRead.ok, false)
  assert.equal(badRead.error.kind, 'pool_unreadable')
  assert.match(badRead.error.message, /不是合法 JSON/)
  const badAppend = await POOL.execute({ action: 'append', brand: BAD, jobId: 'job-A' }, {})
  assert.equal(badAppend.ok, false)
  assert.equal(badAppend.error.kind, 'pool_unreadable')
  assert.equal(readFileSync(poolPath(BAD), 'utf8'), '{ not json', '坏文件原样保留，不被覆盖')

  // 品牌名里的路径分隔符被安全化：不许拼出目录外
  const weird = await POOL.execute({ action: 'read', brand: '../escape' }, {})
  assert.equal(weird.ok, true, '路径分隔符按文件名安全化，不报错')
  assert.equal(weird.data['池子人数'], 0)
  assert.equal(existsSync(join(ROOT, 'escape.json')), false, '不许写到 pools 目录之外')
  const weirdPlan = await POOL.execute({ action: 'append', brand: '../escape', jobId: 'job-A' }, {})
  assert.equal(weirdPlan.exitCode, 3)
  const weirdFile = join(POOLS, '__escape.json')
  assert.equal(weirdPlan.data['计划']['池子落点'], weirdFile, '落点必须仍在 pools 目录内（只做文件名安全化）')
  await POOL.execute({ action: 'append', brand: '../escape', jobId: 'job-A', planId: weirdPlan.data.planId }, {})
  assert.equal(existsSync(weirdFile), true)
  assert.equal(existsSync(join(ROOT, 'escape.json')), false)
})
