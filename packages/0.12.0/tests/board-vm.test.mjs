import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildPlan, loadEdges } from '../lib/planner.js'
import { toBoardVM, diffLine } from '../lib/board-vm.js'

const dir = fileURLToPath(new URL('../packs/kol/', import.meta.url))
const dict = JSON.parse(readFileSync(dir + 'dict.json', 'utf8')).capabilities
const edges = loadEdges()

test('每层都有节点，节点字段齐全', () => {
  const vm = toBoardVM(buildPlan({ goal: '2.4', dict, edges }))
  assert.ok(vm.layers.length >= 5)
  for (const l of vm.layers) for (const n of l.nodes) {
    assert.ok(n.id && n.name && n.owner && n.status)
    assert.equal(typeof n.gap, 'boolean')
  }
})

test('状态：done / doing / blocked 三种都能出现', () => {
  const plan = buildPlan({ goal: '2.4', dict, edges })
  const vm1 = toBoardVM(plan, { done: ['1.1'], current: '1.2' })
  const flat = vm1.layers.flatMap(l => l.nodes)
  assert.equal(flat.find(n => n.id === '1.1').status, 'done')
  assert.equal(flat.find(n => n.id === '1.2').status, 'doing')
  assert.equal(flat.find(n => n.id === '2.1').status, 'blocked')
})

test('归属同源：看板 owner 取 modules 执行口径，1.1/2.3 是 user、1.3 是 gap', () => {
  const vm = toBoardVM(buildPlan({ goal: '2.4', dict, edges }))
  const flat = vm.layers.flatMap(l => l.nodes)
  // 2026-11-19 裁决：dict.owner 保留给「谁主做」，看板输出改取 modules 的执行口径，
  // 与 kol_guide 的「节点能力.kind」同源；所以 1.1 不再是 external，1.3 明确是 gap。
  assert.deepEqual(flat.filter(n => n.gap).map(n => n.id), ['1.3'], '2.4 这条链上只有 1.3（TT/IG 渠道数据）是缺口')
  const danielNode = flat.find(x => x.id === '2.1')
  assert.equal(danielNode.owner, 'daniel')
  assert.ok(danielNode.danielHint, '2.1 是 Daniel 节点，应带 danielHint')
  const botNode = flat.find(x => x.id === '2.2')
  assert.equal(botNode.owner, 'bot')
  assert.equal(botNode.danielHint, undefined)
  const userNode = flat.find(x => x.id === '1.1')
  assert.equal(userNode.owner, 'user', '1.1 开会由用户做，执行口径是 user')
  assert.equal(flat.find(x => x.id === '2.3').owner, 'user', '2.3 内审签字是用户做')
})

test('diff 文案人话', () => {
  assert.equal(diffLine({ removed: ['2.1', '2.2', '2.3'], added: [] }), '去掉 3 步')
  assert.equal(diffLine({ added: ['1.4'], removed: [] }), '新增 1 步')
  assert.equal(diffLine(null), null)
})
