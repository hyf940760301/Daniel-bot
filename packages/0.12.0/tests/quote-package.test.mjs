import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quoteAdvice } from '../lib/kol-guide.js'

/** Tech It Easy 实测口径：1 长 + 1 短 + 60 天授权，内容费 2000，授权 406，长视频均播 20800。 */
test('套餐与授权：只给一个结论价，不分两档', () => {
  const a = quoteAdvice({ quote: 2000, avgViews: 20800, authFee: 406, authDays: 60, longCount: 1, shortCount: 1 })
  assert.equal(a.内容费CPM, 96.2)
  assert.equal(a.含授权CPM, 115.7)
  assert.equal(a.基准, 100)
  // 单一结论：让授权打包进 2000，而不是"2000 含授权 / 或 1800 + 授权"两个选项
  assert.equal(a.建议.总价, 2000)
  assert.equal(a.建议.授权费, 0)
  assert.equal(a.建议.CPM, 96.2)
  assert.match(a.建议.一句话, /打包进 2000/)
  assert.doesNotMatch(a.建议.一句话, /或/)
})

test('授权费吃掉余量时，建议总价压回基准', () => {
  const a = quoteAdvice({ quote: 2600, avgViews: 20800, authFee: 406, authDays: 60 })
  assert.equal(a.基准, 100)
  assert.ok(a.建议.总价 <= 2080, `建议总价应回到基准内，实际 ${a.建议.总价}`)
  assert.equal(a.建议.CPM, 100)
})

test('不传授权费时，行为与原来一致', () => {
  const a = quoteAdvice({ quote: 2000, avgViews: 20800 })
  assert.equal(a.建议.总价, 2000)
  assert.equal(a.建议.授权费, 0)
})
