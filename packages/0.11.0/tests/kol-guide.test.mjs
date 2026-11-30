import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  KOL_NODES, KOL_PHASES, ownershipStats, locateNode, planNodes,
  cpmOf, judgeCpm, budgetOf, dailyOf, gapsOf, writeIntentOf, failureText,
} from '../lib/kol-guide.js'

test('阶段图：3 阶段 34 节点，归属 23/10/1', () => {
  assert.equal(KOL_PHASES.length, 3)
  assert.equal(KOL_NODES.length, 34)
  assert.deepEqual(ownershipStats(), { bot: 23, handoff: 10, gap: 1 })
  assert.equal(KOL_NODES[0].id, '1.1')
  assert.equal(KOL_NODES.at(-1).id, '3.19')
})

test('定位：常见问法都能落到节点', () => {
  assert.equal(locateNode('我想找做智能眼镜测评的美国人').id, '2.1')
  assert.equal(locateNode('他要 2000 美金一条，贵吗').id, '3.5')
  assert.equal(locateNode('帮我写封邮件').id, '3.1')
  assert.equal(locateNode('怎么把名单写进 Daniel').id, '2.7')
  assert.equal(locateNode('今天天气不错'), null)
})

test('计划：含两端，反向为空', () => {
  const p = planNodes('1.2', '2.7')
  assert.equal(p[0].id, '1.2')
  assert.equal(p.at(-1).id, '2.7')
  assert.deepEqual(planNodes('3.1', '1.1'), [])
})

test('CPM：用均播算，非法输入不硬算', () => {
  assert.equal(cpmOf(2000, 20000).cpm, 100)
  assert.equal(cpmOf(2000, 0).ok, false)
  assert.equal(cpmOf(undefined, 20000).ok, false)
  assert.equal(judgeCpm(100, 'youtube').band, 'low')
  assert.equal(judgeCpm(200, 'youtube').band, 'high')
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

test('缺口只有一条，写库意图带"不会改什么"', () => {
  assert.equal(gapsOf().length, 1)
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
