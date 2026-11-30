/**
 * 内容层修复 · 单测（node:test；不联网、不写盘）
 *
 * 验收四件事：
 *   ① `apply` 注册了 system prompt 段落 `daniel:kol-routing`：name／order／text，text 必须点名 kol_guide；
 *   ② 宿主没有 `ctx.systemPrompt`（或它一调就抛）时 `apply` 不抛错，工具照常注册；
 *   ③ `kol_guide` 默认**不带** `全量SOP`（82KB 不再进上下文）；显式 includeSop=true 才带，
 *      且带时是 14 个键、每条按约定的七项，坑≤3、怎么做≤5；
 *   ④ `全量SOP` 体积 < 40KB（JSON.stringify 后长度），工具返回值与 allBrief() 同源。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply, KOL_ROUTING_SECTION } from '../lib/index.js'
import { loadSop, allBrief, ALL_BRIEF_FIELDS, ALL_BRIEF_LIMITS } from '../lib/sop.js'

const SOP = JSON.parse(readFileSync(fileURLToPath(new URL('../packs/kol/sop.json', import.meta.url)), 'utf8'))

/** 假 ctx：只收工具，不提供 systemPrompt（等于老宿主）。 */
function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

test('apply 注册 prompt 段落 daniel:kol-routing：name／order／text 都对，text 必须点名 kol_guide', () => {
  const { ctx, got } = fakeCtx()
  const sections = []
  ctx.systemPrompt = { section: (s) => sections.push(s) }
  apply(ctx, { trace: 'off' })

  // 2026-11-26 起分层注册：routing / knowledge / capabilities 三段，这里只校验 routing 那段。
  const s = sections.find((entry) => entry.name === 'daniel:kol-routing')
  assert.ok(s, '必须注册 daniel:kol-routing 段落')
  assert.equal(s.name, 'daniel:kol-routing')
  assert.equal(typeof s.order, 'number')
  assert.equal(s.order, 60, 'order 取 60（人格 0 / 计划策略 500 之间，不冲突）')
  assert.equal(typeof s.text, 'string')
  assert.match(s.text, /kol_guide/, 'text 必须点名 kol_guide，否则模型还是不会调')
  assert.match(s.text, /红人相关请求/)
  assert.match(s.text, /先调 kol_guide/)
  assert.match(s.text, /不要凭记忆作答/)
  // 2026-11-18：去掉固定模板（原来要求「回答结构固定 / 加粗小标题 / 只问一个问题」）。
  // 用户实测那套模板把回答写得像机器，改为原则式：判断 → 依据 → 动作，不套模板。
  assert.doesNotMatch(s.text, /回答结构固定/, '不许再写死输出模板')
  assert.doesNotMatch(s.text, /最后只问一个问题/, '不许强制每轮只问一个问题')
  assert.match(s.text, /不套模板/)
  assert.match(s.text, /先给判断/)
  assert.match(s.text, /\[Daniel\]/, '归属标签用 [Daniel]')
  assert.match(s.text, /\[Daniel Bot\]/, '归属标签用 [Daniel Bot]')
  // 常量本身与注册出去的那一份一致（不是两处措辞）
  assert.equal(s.text, KOL_ROUTING_SECTION.text)
  assert.equal(got.length > 0, true, '工具注册不受影响')
})

test('ctx.systemPrompt 缺失或不给力时不抛错，工具照常注册', async () => {
  // ① 老宿主：只有 tools
  const a = fakeCtx()
  assert.doesNotThrow(() => apply(a.ctx, { trace: 'off' }))
  assert.ok(a.got.some(t => t.name === 'kol_guide'), '缺 systemPrompt 时 kol_guide 仍要注册上')

  // ② systemPrompt 存在但没有 section 方法
  const b = fakeCtx()
  b.ctx.systemPrompt = {}
  assert.doesNotThrow(() => apply(b.ctx, { trace: 'off' }))
  assert.ok(b.got.some(t => t.name === 'kol_guide'))

  // ③ section 一调就抛（宿主版本不兼容）：也不能把插件加载带塌
  const c = fakeCtx()
  c.ctx.systemPrompt = { section () { throw new Error('host boom') } }
  assert.doesNotThrow(() => apply(c.ctx, { trace: 'off' }))
  assert.ok(c.got.some(t => t.name === 'kol_guide'), 'section 抛错后其余工具仍要全部注册')
})

