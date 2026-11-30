import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  KOL_NODES, KOL_PHASES, ownershipStats, locateNode, planNodes, foldNodeId, LEGACY_NODE_MAP,
  cpmOf, judgeCpm, budgetOf, dailyOf, gapsOf, writeIntentOf, failureText,
} from '../lib/kol-guide.js'

test('阶段图：3 阶段 14 节点，三段 3/4/7，归属 4/2/4/4（gap ≥ 4）', () => {
  assert.equal(KOL_PHASES.length, 3)
  assert.equal(KOL_NODES.length, 14)
  // 用户／外部伙伴的活不再算成 bot：user 4（1.1 开会、2.3 内审、3.1 发送、3.4 提报签署），
  // gap 4（1.3 TT/IG 频道数据、3.5 寄样与样机、3.6 UTM 与发布、3.7 请款）。
  assert.deepEqual(ownershipStats(), { bot: 4, daniel: 2, user: 4, gap: 4 })
  assert.equal(KOL_NODES[0].id, '1.1')
  assert.equal(KOL_NODES.at(-1).id, '3.7')
  // 每段节点数：准备 3 / 找人 4 / 建联 7
  const perPhase = KOL_PHASES.map(p => KOL_NODES.filter(n => n.phase === p.id).length)
  assert.deepEqual(perPhase, [3, 4, 7])
})

test('节点名：动词 + 对象，不含内部缩写（FAB/UTM/bump）', () => {
  // 2026-11-18：节点名改用 SOP 章节原话后，guideline / preview / KOL list 是
  // 业务同事日常在用的说法，不再算术语；内部的 FAB/UTM/bump 仍然禁止。
  const banned = ['FAB', 'UTM', 'bump']
  for (const n of KOL_NODES) {
    for (const word of banned) {
      assert.ok(!n.name.toLowerCase().includes(word.toLowerCase()), `${n.id} 的名称含禁用术语「${word}」：${n.name}`)
    }
    // 名称里不该出现英文缩写（大写两字母以上）；「brief」这类通用词不算缩写
    // KOL 是 SOP 原话（「KOL list 内部审核」），允许；其它连续大写仍禁。
    assert.ok(!/[A-Z]{2,}/.test(n.name.replace(/KOL/g, '')), `${n.id} 的名称含英文缩写：${n.name}`)
  }
})

test('旧编号折算：34 节点时代的编号能折到新编号并带说明', () => {
  assert.deepEqual(foldNodeId('3.12'), {
    id: '3.5', merged: true, from: '3.12', note: '（已合并到 3.5 寄样与 review guideline）',
  })
  assert.equal(foldNodeId('2.9').id, '2.2')   // 查邮箱能不能送达 → 补资料并按门槛筛
  assert.equal(foldNodeId('1.6').id, '1.3')   // 确认渠道范围 → 定检索策略和渠道范围
  assert.equal(foldNodeId('3.19').id, '3.7')  // 入库复用 → 效果复盘、请款与资源累积
  // 新编号永远优先：3.4 现在是「合同与内部立项」，不能折回旧含义（回信处理）
  assert.deepEqual(foldNodeId('3.4'), { id: '3.4', merged: false })
  // 认不出来的原样返回，不瞎折
  assert.deepEqual(foldNodeId('9.9'), { id: '9.9', merged: false })
  assert.equal(foldNodeId('').id, '')
  // 映射表覆盖旧 34 个编号，且目标都落在新 14 个节点里
  const ids = new Set(KOL_NODES.map(n => n.id))
  assert.equal(Object.keys(LEGACY_NODE_MAP).length, 34)
  for (const [from, to] of Object.entries(LEGACY_NODE_MAP)) {
    assert.ok(ids.has(to), `旧 ${from} 折到了不存在的节点 ${to}`)
  }
})

test('定位：常见问法都能落到节点', () => {
  assert.equal(locateNode('我想找做智能眼镜测评的美国人').id, '2.1')
  assert.equal(locateNode('他要 2000 美金一条，贵吗').id, '3.3')
  assert.equal(locateNode('帮我写封邮件').id, '3.1')
  assert.equal(locateNode('怎么把名单写进 Daniel').id, '2.4')
  assert.equal(locateNode('帮我建个 UTM 链接').id, '3.6')
  assert.equal(locateNode('这条短链在哪生成').id, '3.6')
  assert.equal(locateNode('今天天气不错'), null)
})

test('计划：含两端，反向为空', () => {
  const p = planNodes('1.2', '2.4')
  assert.equal(p[0].id, '1.2')
  assert.equal(p.at(-1).id, '2.4')
  assert.deepEqual(planNodes('3.1', '1.1'), [])
})

test('CPM 判断读本机数值；本机文件只覆盖同名平台', async () => {
  const { fileURLToPath } = await import('node:url')
  process.env.DANIEL_BOT_VALUES = fileURLToPath(new URL('./fixtures/kol-values.json', import.meta.url))
  const m = await import('../lib/kol-guide.js')
  const { baseOf, resetValuesCache } = await import('../lib/values.js')
  resetValuesCache()
  assert.equal(baseOf('youtube'), 70)
  assert.equal(baseOf('youtube', true), 90)
  assert.equal(m.judgeCpm(70, 'youtube').band, 'low')
  assert.equal(m.judgeCpm(120, 'youtube').band, 'high')
  // 内置表本身不被本机文件改掉
  assert.equal(m.CPM_BASE.youtube.normal, 100)
})

