/**
 * 能力路由 · 单测（node:test；不联网、不写盘）
 *
 * 验收六件事（对应迭代 v6 方案 §2.1／§2.3）：
 *   ① `CAPABILITIES` 是 8 个能力族，每族字段齐（id／族名／触发词／Daniel 动作／读写／可直接跑／需要参数）；
 *   ② 口语覆盖：舆情/评价/口碑/Reddit/增量/新号/声量/SOV/占比/竞品动静/周报/复盘/报价贵不贵；
 *   ③ `routeCapability` 按触发词打分，最多 2 条，无命中返回 []；
 *   ④ 读能力 + workspace 才给「可直接执行」；写能力永远不给（不自动写）；
 *   ⑤ `kol_guide` 返回 能力建议／可直接执行，且缺 brandId 不报错、标「跨品牌」；
 *   ⑥ 品牌参数全部可选：brand_view／deep_research 的 brand 不再 required，缺品牌不报错、不发请求。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CAPABILITIES, routeCapability, planExecution } from '../lib/capability-router.js'
import { apply, __setWorkerForTests, KOL_ROUTING_SECTION } from '../lib/index.js'

/** 用假 ctx 注册全部工具（与宿主注册路径一致），返回 name → tool */
function registerTools () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { python: 'python3', timeoutMs: 5000, trace: 'off' })
  return Object.fromEntries(got.map(t => [t.name, t]))
}

/** 路由结果的第一条 id */
function firstId (text) {
  const r = routeCapability(text)
  return r.length ? r[0].id : null
}

/* ── ① 能力族结构 ───────────────────────────────────────── */

test('8 个能力族：id 齐、字段齐、读写与可直接跑自洽', () => {
  assert.equal(CAPABILITIES.length, 8)
  assert.deepEqual(
    CAPABILITIES.map(c => c.id),
    ['kol-chain', 'brand-insight', 'mentions', 'sov', 'increment', 'pricing', 'report', 'write'],
  )

  for (const cap of CAPABILITIES) {
    assert.ok(cap.id && typeof cap.id === 'string', `${cap.id}: 缺 id`)
    assert.ok(cap.族名 && typeof cap.族名 === 'string', `${cap.id}: 缺族名`)
    assert.ok(Array.isArray(cap.触发词) && cap.触发词.length > 0, `${cap.id}: 触发词必须是非空数组`)
    assert.ok(cap.触发词.every(w => typeof w === 'string' && w.trim()), `${cap.id}: 触发词只能是字符串`)
    assert.ok(cap.daniel && typeof cap.daniel.tool === 'string', `${cap.id}: 缺 Daniel 动作 tool`)
    assert.ok(Array.isArray(cap.daniel.argv), `${cap.id}: 缺 Daniel 动作 argv 模板`)
    assert.ok(['读', '写'].includes(cap.读写), `${cap.id}: 读写只能是读/写`)
    assert.equal(typeof cap.可直接跑, 'boolean', `${cap.id}: 可直接跑必须是布尔值`)
    assert.ok(Array.isArray(cap.需要参数), `${cap.id}: 需要参数必须是数组`)
  }

  // 写操作是唯一不能自动跑的族：写=不可逆，必须走 write_plan → commit。
  const writes = CAPABILITIES.filter(c => c.读写 === '写')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].id, 'write')
  assert.equal(writes[0].可直接跑, false)
  for (const cap of CAPABILITIES.filter(c => c.读写 === '读')) assert.equal(cap.可直接跑, true, `${cap.id}: 读能力应可直接跑`)
})

/* ── ② 口语覆盖 ─────────────────────────────────────────── */

test('内容提及：Reddit／评价／口碑／舆情都命中', () => {
  assert.equal(firstId('Reddit 上怎么评价我们'), 'mentions')
  assert.equal(firstId('Reddit 上怎么评价 Halliday'), 'mentions')
  assert.equal(firstId('这波口碑怎么样'), 'mentions')
  assert.equal(firstId('看一下最近的舆情'), 'mentions')
})

test('增量扫描：还有什么新号／YouTube 增量都命中', () => {
  assert.equal(firstId('还有什么新号'), 'increment')
  assert.equal(firstId('YouTube 还有什么增量'), 'increment')
  assert.equal(firstId('有没有新的达人可以扩圈'), 'increment')
})

test('SOV：声量／SOV／占比都命中', () => {
  assert.equal(firstId('这轮占多少声量'), 'sov')
  assert.equal(firstId('这轮 SOV 多少'), 'sov')
  assert.equal(firstId('竞品占了多大比例？我们占比多少'), 'sov')
})