test('kol_guide 默认不带 全量SOP；显式 includeSop=true 才带且 14 条七项齐全', async () => {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const guide = got.find(t => t.name === 'kol_guide')
  assert.ok(guide, 'kol_guide 没注册上')

  // 默认：82KB 的全量正文不再下发（客户端用静态资源）
  const lean = await guide.execute({ question: '我想给这个项目找红人，要怎么做' }, {})
  assert.equal(lean.ok, true)
  assert.equal('全量SOP' in lean.data, false, '默认不该带 全量SOP')
  assert.ok(lean.data['下一节点详情'], '省掉全量 SOP 不影响既有字段')

  // 显式 true：与原来一样给全 14 条
  const out = await guide.execute({ question: '我想给这个项目找红人，要怎么做', includeSop: true }, {})
  assert.equal(out.ok, true)
  const all = out.data['全量SOP']
  assert.ok(all && typeof all === 'object' && !Array.isArray(all), 'includeSop=true 必须带 全量SOP')

  const ids = Object.keys(all)
  assert.equal(ids.length, 14, `全量SOP 应有 14 个键，实际 ${ids.length}`)
  assert.deepEqual(ids, Object.keys(SOP), '键与 packs/kol/sop.json 顺序一致')

  for (const id of ids) {
    const one = all[id]
    assert.ok(one && typeof one === 'object', `${id} 缺条目`)
    assert.deepEqual(Object.keys(one), [...ALL_BRIEF_FIELDS], `${id} 字段应恰为约定的七项（顺序一致）`)
    // 名称／一句话／产出／谁做／判断标准：单值字段保持 SOP 原文
    for (const f of ['名称', '一句话', '产出', '谁做', '判断标准']) {
      assert.equal(one[f], SOP[id][f], `${id} 的「${f}」应与 SOP 原文一致`)
    }
    // 两个列表字段：是 SOP 的前缀，且不超过上限
    assert.ok(Array.isArray(one['怎么做']), `${id} 怎么做 应是数组`)
    assert.ok(one['怎么做'].length <= ALL_BRIEF_LIMITS['怎么做'], `${id} 怎么做 超过 5 步`)
    assert.deepEqual(one['怎么做'], SOP[id]['怎么做'].slice(0, ALL_BRIEF_LIMITS['怎么做']), `${id} 怎么做 应是原文前几步`)
    assert.ok(Array.isArray(one['坑']), `${id} 坑 应是数组`)
    assert.ok(one['坑'].length <= ALL_BRIEF_LIMITS['坑'], `${id} 坑 超过 3 条`)
    assert.deepEqual(one['坑'], SOP[id]['坑'].slice(0, ALL_BRIEF_LIMITS['坑']), `${id} 坑 应是原文前几条`)
    // 精简版不该把长字段整段拖进来
    for (const f of ['为什么现在做', '耗时', '模板']) assert.ok(!(f in one), `${id} 不该带「${f}」`)
  }
})

test('全量SOP 体积 < 40KB（JSON.stringify 后长度），allBrief 与工具返回一致', async () => {
  const direct = allBrief()
  assert.equal(Object.keys(direct).length, 14)
  const len = JSON.stringify(direct).length
  assert.ok(len < 40 * 1024, `全量SOP 体积 ${len} 字符，超过 40KB 上限`)
  assert.equal(direct['2.2']['一句话'], loadSop()['2.2']['一句话'])

  // 工具返回值与直接调用 allBrief 完全同源（不是两套拼装）
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const out = await got.find(t => t.name === 'kol_guide').execute({ question: '红人下一步做什么', includeSop: true }, {})
  assert.deepEqual(out.data['全量SOP'], direct, '工具返回的全量SOP 必须与 allBrief() 一致')

  // 上限确实是 3／5，不是把整段原文带出来
  assert.equal(ALL_BRIEF_LIMITS['坑'], 3)
  assert.equal(ALL_BRIEF_LIMITS['怎么做'], 5)
})
