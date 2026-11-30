/**
 * 导师式引导（mentor）＋ kol_guide 首轮/次轮行为。
 *
 * 验收剧本（out/e2e-halliday-scenario.md）第 1、2 轮直接落在这两条上：
 *   · 第 1 轮只给全景和选项，不问出阶段不给全量计划；
 *   · 第 2 轮"刚开完 kickoff"落到 1.1 已完成、下一步 1.2。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { panorama, detectStage, stageOptions } from '../lib/mentor.js'
import { apply } from '../lib/index.js'

/** 注册全部工具，取 kol_guide（假 ctx，不碰网络与本地状态库）。 */
function kolGuide () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { trace: 'off' })
  const t = got.find(x => x.name === 'kol_guide')
  assert.ok(t, 'kol_guide 没注册上')
  return t
}

test('全景：三阶段齐全，每段内置／Daniel／外部都有内容', () => {
  const p = panorama()
  assert.equal(p.length, 3)
  assert.deepEqual(p.map(x => x.name), ['搜索前准备', '找红人', '红人建联'])
  for (const phase of p) {
    assert.ok(Array.isArray(phase.steps) && phase.steps.length > 0, `${phase.name} 缺步骤`)
    assert.ok(phase.steps.every(s => typeof s === 'string' && s.length > 0))
    assert.equal(phase.steps.length, phase.ids.length)
    assert.ok(phase.builtin.length >= 2 && phase.builtin.length <= 3, `${phase.name} 内置示例 ${phase.builtin.length} 条`)
    assert.ok(phase.daniel.length >= 1 && phase.daniel.length <= 2, `${phase.name} Daniel ${phase.daniel.length} 条`)
    assert.ok(phase.external.length >= 1 && phase.external.length <= 2, `${phase.name} 外部 ${phase.external.length} 条`)
  }
  // 步骤名同源于阶段图，不是另抄一份
  assert.equal(p[0].steps[0], '开启动会，定这轮要什么')
  assert.equal(p[0].steps.at(-1), '定检索策略和渠道范围')
  assert.ok(p[2].steps.includes('发首封'))
})

test('detectStage：刚开完 kickoff → 1.1 已完成、下一节点 1.2', () => {
  const r = detectStage('刚开完 kickoff')
  assert.ok(r)
  assert.equal(r.stage, 1)
  assert.equal(r.nodeId, '1.1')
  assert.deepEqual(r.done, ['1.1'])
  assert.equal(r.next.id, '1.2')
  assert.equal(r.next.name, '把 brief 拆成一页纸')
  assert.match(r.label, /1\.1/)
})

test('detectStage：已经在找人 → 2.1', () => {
  const r = detectStage('已经在找人')
  assert.ok(r)
  assert.equal(r.stage, 2)
  assert.equal(r.nodeId, '2.1')
  assert.equal(r.doing, '2.1')
  assert.equal(r.next.id, '2.1')
})

test('detectStage：还没开始 → 1.1（还没过，下一步还是 1.1）', () => {
  const r = detectStage('还没开始')
  assert.ok(r)
  assert.equal(r.stage, 1)
  assert.equal(r.nodeId, '1.1')
  assert.deepEqual(r.done, [])
  assert.equal(r.next.id, '1.1')
})

test('detectStage：不知道／无关的话 → null，不猜', () => {
  assert.equal(detectStage('不知道'), null)
  assert.equal(detectStage('不确定现在到哪一步'), null)
  assert.equal(detectStage('今天天气不错'), null)
  assert.equal(detectStage(''), null)
  assert.equal(detectStage(undefined), null)
})

test('detectStage：已发出首封 → 3.1 已完成、下一步 3.2', () => {
  const r = detectStage('已发出首封')
  assert.ok(r)
  assert.equal(r.stage, 3)
  assert.equal(r.nodeId, '3.1')
  assert.deepEqual(r.done, ['3.1'])
  assert.equal(r.next.id, '3.2')
})

test('阶段选项：4–5 条，前四条能原样回传识别，最后一条不猜', () => {
  const opts = stageOptions()
  assert.ok(opts.length >= 4 && opts.length <= 5, `${opts.length} 条`)
  assert.equal(new Set(opts).size, opts.length)
  assert.ok(opts.every(s => typeof s === 'string' && s.length > 0))
  for (const s of opts.slice(0, -1)) assert.ok(detectStage(s), `选项没被识别：${s}`)
  assert.equal(detectStage(opts.at(-1)), null)
})

