/**
 * 「节点 → Daniel 能力」映射单测（node:test；不联网、不写盘）。
 *
 * 验收七件事：
 *   ① 14 个节点与 dict 双向一致，模块索引 9 条；
 *   ② 归属诚实：gap 4 个（1.3／3.5／3.6／3.7）且每个写 why；1.1／2.3／3.1／3.4 是 user；
 *      2.1／2.4 是 Daniel；不再把用户／外部伙伴的活算成 bot；
 *   ③ 2.4 写名单 syncPrompt=true；
 *   ④ 模块名只能落在 9 个白名单里，Daniel 条目字段齐全；
 *   ⑤ `kol_guide` 返回带「节点能力」（当前／下一）与「基座能力」（9 条）；
 *   ⑥ `kol_guide` 默认不带全量 SOP，显式 includeSop=true 才带；
 *   ⑦ `scripts/check-modules.mjs` 退出码 0。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'
import { KOL_NODES } from '../lib/kol-guide.js'
import { loadModules, moduleOf, modulesOf, backingOf, modulesIndex, MODULE_NAMES } from '../lib/modules.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const DICT = JSON.parse(readFileSync(fileURLToPath(new URL('../packs/kol/dict.json', import.meta.url)), 'utf8'))
const DICT_IDS = DICT.capabilities.map(c => c.id)

/** 假 ctx：只收工具（与 kol-routing.test.mjs 同一套最小宿主）。 */
function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

test('映射表：14 个节点与 dict 双向一致，模块索引 9 条', () => {
  assert.equal(DICT_IDS.length, 14, 'dict 应为 14 个节点')
  const { nodes, modules } = loadModules()
  assert.deepEqual(Object.keys(nodes).sort(), [...DICT_IDS].sort(), '节点集合必须与 dict 双向一致')
  assert.equal(Object.keys(modules).length, 9, '基座能力索引应为 9 条')
  assert.deepEqual(new Set(Object.keys(modules)), new Set(MODULE_NAMES), '模块名必须恰为白名单 9 个')

  const index = modulesIndex()
  assert.equal(index.length, 9)
  for (const one of index) {
    assert.ok(MODULE_NAMES.includes(one.name), `${one.name} 不在白名单`)
    assert.ok(one['一句话'] && one['一句话'].length > 0, `${one.name} 缺一句话`)
    assert.ok(one['何时用'] && one['何时用'].length > 0, `${one.name} 缺何时用`)
  }
})

test('归属诚实：gap 4 个且每个写 why，用户办的活不再算成 bot', () => {
  const gaps = DICT_IDS.filter(id => backingOf(id).kind === 'gap')
  assert.deepEqual(gaps, ['1.3', '3.5', '3.6', '3.7'], 'TT/IG 频道数据、寄样样机、UTM 发布、请款都应标缺口')
  for (const id of gaps) {
    const b = backingOf(id)
    assert.equal(b.kind, 'gap')
    assert.equal(typeof b.why, 'string', `${id} 标了 gap 却没写 why`)
    assert.ok(b.why.trim().length > 10, `${id} 的 why 太短，讲不清为什么拿不到`)
  }
  // 用户自己办的节点：开会、内审签字、批量发送、CRM 提报与合同签署
  for (const id of ['1.1', '2.3', '3.1', '3.4']) {
    const b = backingOf(id)
    assert.equal(b.kind, 'user', `${id} 应是你亲自办`)
    assert.equal(b.module, undefined, `${id} 不是 Daniel 节点，不该给 module`)
  }
  assert.match(backingOf('3.1').note, /Nox|邮箱/, '3.1 的说明要讲清发出去在你那边')
  assert.match(backingOf('3.4').note, /合同|签署/, '3.4 的说明要讲清提报与签署在用户那边')
})

test('kol_guide 节点能力：3.6 是 gap＋why、2.3 与 3.1 是 user，不再被算成 bot', async () => {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const guide = got.find(t => t.name === 'kol_guide')

  const utm = await guide.execute({ question: '帮我建 UTM 链接', from: '3.6' }, {})
  assert.equal(utm.data['节点能力']['当前'].kind, 'gap')
  assert.ok(utm.data['节点能力']['当前'].why.trim().length > 10, '3.6 要讲清为什么系统办不了')

  const review = await guide.execute({ question: '名单送去审了', from: '2.3' }, {})
  assert.equal(review.data['节点能力']['当前'].kind, 'user')

  const send = await guide.execute({ question: '这批发出去', from: '3.1' }, {})
  assert.equal(send.data['节点能力']['当前'].kind, 'user')
})

test('守护：14 个节点的 计划.节点.owner 必须与 节点能力.kind 同源', async () => {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const guide = got.find(t => t.name === 'kol_guide')
  for (const { id } of KOL_NODES) {
    const out = await guide.execute({ question: '下一步做什么', from: id }, {})
    assert.equal(out.ok, true, `${id} 调用失败`)
    const node = out.data['计划']['节点'].find(n => n.id === id)
    assert.ok(node, `${id} 没出现在计划节点里`)
    const kind = out.data['节点能力']['当前'].kind
    assert.equal(node.owner, kind, `${id} 计划.节点.owner=${node.owner}，节点能力.kind=${kind}（同一响应两套归属）`)
    assert.equal(node.owner, backingOf(id).kind, `${id} 计划 owner 与 modules 映射不一致`)
    assert.equal(node.owner, KOL_NODES.find(n => n.id === id).own, `${id} 计划 owner 与阶段图不一致`)
  }
})

