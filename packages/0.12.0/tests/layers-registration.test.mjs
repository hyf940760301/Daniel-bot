/**
 * 注册层测试：三段提示词是否真的注册、失败是否可见。
 *
 * 为什么单独测：知识/能力这类"写在提示里"的能力，失败时没有任何外部表现——
 * 模型看起来只是"不知道"，没人能发现。这里把"注册成功"和"失败可见"都钉住。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

const knowledge = await import('../lib/layers/knowledge.js')
const capabilities = await import('../lib/layers/capabilities.js')
const { apply } = await import('../lib/index.js')

/** 造一个能记录段落的假上下文。 */
function fakeCtx () {
  const sections = []
  return {
    sections,
    ctx: { systemPrompt: { section: (s) => sections.push(s) } },
  }
}

/** 临时捕获 console.log，验证失败时有输出。 */
function captureLog (fn) {
  const lines = []
  const original = console.log
  console.log = (...args) => { lines.push(args.join(' ')) }
  try {
    const value = fn()
    return { value, lines }
  } finally {
    console.log = original
  }
}

test('能力目录：注册成功时段落名与顺序正确', () => {
  const { sections, ctx } = fakeCtx()
  const ok = capabilities.registerCapabilityCatalog(ctx)
  assert.equal(ok, true)
  const section = sections.find((s) => s.name === 'daniel:capabilities')
  assert.ok(section, '没有注册 daniel:capabilities')
  assert.equal(section.order, 30)
  assert.ok(Array.isArray(section.text) && section.text.length > 0)
})

test('能力目录：宿主没给 systemPrompt 时必须报错而不是静默', () => {
  const { value, lines } = captureLog(() => capabilities.registerCapabilityCatalog({}))
  assert.equal(value, false)
  assert.ok(lines.some((line) => line.includes('[daniel]')), '失败时没有任何日志')
})

test('工序段：apply 注册 daniel:kol-routing，且名单在段内', () => {
  const { sections, ctx } = fakeCtx()
  apply({ ...ctx, tools: { register () {} } }, { trace: 'off' })
  const routing = sections.find((s) => s.name === 'daniel:kol-routing')
  assert.ok(routing, '没有注册 daniel:kol-routing')
  assert.equal(routing.order, 60)
  assert.ok(routing.text.includes('nicolebalian'), '路由段里没有黑名单')
})

test('工序段：没有 systemPrompt 时 apply 不抛错', () => {
  assert.doesNotThrow(() => {
    apply({ tools: { register () {} } }, { trace: 'off' })
  })
})
