/**
 * 回归测试 · `daniel_kol_screen`（批量筛人）
 *
 * 为什么要单开一个文件：这个工具的价值不在"取数"（取数与 `daniel_kol_profile` 完全同源），
 * 而在"同一份数据、一次判完一批人"。最容易出的错有四类，断言就按这四类写：
 *   ① 每条规则都真的能筛人（不是摆设）；
 *   ② 缺数据不许当通过（写「未取到」，不补 0、不计入通过）；
 *   ③ 并发不超 6、单人失败不拖累整批；
 *   ④ 汇总的每个数都能从 `逐个` 复算出来（两张表不许对不上）。
 *
 * 跑法：node --test tests/kol-screen.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, __setWorkerForTests } from '../lib/index.js'

function registerTools () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { python: 'python3', timeoutMs: 5000, trace: 'off' })
  return Object.fromEntries(got.map((t) => [t.name, t]))
}

const TOOLS = registerTools()
const TOOL = TOOLS.daniel_kol_screen
assert.ok(TOOL, 'daniel_kol_screen 没注册上')
const PROPS = (TOOL.parameters && TOOL.parameters.properties) || {}

/** 造一份 `kol_profile` 原始载荷（与 worker 返回同形状；表现块由视频列表现算）。 */
function profilePayload ({
  title = 'Test Channel',
  subs = 200000,
  country = 'US',
  longViews = 5000,
  shortViews = 4000,
  longCount = 1,
  shortCount = 1,
  male = 0.62,
  top1 = 'US',
  top1Share = 0.5,
} = {}) {
  const now = Date.now()
  const videos = []
  for (let i = 0; i < longCount; i += 1) {
    videos.push({
      title: `long ${i}`, views: longViews, likes: 100, comments: 10,
      publishTime: new Date(now - 86400000).toISOString(), contentType: 'VIDEO_ON_DEMAND',
    })
  }
  for (let i = 0; i < shortCount; i += 1) {
    videos.push({
      title: `short ${i}`, views: shortViews, likes: 50, comments: 5,
      publishTime: new Date(now - 86400000).toISOString(), contentType: 'SHORTS',
    })
  }
  const locations = {}
  locations[top1] = top1Share
  // 补一个低于 Top1 的市场，保证排序稳定（Top1 就是传进来的那个）
  if (top1 !== 'US') locations.US = Math.max(0, top1Share - 0.1)
  return {
    seconds: 0.1,
    raw: {
      detail: {
        title, channelId: `UC-${title}`, subscriberCount: subs, country,
        viewCount: 9000000, videoCount: 280,
      },
      videos,
      videosAll: videos,
      insight: {
        audience: {
          genderDistribution: { male, female: Number((1 - male).toFixed(2)), userSpecified: 0 },
          locationDistribution: locations,
        },
      },
      insightStatus: 'ok',
    },
  }
}

/** 按 handle 返回不同档案；`bad` 里的 handle 让取数失败。 */
function mockProfiles (byHandle, { bad = [], delayMs = 0, onActive } = {}) {
  let active = 0
  let maxActive = 0
  __setWorkerForTests(async (op, args) => {
    if (op !== 'kol_profile') throw new Error(`意外的 op: ${op}`)
    const handle = String(args.handle)
    if (delayMs) {
      active += 1
      maxActive = Math.max(maxActive, active)
      if (onActive) onActive({ active, maxActive })
      await new Promise((r) => setTimeout(r, delayMs))
      active -= 1
    }
    if (bad.includes(handle)) throw new Error('upstream timeout')
    const payload = byHandle[handle]
    if (!payload) throw new Error(`测试没给 ${handle} 造档案`)
    return payload
  })
  return () => maxActive
}

const BASE_RULES = {
  minSubscribers: 10000,
  maxSubscribers: 600000,
  countries: ['US', 'CA', 'GB'],
  minAvgViewsLong: 3000,
  minAvgViewsShort: 3000,
  excludeAudienceTop1: ['IN'],
  minMaleShare: 0.6,
}

