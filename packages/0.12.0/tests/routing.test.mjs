/**
 * 路由回归：自由提问能不能稳定落到正确能力；拿不准时是否交回给人。
 * 保守策略的效果在这里被钉住——猜错比多问一句贵。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

const { routeQuestion } = await import('../lib/layers/matcher.js')

/** 构造断言：期望落到某条能力。 */
function expectRun (question, capabilityId) {
  const result = routeQuestion(question)
  assert.equal(result.decision, 'run', `${question} → 期望 run，实际 ${result.reason}`)
  assert.equal(result.capabilityId, capabilityId, `${question} → 期望 ${capabilityId}，实际 ${result.capabilityId}`)
}

/** 构造断言：期望交回给人。 */
function expectAsk (question) {
  const result = routeQuestion(question)
  assert.equal(result.decision, 'ask', `${question} → 期望 ask，实际 run ${result.capabilityId}`)
}

test('声量/SOV 类提问落到声量能力', () => {
  expectRun('Halliday 美国近 90 天的声量份额是多少', 'sov')
  expectRun('Halliday 和竞品的声量份额', 'sov')
  // 同一句里"竞品"与"占比"分属两个能力：按保守策略应反问，而不是猜一个。
  assert.equal(routeQuestion('我们和竞品的曝光占比').decision, 'ask')
})

test('找人类提问落到红人发现', () => {
  expectRun('帮我找 20 个做 3D 打印的红人', 'kol-chain')
  expectRun('给我一批 YouTube 达人候选', 'kol-chain')
})

test('品牌清单类提问落到品牌与工作区', () => {
  expectRun('jack 工作区下有几个品牌', 'brand-insight')
  expectRun('Halliday 是什么品类、竞品是谁', 'brand-insight')
})

test('黑名单类提问落到黑名单能力', () => {
  expectRun('目前哪些红人合作有风险', 'kol-blacklist')
  expectRun('有没有踩过雷的红人', 'kol-blacklist')
})

test('完全没命中时交回给人', () => {
  expectAsk('你好')
  expectAsk('今天天气怎么样')
})

test('两条能力分数接近时交回给人（保守策略）', () => {
  const result = routeQuestion('红人名单和声量都看一下')
  assert.equal(result.decision, 'ask')
  // 一句话里有两件事：可能判"分数接近"，也可能判"多意图"，两者都算交给用户。
  assert.ok(['ambiguous', 'multi-intent'].includes(result.reason), `未识别的 reason: ${result.reason}`)
})
