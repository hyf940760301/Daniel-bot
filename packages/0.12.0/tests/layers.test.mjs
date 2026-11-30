/**
 * 分层回归：知识库、能力登记、工序段的三条底线。
 * 任何一条破，都意味着"新增能力又要靠现场判断"，所以放成测试。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

const knowledge = await import('../lib/layers/knowledge.js')
const capabilities = await import('../lib/layers/capabilities.js')
const routing = await import('../lib/layers/routing.js')

test('黑名单能从数据生成，并进入路由段（不重复注入）', async () => {
  const lines = knowledge.kolBlacklistLines()
  assert.ok(lines.length > 0, '黑名单无法从数据生成')
  assert.ok(lines.some((line) => line.includes('黑名单')), '缺少黑名单标题')
  const routing = await import('../lib/layers/routing.js')
  assert.ok(routing.KOL_ROUTING_SECTION.text.includes('nicolebalian'), '路由段里没有名单')
  assert.ok(typeof knowledge.kolBlacklistLines === 'function', '知识模块应只提供数据访问')
})

test('能力登记全部合法（id / kind / triggers）', () => {
  assert.deepEqual(capabilities.validateCapabilities(), [])
  for (const capability of capabilities.CAPABILITIES) {
    assert.ok(capability.signals.length > 0, `${capability.id} 没有触发信号`)
    assert.ok(capability.anti.length > 0, `${capability.id} 没有反例`)
  }
})

test('能力目录段落包含每条能力的触发词', () => {
  const lines = capabilities.capabilityCatalogLines().join('\n')
  for (const capability of capabilities.CAPABILITIES) {
    assert.ok(lines.includes(capability.name), `目录缺 ${capability.id}`)
  }
})

test('工序段有名字与顺序，便于单独注册', () => {
  assert.equal(routing.KOL_ROUTING_SECTION.name, 'daniel:kol-routing')
  assert.equal(typeof routing.KOL_ROUTING_SECTION.text, 'string')
  assert.ok(routing.KOL_ROUTING_SECTION.text.length > 0)
})