test('kol_guide 不带 stage：给全景与选项，计划只到建议起点', async () => {
  const out = await kolGuide().execute(
    { question: '目前 Halliday 这个项目可能要开启红人的合作，所以我要做什么呢？' },
    {},
  )
  const d = out.data
  assert.equal(d.全景.length, 3)
  assert.ok(d.阶段选项.length >= 4)
  assert.equal(d.识别到的阶段.matched, false)
  // 节点列照给（路径卡要它），但语义仍是「先问阶段」：不给起点／终点，只给建议起点。
  // 2026-11-20：首轮缺节点列会让路径卡整卡消失，所以节点列与看板必须都在。
  assert.ok(Array.isArray(d.计划.节点), '首轮也要给节点列（路径卡靠它画）')
  assert.ok(d.计划.节点.length >= 1, `首轮节点列不能为空：${d.计划.节点.length}`)
  assert.ok(d.计划.节点.some(n => n.id === '1.1'), '建议起点 1.1 要在节点列里')
  assert.equal('起点' in d.计划, false, '首轮不声称「起点」（阶段还没确认）')
  assert.equal(d.计划.状态, '先问阶段，暂不给全量')
  assert.ok(d.计划.建议起点 && d.计划.建议起点.id)
  assert.equal(d.计划.建议起点.id, '1.1', '一句"要做点合作"不该把人带到找人那一步')
  // 2026-11-18 P0-2：红人链路类**可以**提「在哪一步」，但不再强制五拍、也不强求只问一个问题。
  assert.match(d.回答提示, /哪一步/, '红人链路类允许提「在哪一步」')
  assert.doesNotMatch(d.回答提示, /最后问|只问一个|先接住他的处境/, '不再强制固定句式／单个问题')
  // 保留原有字段
  for (const k of ['候选', '缺槽位', '判断来源', '缺口']) assert.ok(k in d, `缺字段 ${k}`)
})

test('回答提示按问题类型分流：洞察类不问「哪一步」，6 条问句不再逐字相同', async () => {
  /* 审计实测的 6 条问句（4 条洞察 ＋ 2 条红人链路）。旧版这 6 条拿到的「回答提示」
   * 逐字相同，都是"先讲三段…然后问『你现在到哪一步？』"，与系统提示"洞察类直接给结论"打架。 */
  const CASES = [
    { q: '这品牌声量怎么样', kind: '洞察' },
    { q: 'Reddit 上怎么评价我们', kind: '洞察' },
    { q: '帮我看看这个红人的频道数据怎么样', kind: '红人' },
    { q: '这个报价贵不贵', kind: '洞察' },
    { q: '帮我找20个做智能眼镜测评的红人', kind: '红人' },
    { q: '最近竞品有什么动静', kind: '洞察' },
  ]
  const hints = []
  for (const c of CASES) {
    const out = await kolGuide().execute({ question: c.q, workspace: 90002 }, {})
    const hint = out.data['回答提示']
    assert.equal(typeof hint, 'string', `${c.q}: 回答提示必须是字符串`)
    hints.push(hint)
    if (c.kind === '洞察') {
      assert.doesNotMatch(hint, /哪一步/, `${c.q}: 洞察类不该问阶段`)
      assert.match(hint, /结论|判断/, `${c.q}: 洞察类要先给结论或判断`)
      assert.doesNotMatch(hint, /阶段选项|全景|14 步/, `${c.q}: 洞察类不该套路径图`)
      // 调用提示也不能再写「本轮不许取数」，否则洞察类拿不到数据、只能报菜单
      const call = String(out.data['调用提示'] || '')
      assert.doesNotMatch(call, /不要调用检索类工具/, `${c.q}: 洞察类不该被禁止取数`)
      assert.match(call, /取数|数据结论/, `${c.q}: 洞察类应允许直接取数`)
      // 洞察类不提阶段：不只回答提示——调用提示、计划、定位、识别这些**指令/元数据**字段也不许出现。
      // （SOP 正文里的业务叙述不在检查范围：那是判据内容，不是给模型的回答指令。）
      for (const f of ['回答提示', '调用提示', '计划', '定位', '识别到的阶段']) {
        assert.doesNotMatch(JSON.stringify(out.data[f] ?? ''), /哪一步/, `${c.q}: 洞察类的「${f}」不该提「哪一步」`)
      }
    } else {
      assert.match(hint, /判据|门槛/, `${c.q}: 红人类要给判断依据`)
    }
  }
  assert.ok(new Set(hints).size >= 4, `回答提示不能逐字相同（实际 ${new Set(hints).size} 种）`)
})