test('① 七条规则逐条都能筛人（每条单独验一次：该过的过、该卡的卡在正确那条）', async () => {
  const cases = [
    { name: '订阅数下限', rules: { minSubscribers: 10000 }, over: { subs: 5000 }, expect: /^订阅数 5,000 < 10,000$/ },
    { name: '订阅数上限', rules: { maxSubscribers: 600000 }, over: { subs: 700000 }, expect: /^订阅数 700,000 > 600,000$/ },
    { name: '市场', rules: { countries: ['US', 'CA', 'GB'] }, over: { country: 'DE' }, expect: /^市场 德国 不在 US\/CA\/GB$/ },
    { name: '长视频均播', rules: { minAvgViewsLong: 3000 }, over: { longViews: 2000 }, expect: /^长均播 2,000 < 3,000$/ },
    { name: '短视频均播', rules: { minAvgViewsShort: 3000 }, over: { shortViews: 900 }, expect: /^短均播 900 < 3,000$/ },
    { name: '排除受众 Top1', rules: { excludeAudienceTop1: ['IN'] }, over: { top1: 'IN', top1Share: 0.6 }, expect: /^受众 Top1 是 印度（在排除名单里）$/ },
    { name: '男性占比下限', rules: { minMaleShare: 0.6 }, over: { male: 0.4 }, expect: /^男性占比 40% < 60%$/ },
  ]

  for (const c of cases) {
    mockProfiles({
      '@pass': profilePayload(),
      '@fail': profilePayload(c.over),
    })
    try {
      const out = await TOOL.execute({ handles: ['@pass', '@fail'], rules: c.rules }, {})
      assert.equal(out.ok, true, `${c.name}: ${JSON.stringify(out)}`)
      const rows = out['逐个']
      assert.equal(rows.length, 2)
      const pass = rows.find((r) => r['红人'] === '@pass')
      const fail = rows.find((r) => r['红人'] === '@fail')
      assert.equal(pass['结论'], '过', `${c.name}：合格的人不许被误筛（${JSON.stringify(pass)}）`)
      assert.equal(fail['结论'], '没过', `${c.name}：不合格的人必须被筛掉`)
      assert.ok(
        fail['卡住'].some((x) => c.expect.test(x)),
        `${c.name}：卡住的话术要对（实际 ${JSON.stringify(fail['卡住'])}）`,
      )
      assert.equal(out['汇总']['总数'], 2)
      assert.equal(out['汇总']['通过'], 1, `${c.name}：通过数`)
      assert.equal(out['汇总']['被筛'], 1, `${c.name}：被筛数`)
    } finally {
      __setWorkerForTests(null)
    }
  }
})

test('② 五条硬条件一起用：一人卡多条时，卡住逐条列、汇总按规则计', async () => {
  mockProfiles({
    '@good': profilePayload(),
    '@bad': profilePayload({ subs: 900000, country: 'DE', longViews: 1200, shortViews: 800, male: 0.3 }),
  })
  try {
    const out = await TOOL.execute({ handles: ['@good', '@bad'], rules: BASE_RULES }, {})
    assert.equal(out.ok, true)
    const bad = out['逐个'].find((r) => r['红人'] === '@bad')
    assert.equal(bad['结论'], '没过')
    assert.ok(bad['卡住'].length >= 4, `卡住要逐条列：${JSON.stringify(bad['卡住'])}`)
    assert.deepEqual(out['规则'], {
      订阅数: '10,000–600,000',
      市场: 'US/CA/GB',
      长视频均播下限: '3,000',
      短视频均播下限: '3,000',
      排除受众Top1: 'IN',
      男性占比下限: '60%',
    })
    assert.equal(out['汇总']['各条淘汰人数']['订阅数'], 1)
    assert.equal(out['汇总']['各条淘汰人数']['市场'], 1)
    assert.equal(out['汇总']['各条淘汰人数']['长均播'], 1)
    assert.equal(out['汇总']['各条淘汰人数']['短均播'], 1)
    assert.equal(out['汇总']['各条淘汰人数']['男性占比'], 1)
    assert.equal(out['汇总']['各条淘汰人数']['受众Top1'], 0, '没被这条筛掉也要给 0，不许缺项')
  } finally {
    __setWorkerForTests(null)
  }
})

