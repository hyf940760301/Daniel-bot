import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeSmart, CONFIDENT } from '../lib/route-service.js'
import { loadDict } from '../lib/router.js'

const dict = loadDict()

test('高置信走词法，不调模型', async () => {
  let called = 0
  const r = await routeSmart('帮我找做智能眼镜测评的美国人', dict, { semantic: async () => { called++; return { ids: ['9.9'] } } })
  assert.equal(r.source, 'lexical')
  assert.equal(called, 0)
  assert.equal(r.capabilityId, '2.1')
})

test('低置信调模型，采纳其首选', async () => {
  const r = await routeSmart('这东西怎么弄', dict, { semantic: async () => ({ ids: ['1.2', '1.3'], missing: ['产品资料'], reason: 'x' }) })
  assert.equal(r.source, 'semantic')
  assert.equal(r.capabilityId, '1.2')
  assert.deepEqual(r.candidates.map(c => c.id), ['1.2', '1.3'])
})

test('模型判无关返回空', async () => {
  const r = await routeSmart('帮我订机票', dict, { semantic: async () => ({ ids: [] }) })
  assert.equal(r.capabilityId, null)
  assert.equal(r.reason, 'out_of_scope')
})

test('模型失败回退词法，不抛错', async () => {
  const r = await routeSmart('这东西怎么弄', dict, { semantic: async () => { throw new Error('timeout') } })
  assert.equal(r.source, 'lexical-fallback')
  assert.ok(r.error)
})

test('阈值常量稳定', () => { assert.equal(CONFIDENT, 0.45) })