test('报告：周报／复盘／汇报都命中', () => {
  assert.equal(firstId('出个周报'), 'report')
  assert.equal(firstId('复盘一下这次合作'), 'report')
  assert.equal(firstId('给我一份汇报材料'), 'report')
})

test('报价判断：2000 美金贵不贵／报价都命中', () => {
  assert.equal(firstId('2000 美金贵不贵'), 'pricing')
  assert.equal(firstId('这个报价划算吗'), 'pricing')
  assert.equal(firstId('他开价 800 美元，值不值'), 'pricing')
})

test('品牌洞察：竞品动静／这品类怎么样都命中', () => {
  assert.equal(firstId('这周竞品有什么动静'), 'brand-insight')
  assert.equal(firstId('这品类怎么样'), 'brand-insight')
})

test('红人链路：找红人／建联都命中', () => {
  assert.equal(firstId('帮我找几个做智能眼镜测评的红人'), 'kol-chain')
  assert.equal(firstId('下一步怎么建联'), 'kol-chain')
})

test('写操作：写进名单 / 打标签 → 写，且可直接跑=false', () => {
  for (const text of ['把这批人写进名单', '新建名单把这批人落库', '给他们打标签']) {
    const r = routeCapability(text)
    assert.equal(r[0].id, 'write', text)
    assert.equal(r[0].读写, '写')
    assert.equal(r[0].可直接跑, false, `${text}: 写能力不能直接跑`)
  }
})

/* ── ③ 打分与上限 ───────────────────────────────────────── */

test('无命中返回 []（不猜、不兜底）', () => {
  assert.deepEqual(routeCapability('今天天气不错'), [])
  assert.deepEqual(routeCapability(''), [])
  assert.deepEqual(routeCapability(undefined), [])
})

test('多条命中时最多返回 2 条', () => {
  const r = routeCapability('出个周报，看看 Reddit 上的评价和这轮声量')
  assert.equal(r.length, 2, `最多 2 条，实际 ${r.length}`)
  const ids = r.map(x => x.id)
  assert.ok(ids.includes('mentions'), '内容提及应排在最前（说法最具体）')
  assert.ok(ids.includes('sov') || ids.includes('report'))
})

test('返回结构：六字段齐全，匹配理由点出命中的说法', () => {
  const r = routeCapability('Reddit 上怎么评价我们')
  assert.equal(r.length, 1)
  const one = r[0]
  assert.deepEqual(Object.keys(one).sort(), ['id', '匹配理由', '可直接跑', '族名', '读写', '需要参数'].sort())
  assert.equal(one.族名, '内容提及')
  assert.match(one.匹配理由, /reddit/i)
  assert.match(one.匹配理由, /评价/)
  assert.ok(one.需要参数.includes('workspace'))
})

/* ── ④ 可直接执行：读才给、写不给 ─────────────────────────── */

test('planExecution：读能力 + workspace → 给出可直接执行的调用', () => {
  const mentions = CAPABILITIES.find(c => c.id === 'mentions')
  const r = planExecution(mentions, { workspace: 90002, brandId: '3690002' })
  assert.deepEqual(r, {
    tool: 'daniel_run',
    argv: ['mentions', 'jobs', '--brand', '3690002', '--limit', '10'],
    说明: r.说明,
  })
  assert.match(r.说明, /提及/)
})

test('planExecution：缺 workspace 不给；写能力永远不给', () => {
  const mentions = CAPABILITIES.find(c => c.id === 'mentions')
  assert.equal(planExecution(mentions, { brandId: '3690002' }), null, '缺 workspace 不该给出可执行动作')

  const write = CAPABILITIES.find(c => c.id === 'write')
  assert.equal(planExecution(write, { workspace: 90002, brandId: '3690002' }), null, '写能力绝不直接给执行')
})