test('③ 缺数据不许当通过：写「未取到」、结论「没过·缺数据」、计入缺数据、绝不补 0', async () => {
  // 没有短视频：短均播取不到
  mockProfiles({ '@noshort': profilePayload({ shortCount: 0 }) })
  try {
    const out = await TOOL.execute({
      handles: ['@noshort'],
      rules: { minAvgViewsShort: 3000 },
    }, {})
    assert.equal(out.ok, true)
    const row = out['逐个'][0]
    assert.equal(row['短均播'], '未取到', '缺数据必须写「未取到」，不许写 0')
    assert.equal(row['结论'], '没过·缺数据', '缺数据不许判过')
    assert.ok(row['卡住'].includes('短均播未取到'))
    assert.equal(out['汇总']['通过'], 0)
    assert.equal(out['汇总']['缺数据'], 1)
    assert.equal(out['汇总']['被筛'], 0, '缺数据不计入被规则筛掉的人数')
    assert.match(out['说明'], /缺数据/)

    // 整块表现数据都取不到（视频列表为空、insight 也没 stats）
    mockProfiles({ '@noperf': { raw: { detail: { title: 'No Perf', subscriberCount: 200000, country: 'US' }, videos: [], videosAll: [], insight: {}, insightStatus: 'empty' } } })
    const out2 = await TOOL.execute({ handles: ['@noperf'], rules: { minAvgViewsLong: 3000, minAvgViewsShort: 3000 } }, {})
    const row2 = out2['逐个'][0]
    assert.equal(row2['长均播'], '未取到')
    assert.equal(row2['短均播'], '未取到')
    assert.equal(row2['结论'], '没过·缺数据')
    assert.equal(out2['汇总']['通过'], 0)

    // 同时缺数据又卡规则：仍按「没过·缺数据」报（没验全 ≠ 验完被淘汰），卡住两条都列
    mockProfiles({ '@mixed': profilePayload({ shortCount: 0, male: 0.2 }) })
    const out3 = await TOOL.execute({ handles: ['@mixed'], rules: { minAvgViewsShort: 3000, minMaleShare: 0.6 } }, {})
    const row3 = out3['逐个'][0]
    assert.equal(row3['结论'], '没过·缺数据')
    assert.ok(row3['卡住'].includes('短均播未取到'))
    assert.ok(row3['卡住'].some((x) => /^男性占比/.test(x)), JSON.stringify(row3['卡住']))
    assert.equal(out3['汇总']['缺数据'], 1)
    assert.equal(out3['汇总']['被筛'], 0)
    assert.equal(out3['汇总']['各条淘汰人数']['男性占比'], 1, '缺数据的人也照实记规则卡点')
  } finally {
    __setWorkerForTests(null)
  }
})

test('④ 没设规则时不筛人：只取数，结论按数据齐不齐给（不硬造淘汰）', async () => {
  mockProfiles({ '@a': profilePayload(), '@b': profilePayload({ subs: 1, country: 'ZZ' }) })
  try {
    const out = await TOOL.execute({ handles: ['@a', '@b'] }, {})
    assert.equal(out.ok, true)
    assert.deepEqual(out['规则'], {})
    assert.equal(out['汇总']['通过'], 2, '没设规则就不许筛人')
    assert.equal(out['汇总']['被筛'], 0)
    assert.match(out['说明'], /没设筛选规则/)
  } finally {
    __setWorkerForTests(null)
  }
})

test('⑤ 并发上限 6：30 个人同时进来，同时在跑的绝不超过 6 个', async () => {
  const handles = Array.from({ length: 30 }, (_, i) => `@u${i}`)
  const byHandle = Object.fromEntries(handles.map((h) => [h, profilePayload({ title: h })]))
  const peakOf = mockProfiles(byHandle, { delayMs: 12 })
  try {
    const out = await TOOL.execute({ handles, rules: BASE_RULES }, {})
    assert.equal(out.ok, true, JSON.stringify(out).slice(0, 400))
    assert.equal(out['汇总']['总数'], 30)
    assert.equal(out['汇总']['通过'], 30)
    // mock 里记录了真实并发峰值
    const maxActive = peakOf()
    assert.ok(maxActive > 1, `并发应该真的发生（峰值 ${maxActive}）`)
    assert.ok(maxActive <= 6, `并发峰值应为 ≤6，实际 ${maxActive}`)
  } finally {
    __setWorkerForTests(null)
  }
})

test('⑥ 一个人取数失败不影响其余：只标他自己，其余照常判', async () => {
  mockProfiles({
    '@ok1': profilePayload(),
    '@ok2': profilePayload({ subs: 800000 }),
    '@bad': profilePayload(),
  }, { bad: ['@bad'] })
  try {
    const out = await TOOL.execute({ handles: ['@bad', '@ok1', '@ok2'], rules: { maxSubscribers: 600000 } }, {})
    assert.equal(out.ok, true)
    assert.equal(out['逐个'].length, 3, '失败的人也要占一行')
    const failed = out['逐个'].find((r) => r['红人'] === '@bad')
    assert.equal(failed['结论'], '取数失败')
    assert.match(failed['卡住'][0], /取数失败/)
    assert.equal(out['逐个'].find((r) => r['红人'] === '@ok1')['结论'], '过')
    assert.equal(out['逐个'].find((r) => r['红人'] === '@ok2')['结论'], '没过')
    assert.equal(out['汇总']['取数失败'], 1)
    assert.equal(out['汇总']['通过'], 1)
    assert.equal(out['汇总']['被筛'], 1)
    assert.equal(out['汇总']['总数'], 3)
  } finally {
    __setWorkerForTests(null)
  }
})