test('CPM 基准：本机没文件时用 SOP 内置表，三个平台各判低于／区间内／高于基准', async () => {
  delete process.env.DANIEL_BOT_VALUES
  const { baseOf, resetValuesCache } = await import('../lib/values.js')
  const { judgeCpm } = await import('../lib/kol-guide.js')
  resetValuesCache()

  // SOP 186–201：YT 100/120、INS 30/50、TT 30/50（美元/千次播放）
  assert.equal(baseOf('youtube'), 100)
  assert.equal(baseOf('youtube', true), 120)
  assert.equal(baseOf('instagram'), 30)
  assert.equal(baseOf('instagram', true), 50)
  assert.equal(baseOf('tiktok'), 30)
  assert.equal(baseOf('tiktok', true), 50)

  const cases = [
    ['youtube', 80, 100, 'low'],
    ['youtube', 120, 100, 'fair'],
    ['youtube', 200, 100, 'high'],
    ['instagram', 20, 30, 'low'],
    ['instagram', 40, 30, 'fair'],
    ['instagram', 60, 30, 'high'],
    ['tiktok', 20, 30, 'low'],
    ['tiktok', 40, 30, 'fair'],
    ['tiktok', 60, 30, 'high'],
  ]
  for (const [platform, value, base, band] of cases) {
    const r = judgeCpm(value, platform)
    assert.equal(r.band, band, `${platform} CPM ${value} 应判 ${band}，实际 ${r.band}`)
    assert.equal(r.base, base, `${platform} 的基准应为 ${base}`)
    assert.ok(typeof r.advice === 'string' && r.advice.trim().length > 0, `${platform} CPM ${value} 缺建议`)
    assert.notEqual(r.band, 'unknown', `${platform} CPM ${value} 不该是 unknown`)
  }

  // Q4 旺季用另一档：YT 120 / INS 50 / TT 50
  assert.equal(judgeCpm(120, 'youtube', true).band, 'low')
  assert.equal(judgeCpm(50, 'instagram', true).band, 'low')
  assert.equal(judgeCpm(50, 'tiktok', true).band, 'low')
  // 算不出来的输入仍然 unknown（这不是「没基准」，是输入不合法）
  assert.equal(judgeCpm(NaN, 'youtube').band, 'unknown')
  // 平台不在表里才没有基准
  assert.equal(judgeCpm(10, 'xiaohongshu').band, 'unknown')
})

test('CPM：用均播算，非法输入不硬算', async () => {
  delete process.env.DANIEL_BOT_VALUES
  const { resetValuesCache } = await import('../lib/values.js')
  resetValuesCache()
  assert.equal(cpmOf(2000, 20000).cpm, 100)
  assert.equal(cpmOf(2000, 0).ok, false)
  assert.equal(cpmOf(undefined, 20000).ok, false)
  // 没有本机文件也照样给档位（用 SOP 内置表），不是 unknown
  assert.equal(judgeCpm(100, 'youtube').band, 'low')
  assert.equal(judgeCpm(100, 'youtube').base, 100)
})

test('预算：超了给两个选项，不写"必须"', () => {
  const r = budgetOf({ count: 20, budget: 20000, quote: 2000 })
  assert.equal(r.fits, false)
  assert.equal(r.options.length, 2)
  assert.ok(r.options.every(o => !o.includes('必须')))
})

test('每日发送量：没成功率给出说法而不是数字', () => {
  assert.equal(dailyOf(10, 0).daily, null)
  assert.match(dailyOf(10, 0).note, /让用户给/)
  assert.equal(dailyOf(10, 0.1).daily, 20)
})

test('缺口 4 条：TT/IG 频道数据、寄样与样机、UTM 与发布、请款；写库意图带"不会改什么"', () => {
  const gaps = gapsOf()
  assert.equal(gaps.length, 4)
  assert.deepEqual(gaps.map(g => g.id), ['1.3', '3.5', '3.6', '3.7'])
  for (const g of gaps) {
    assert.ok(typeof g.note === 'string' && g.note.trim().length > 5, `${g.id} 的缺口说明太短`)
  }
  const w = writeIntentOf({ brand: 'Halliday', brandId: '3690002', listName: 'L1', count: 34, fields: ['频道'] })
  assert.equal(w.需要确认, true)
  assert.ok(w.不会改动.some(s => s.includes('不会删')))
})

test('失败提示：人话，不出现"请"与错误码', () => {
  for (const k of ['login', 'search', 'empty', 'enrich', 'write', 'mismatch', 'idle']) {
    const msg = failureText(k, { market: 'US', total: 62, missing: 8, written: 33, expected: 34, jobId: 'j1' })
    assert.ok(msg.length > 5)
    assert.ok(!msg.includes('请'), `${k}: ${msg}`)
    assert.ok(!/ERR_|error code/i.test(msg))
  }
})