test('planExecution：缺品牌走跨品牌兜底；缺报价/均播不给空参数的调用', () => {
  const mentions = CAPABILITIES.find(c => c.id === 'mentions')
  const fallback = planExecution(mentions, { workspace: '90002' })
  assert.equal(fallback.tool, 'daniel_run')
  assert.deepEqual(fallback.argv, ['brands', 'list', '--workspace', '90002'])
  assert.match(fallback.说明, /跨品牌/)

  /* 2026-11-18 P0-3：缺一个数就不给动作——旧版会给一个空 argv 的 kol_calc，
   * 模型照着执行，用户看到"我算了一下"却什么也没有。还缺哪两个数由「需要参数」说。 */
  const pricing = CAPABILITIES.find(c => c.id === 'pricing')
  assert.equal(planExecution(pricing, { workspace: 90002, quote: 2000 }), null, '缺均播时不该给算价调用')
  assert.equal(planExecution(pricing, { workspace: 90002 }), null, '两个数都缺时不该给算价调用')
  assert.ok(pricing.需要参数.includes('quote') && pricing.需要参数.includes('avgViews'))

  const full = planExecution(pricing, { workspace: 90002, quote: 2000, avgViews: 20000 })
  assert.deepEqual(full.argv, ['--quote', '2000', '--avgViews', '20000'])
  assert.match(full.说明, /CPM/)
})

/* ── ⑤ kol_guide：能力建议 + 可直接执行 + 跨品牌 ─────────── */

test('kol_guide：唯一读能力 + workspace → 有 可直接执行，结构是 tool/argv/说明', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute(
    { question: 'Reddit 上怎么评价我们', workspace: 90002, brandId: '3690002' }, {},
  )
  assert.equal(out.ok, true)
  assert.deepEqual(out.data['能力建议'].map(x => x.id), ['mentions'])
  const direct = out.data['可直接执行']
  assert.ok(direct, '唯一读能力且给了 workspace 时必须给 可直接执行')
  assert.equal(typeof direct.tool, 'string')
  assert.ok(Array.isArray(direct.argv))
  assert.equal(typeof direct.说明, 'string')
  assert.deepEqual(direct.argv, ['mentions', 'jobs', '--brand', '3690002', '--limit', '10'])
  assert.equal(out.data['口径'], '单品牌')
})

test('kol_guide：缺 brandId 不报错、标跨品牌，仍然可取数（走清单兜底）', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute({ question: 'Reddit 上怎么评价我们', workspace: 90002 }, {})
  assert.equal(out.ok, true, '缺品牌不该报错')
  assert.equal(out.data['口径'], '跨品牌')
  assert.ok(out.data['口径说明'], '缺品牌时必须有说明')
  assert.equal(out.data['可直接执行'].tool, 'daniel_run')
  assert.deepEqual(out.data['可直接执行'].argv, ['brands', 'list', '--workspace', '90002'])
})

test('kol_guide：写能力命中 → 有能力建议但没有 可直接执行', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute(
    { question: '把这批人写进名单', workspace: 90002, brandId: '3690002' }, {},
  )
  assert.equal(out.ok, true)
  assert.deepEqual(out.data['能力建议'].map(x => x.id), ['write'])
  assert.equal(out.data['能力建议'][0].可直接跑, false)
  assert.equal('可直接执行' in out.data, false, '写操作不许给可直接执行')
})

test('kol_guide：多族命中 → 能力建议最多 2 条，且不自动挑一条跑', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute(
    { question: '出个周报，看看 Reddit 评价和声量', workspace: 90002 }, {},
  )
  assert.equal(out.ok, true)
  assert.ok(out.data['能力建议'].length <= 2)
  assert.ok(out.data['能力建议'].length >= 2, '这句话至少命中两族')
  assert.equal('可直接执行' in out.data, false, '命中多条时不自动挑一条跑')
  assert.match(out.data['能力建议说明'], /先做最匹配的那件/, '命中多条时给一句先后，不播报能力菜单')
  assert.doesNotMatch(out.data['能力建议说明'], /命中 \d+ 条能力|「.*」.*「.*」/, '不再输出固定菜单句')
})

test('kol_guide：没给 workspace → 只给能力方向，不给可直接执行', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute({ question: '出个周报' }, {})
  assert.equal(out.ok, true)
  assert.deepEqual(out.data['能力建议'].map(x => x.id), ['report'])
  assert.equal('可直接执行' in out.data, false, '缺 workspace 时不该给可直接执行')
  assert.equal(out.data['口径'], '跨品牌')
})

/* ── ⑤b 路由修正（P0-3）：报告不再翻检索历史、找红人不再兜成品牌清单 ── */