test('⑦ 汇总每个数都能从「逐个」复算出来（两张表不许对不上）', async () => {
  const byHandle = {
    '@p1': profilePayload(),
    '@p2': profilePayload({ subs: 5000 }),
    '@p3': profilePayload({ shortCount: 0 }),
    '@p4': profilePayload({ male: 0.1 }),
    '@p5': profilePayload(),
  }
  mockProfiles(byHandle, { bad: ['@p5'] })
  try {
    const out = await TOOL.execute({ handles: Object.keys(byHandle), rules: BASE_RULES }, {})
    const rows = out['逐个']
    const sum = out['汇总']
    const count = (v) => rows.filter((r) => r['结论'] === v).length
    assert.equal(sum['总数'], rows.length)
    assert.equal(sum['通过'], count('过'))
    assert.equal(sum['被筛'], count('没过'))
    assert.equal(sum['缺数据'], count('没过·缺数据'))
    assert.equal(sum['取数失败'], count('取数失败'))
    assert.equal(sum['通过'] + sum['被筛'] + sum['缺数据'] + sum['取数失败'], sum['总数'], '四类必须正好覆盖总数')

    const RULE_TEXT = {
      订阅数: /^订阅数/,
      市场: /^市场/,
      长均播: /^长均播/,
      短均播: /^短均播/,
      受众Top1: /^受众 Top1/,
      男性占比: /^男性占比/,
    }
    for (const [label, re] of Object.entries(RULE_TEXT)) {
      // 「淘汰」只算被规则实打实卡掉的；「未取到」记在缺数据里，不混进淘汰人数
      const recomputed = rows.filter((r) => Array.isArray(r['卡住'])
        && r['卡住'].some((x) => re.test(x) && !/未取到$/.test(x))).length
      assert.equal(sum['各条淘汰人数'][label], recomputed, `「${label}」淘汰人数与逐个不一致`)
    }
  } finally {
    __setWorkerForTests(null)
  }
})

test('⑧ 入参校验：空数组／超过 30 人／rules 非法，都在本地拦住且一次都不取数', async () => {
  let calls = 0
  __setWorkerForTests(() => { calls += 1; return profilePayload() })
  try {
    const empty = await TOOL.execute({ handles: [] }, {})
    assert.equal(empty.ok, false)
    assert.equal(empty.error.kind, 'usage')
    assert.match(empty.error.message, /不能为空/)

    const tooMany = await TOOL.execute({ handles: Array.from({ length: 31 }, (_, i) => `@x${i}`) }, {})
    assert.equal(tooMany.ok, false)
    assert.match(tooMany.error.message, /最多筛 30 个/)

    const badKey = await TOOL.execute({ handles: ['@a'], rules: { minFollower: 1 } }, {})
    assert.equal(badKey.ok, false)
    assert.match(badKey.error.message, /不认识的筛选条件/)

    const badShare = await TOOL.execute({ handles: ['@a'], rules: { minMaleShare: 1.5 } }, {})
    assert.equal(badShare.ok, false)
    assert.match(badShare.error.message, /0–1/)

    const badRange = await TOOL.execute({ handles: ['@a'], rules: { minSubscribers: 100, maxSubscribers: 10 } }, {})
    assert.equal(badRange.ok, false)
    assert.match(badRange.error.message, /下限/)

    assert.equal(calls, 0, '参数不合法时一次取数都不该发')
  } finally {
    __setWorkerForTests(null)
  }
})

test('⑨ 工具描述写死工作流：先 research_results 取全（或有池子就吃池子），再本工具一次筛完，不要逐个人查', () => {
  const text = String(TOOL.description || '')
  assert.match(text, /daniel_research_results/)
  assert.match(text, /daniel_pool/)
  assert.match(text, /不要逐个人查档案/)
  assert.match(text, /先把?候选.*取全|把候选取全/)
  assert.match(text, /未取到/)
  assert.match(text, /补 0/)
  // 参数契约（2026-11-22 起）：pool 与 handles 二选一（都不是必填，运行时校验恰好给一个）；
  // rules 是可选对象，七个键都在
  assert.deepEqual(Object.keys(PROPS).sort(), ['handles', 'pool', 'rules'])
  assert.equal((TOOL.parameters.required || []).includes('handles'), false, 'handles 不再是必填：可以用 pool 顶替')
  assert.equal(PROPS.pool.type, 'string')
  assert.deepEqual(Object.keys(PROPS.rules.properties).sort(), [
    'countries', 'excludeAudienceTop1', 'maxSubscribers', 'minAvgViewsLong',
    'minAvgViewsShort', 'minMaleShare', 'minSubscribers',
  ])
})