test('kol_guide 不带 stage：调用提示明确本轮不许调检索类工具', async () => {
  const out = await kolGuide().execute({ question: '下一步呢' }, {})
  const hint = out.data.调用提示
  assert.equal(typeof hint, 'string', '调用提示 必须是字符串')
  assert.match(hint, /先问用户当前阶段/)
  assert.match(hint, /本轮不要调用检索类工具/)
})

test('kol_guide 带 stage：调用提示同样禁止直接调检索类工具', async () => {
  const out = await kolGuide().execute(
    { question: '刚开完 kickoff', stage: '刚开完 kickoff' },
    {},
  )
  const hint = out.data.调用提示
  assert.equal(typeof hint, 'string', '调用提示 必须是字符串')
  assert.match(hint, /不要调用检索类工具/)
  assert.match(hint, /用户没说开始找人前/)
  assert.match(hint, /2.3 个具体动作/)
})

test('kol_guide 带 stage：从 1.2 起给计划，1.1 不再出现', async () => {
  const out = await kolGuide().execute(
    { question: '刚开完 kickoff', stage: '刚开完 kickoff' },
    {},
  )
  const d = out.data
  assert.equal(d.识别到的阶段.matched, true)
  assert.equal(d.识别到的阶段.nodeId, '1.1')
  assert.equal(d.下一节点.id, '1.2')
  assert.equal(d.计划.起点, '1.2')
  assert.ok(d.计划.节点.some(n => n.id === '1.2'), '起点应在计划里')
  assert.ok(!d.计划.节点.some(n => n.id === '1.1'), '起点之前的节点应在计划外')
  assert.ok(d.计划.节点.some(n => n.id === '2.4'), '默认终点是 2.4（写进 Daniel 名单）')
  assert.ok(d.计划.就绪.includes('1.2'))
  assert.equal(d.全景.length, 3)
  assert.ok(d.阶段选项.length >= 4)
})

test('kol_guide 第 5 轮：找人这句话不问阶段，不给建议起点与全量计划', async () => {
  const out = await kolGuide().execute(
    { question: '帮我找做智能眼镜测评的美国人' },
    {},
  )
  const d = out.data
  // 2026-11-19：问题类型分类层落地后，search 属于「不问阶段」的类型（12 类里的第 4 类）。
  // 旧口径会在这里塞一个「建议起点 2.1」，等价于用阶段卡代替找人计划；新口径明确不给。
  assert.equal(d.问题类型.id, 'search')
  assert.equal(d.问题类型.适用阶段, '否')
  assert.equal(d.下一节点.id, '2.1', '定位仍落到找人这一步')
  assert.deepEqual(d.计划, { 不适用: '这是数据/执行类问题，不需要阶段' }, '非阶段类的计划是「不适用」，不带建议起点')
  assert.equal('建议起点' in d.计划, false, '非阶段类不许给建议起点')
  assert.equal('阶段选项' in d, false, '非阶段类不许给阶段选项')
  assert.equal(d.识别到的阶段.matched, false)
})

test('kol_guide 显式起点 2.1：从这一步起到终点，前面的按已过处理', async () => {
  const out = await kolGuide().execute(
    { question: '下一步呢', from: '2.1' },
    {},
  )
  const d = out.data
  assert.equal(d.计划.起点, '2.1')
  assert.ok(d.计划.节点.some(n => n.id === '2.1'), '起点必须在计划里')
  assert.ok(d.计划.就绪.includes('2.1'))
  assert.ok(!d.计划.节点.some(n => n.id === '1.3'), '起点之前的强前置不该回头')
  assert.ok(d.计划.节点.some(n => n.id === '2.4'), '终点 2.4 在计划里')
})

test('kol_guide 显式起点 3.2：超过默认终点时按起点收口，计划不空', async () => {
  const out = await kolGuide().execute(
    { question: '已经发出首封了', from: '3.2' },
    {},
  )
  const d = out.data
  assert.equal(d.计划.起点, '3.2')
  assert.equal(d.计划.终点, '3.2', '起点已在默认终点之后，终点跟着收到这一步')
  assert.ok(d.计划.节点.some(n => n.id === '3.2'))
  assert.ok(!d.计划.节点.some(n => n.id === '3.1'))
})