test('planExecution：报告不再翻检索历史，按问句取品牌提及或 SOV', () => {
  const report = CAPABILITIES.find(c => c.id === 'report')
  assert.equal(report.daniel.argv.includes('search'), false, '报告族的动作不能是 search history')

  const sovOut = planExecution(report, { workspace: 90002, brandId: '3690002', question: '出个周报' })
  assert.deepEqual(sovOut.argv, ['sov', 'overview', '--brand', '3690002'], '周报默认取声量份额')
  assert.match(sovOut.说明, /SOV/)

  const mOut = planExecution(report, { workspace: 90002, brandId: '3690002', question: '出个周报，重点看 Reddit 上的评价' })
  assert.deepEqual(mOut.argv, ['mentions', 'jobs', '--brand', '3690002', '--limit', '10'], '口碑段取品牌提及')
  assert.match(mOut.说明, /提及/)

  assert.equal(planExecution(report, { workspace: 90002 }), null, '没品牌就不给：报告要的是这个品牌的结论')
})

test('planExecution：找红人不再兜成 brands list（没有可直接跑的检索工具就不给）', () => {
  const kol = CAPABILITIES.find(c => c.id === 'kol-chain')
  assert.equal(planExecution(kol, { workspace: 90002 }), null, 'kol-chain 不该有可直接执行动作')
  assert.equal(routeCapability('帮我找红人')[0].id, 'kol-chain', '问句仍应路由到红人链路')
})

test('kol_guide：找红人 → 没有 可直接执行，不再指向品牌清单', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute(
    { question: '帮我找20个做智能眼镜测评的红人', workspace: 90002 }, {},
  )
  assert.equal(out.ok, true)
  assert.deepEqual(out.data['能力建议'].map(x => x.id), ['kol-chain'])
  assert.equal('可直接执行' in out.data, false, '找红人这条链的下一步在计划里，不该塞一个品牌清单')
})

test('kol_guide：出个周报 → 可直接执行不是 search history', async () => {
  const tools = registerTools()
  const out = await tools.kol_guide.execute({ question: '出个周报', workspace: 90002, brandId: '3690002' }, {})
  assert.equal(out.ok, true)
  assert.deepEqual(out.data['能力建议'].map(x => x.id), ['report'])
  const direct = out.data['可直接执行']
  assert.ok(direct, '周报有品牌 + 工作区时应能直接取聚合数据')
  assert.notDeepEqual(direct.argv.slice(0, 2), ['search', 'history'], '周报不许再读检索历史')
  assert.deepEqual(direct.argv, ['sov', 'overview', '--brand', '3690002'])
})

/* ── ⑥ 品牌参数全部可选 ─────────────────────────────────── */

test('brand_view / deep_research 的 brand 不再 required，参数本身保留', () => {
  const tools = registerTools()
  for (const name of ['daniel_brand_view', 'daniel_deep_research']) {
    const p = tools[name].parameters || {}
    const req = Array.isArray(p.required) ? p.required : []
    assert.ok(p.properties && p.properties.brand, `${name}: brand 参数不能被删掉`)
    assert.equal(req.includes('brand'), false, `${name}: brand 不能是必填`)
  }
  // 工作区仍是唯一保留的门槛
  const count = tools.daniel_brand_count.parameters || {}
  assert.ok((count.required || []).includes('workspace'), '工作区仍是必填（唯一保留的门槛）')
})

test('deep_research 缺品牌：不报错、一次请求都不发、标跨品牌并指路开放研究', async () => {
  let calls = 0
  __setWorkerForTests(async () => { calls += 1; throw new Error('缺品牌时不该发请求') })
  try {
    const tools = registerTools()
    const out = await tools.daniel_deep_research.execute({ query: 'AI glasses review' }, {})
    assert.equal(out.ok, true, '缺品牌不该报错')
    assert.equal(calls, 0, '缺品牌时一次请求都不该发')
    assert.equal(out.data['口径'], '跨品牌')
    assert.match(out.data['下一步'], /daniel_open_research/)
  } finally {
    __setWorkerForTests(null)
  }
})

test('open_research 缺品牌：明确拒绝，不套默认品牌', async () => {
  const tools = registerTools()
  const out = await tools.daniel_open_research.execute({ topic: 'AI glasses for business travel' }, {})
  assert.equal(out.ok, false)
  assert.equal(out['需要先选品牌'], true)
  assert.match(String(out['提示']), /不会替你猜一个默认品牌/)
})

/* ── ⑦ 系统提示：营销问题不需要点名工具 ───────────────────── */

test('系统提示：营销类问题不需要点名工具；读直接执行、写先确认', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /kol_guide/, '仍要保留红人链路的第一步')
  assert.match(text, /营销类问题/)
  assert.match(text, /不需要用户点名工具/)
  assert.match(text, /读能力直接执行/)
  assert.match(text, /写操作.*先给计划/)
  assert.match(text, /缺品牌时不要套默认品牌/, '缺品牌必须先建档，不许套默认品牌')
})
