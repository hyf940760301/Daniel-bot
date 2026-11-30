import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildPlan, closure, layerize, diffPlans, readySet } from '../lib/planner.js'

const dir = fileURLToPath(new URL('../packs/kol/', import.meta.url))
const dict = JSON.parse(readFileSync(dir + 'dict.json', 'utf8')).capabilities
const edges = JSON.parse(readFileSync(dir + 'edges.json', 'utf8')).edges

test('闭包包含全部硬前置', () => {
  const c = closure('2.4', edges)
  for (const id of ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '2.4']) assert.ok(c.has(id), `缺 ${id}`)
})

test('计划只含目标的前置闭包', () => {
  const p = buildPlan({ goal: '2.4', dict, edges })
  const ids = p.nodes.map(n => n.id)
  assert.ok(ids.includes('2.4'))
  assert.ok(!ids.includes('3.1'), '不该带出发首封')
})

test('已有名单时去掉找人步骤，保留落库', () => {
  const p = buildPlan({ goal: '2.4', dict, edges, have: ['2.1', '2.2', '2.3'] })
  const ids = p.nodes.map(n => n.id)
  assert.ok(!ids.includes('2.1'))
  assert.ok(!ids.includes('2.3'))
  assert.ok(ids.includes('2.4'))
})

test('分层：前置在低层，目标在高层', () => {
  const p = buildPlan({ goal: '2.4', dict, edges })
  const layerOf = id => p.layers.find(l => l.nodes.includes(id)).index
  assert.ok(layerOf('1.2') < layerOf('1.3'))
  assert.ok(layerOf('2.1') < layerOf('2.4'))
  assert.equal(layerOf('2.4'), Math.max(...p.layers.map(l => l.index)))
})

test('ready 集只含前置已完成的节点', () => {
  const p = buildPlan({ goal: '2.4', dict, edges, done: ['1.2'] })
  const ready = readySet(p.nodes, ['1.2'])
  assert.ok(!ready.includes('2.1'), '2.1 还在等 1.3')
  assert.ok(ready.includes('1.3'), '直接依赖 1.2 的应 ready')
})

test('重算给出增删，不重复', () => {
  const a = buildPlan({ goal: '2.4', dict, edges })
  const b = buildPlan({ goal: '2.4', dict, edges, have: ['2.1'] })
  const d = diffPlans(a, b, 1)
  assert.equal(d.version, 2)
  assert.ok(d.removed.includes('2.1'))
  assert.deepEqual(d.added, [])
})