test('2.4 写进 Daniel 名单：Saved Lists，syncPrompt=true（写前干跑）', () => {
  const raw = loadModules().nodes['2.4']
  assert.equal(raw.module, 'Saved Lists')
  assert.equal(raw.syncPrompt, true)
  const b = backingOf('2.4')
  assert.equal(b.kind, 'daniel')
  assert.equal(b.module, 'Saved Lists')
  assert.equal(b.syncPrompt, true)
  assert.match(b.action, /建名单/)
  assert.ok(b.input && b.output)
})

test('14 条都有且只有一种归属；模块名全在白名单，Daniel 条目字段齐全', () => {
  const { nodes } = loadModules()
  const kinds = { daniel: 0, bot: 0, user: 0, gap: 0 }
  for (const id of DICT_IDS) {
    const entry = nodes[id]
    assert.ok(entry && typeof entry === 'object', `${id} 缺映射`)
    const b = backingOf(id)
    assert.ok(['daniel', 'bot', 'user', 'gap'].includes(b.kind), `${id} 归属非法：${b.kind}`)
    kinds[b.kind] += 1

    const hasModule = typeof entry.module === 'string'
    const hasActor = typeof entry.actor === 'string'
    const hasGap = entry.gap === true
    assert.equal([hasModule, hasActor, hasGap].filter(Boolean).length, 1, `${id} 必须恰好一种归属`)

    if (b.kind === 'daniel') {
      for (const m of [entry.module, ...(entry.modules || [])]) {
        assert.ok(MODULE_NAMES.includes(m), `${id} 的模块 ${m} 不在白名单`)
      }
      assert.equal(moduleOf(id), entry.module)
      for (const f of ['action', 'input', 'output']) {
        assert.equal(typeof entry[f], 'string', `${id}（${entry.module}）缺 ${f}`)
        assert.ok(entry[f].length > 0, `${id}（${entry.module}）的 ${f} 为空`)
      }
      assert.equal(typeof entry.syncPrompt, 'boolean', `${id}（${entry.module}）缺 syncPrompt`)
    } else {
      assert.equal(moduleOf(id), null, `${id} 不是 Daniel 节点却给了 module`)
    }
  }
  assert.deepEqual(kinds, { daniel: 2, bot: 4, user: 4, gap: 4 })
})

test('kol_guide 带「节点能力」（当前／下一）；「基座能力」默认不下发，includeSop=true 才随 SOP 给', async () => {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const guide = got.find(t => t.name === 'kol_guide')
  assert.ok(guide, 'kol_guide 没注册上')

  // 明确说已经在找人 → 当前 2.1，下一 2.2（不依赖路由猜测）
  const out = await guide.execute({ question: '红人这块接下来做什么', stage: '已经在找人' }, {})
  assert.equal(out.ok, true)

  const cap = out.data['节点能力']
  assert.ok(cap && typeof cap === 'object', '缺 节点能力')
  assert.equal(cap['当前'].id, '2.1')
  assert.equal(cap['当前'].kind, 'daniel')
  assert.equal(cap['当前'].module, 'Deep Research')
  assert.equal(cap['当前'].syncPrompt, false)
  assert.equal(cap['下一'].id, '2.2')
  assert.equal(cap['下一'].kind, 'bot')
  assert.equal(cap['下一'].module, undefined)

  /* 2026-11-18 P0-4：9 个模块的索引是一张"流程菜单"，默认每轮下发会诱导模型播报模块；
   * 普通问句不带，只有明确要全链路细节（includeSop=true）时才随 SOP 一起给。 */
  assert.equal('基座能力' in out.data, false, '普通问句不该下发模块菜单')

  const withSop = await guide.execute(
    { question: '红人这块接下来做什么', stage: '已经在找人', includeSop: true }, {},
  )
  const base = withSop.data['基座能力']
  assert.ok(Array.isArray(base), '基座能力 应为数组')
  assert.equal(base.length, 9, '基座能力应为 9 条')
  for (const one of base) {
    assert.ok(one.name && one['一句话'] && one['何时用'], `基座能力 ${one.name} 说明不全`)
  }

  // 用户自己办的节点落在 节点能力 里，标清 kind=user
  const userOut = await guide.execute({ question: '开个启动会', from: '1.1' }, {})
  assert.equal(userOut.data['节点能力']['当前'].kind, 'user')
})

test('kol_guide 默认不带全量 SOP，includeSop=true 才带', async () => {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const guide = got.find(t => t.name === 'kol_guide')

  const lean = await guide.execute({ question: '红人下一步做什么', stage: '刚开完 kickoff' }, {})
  assert.equal(lean.ok, true)
  assert.equal('全量SOP' in lean.data, false, '默认不该下发 82KB 全量 SOP')
  assert.equal('基座能力' in lean.data, false, '默认不省 SOP 也不下发模块菜单')

  const full = await guide.execute({ question: '红人下一步做什么', stage: '刚开完 kickoff', includeSop: true }, {})
  assert.equal(Object.keys(full.data['全量SOP']).length, 14, '显式 true 才给 14 条')
})

test('门禁脚本 check-modules.mjs 退出码 0', () => {
  const r = spawnSync(process.execPath, ['scripts/check-modules.mjs'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, `门禁失败：\n${r.stdout}\n${r.stderr}`)
  assert.match(r.stdout, /modules 门禁通过：14 个节点/)
  assert.match(r.stdout, /daniel 2 \/ bot 4 \/ user 4 \/ gap 4/)
})
