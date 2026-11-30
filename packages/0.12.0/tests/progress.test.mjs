import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planWithProgress } from '../lib/progress.js'
import { openState, setNodeStatus } from '../lib/state.js'

const dir = fileURLToPath(new URL('../packs/kol/', import.meta.url))
const dict = JSON.parse(readFileSync(dir + 'dict.json', 'utf8')).capabilities
const edges = JSON.parse(readFileSync(dir + 'edges.json', 'utf8')).edges
const tmp = () => mkdtempSync(join(tmpdir(), 'prog-'))

test('新任务：版本 1，节点全部未完成', () => {
  const d = tmp(); const dbPath = join(d, 's.db')
  const r = planWithProgress({ taskId: 't1', brandId: '4800025', goal: '2.4', dict, edges, dbPath })
  assert.equal(r.version, 1)
  assert.deepEqual(r.statuses, {})
  assert.ok(r.plan.nodes.length > 0)
  rmSync(d, { recursive: true, force: true })
})

test('已完成前置后，计划里这些节点仍显示为已完成状态', () => {
  const d = tmp(); const dbPath = join(d, 's.db')
  const db = openState(dbPath)
  db.exec("INSERT INTO task (task_id,brand_id,goal,plan_version,status,created_at,updated_at) VALUES ('t1','1','2.4',1,'open','x','x')")
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'done' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.2', status: 'done' })
  db.close()
  const r = planWithProgress({ taskId: 't1', brandId: '1', goal: '2.4', dict, edges, dbPath })
  assert.equal(r.statuses['1.1'], 'done')
  assert.equal(r.version, 1, '还没有快照，第一版就是 1')
  rmSync(d, { recursive: true, force: true })
})

test('跳过节点不进入计划', () => {
  const d = tmp(); const dbPath = join(d, 's.db')
  const db = openState(dbPath)
  db.exec("INSERT INTO task (task_id,brand_id,goal,plan_version,status,created_at,updated_at) VALUES ('t1','1','2.4',1,'open','x','x')")
  setNodeStatus(db, { taskId: 't1', nodeId: '1.3', status: 'skipped' })
  db.close()
  const r = planWithProgress({ taskId: 't1', brandId: '1', goal: '2.4', dict, edges, dbPath })
  assert.ok(!r.plan.nodes.some(n => n.id === '1.3'))
  rmSync(d, { recursive: true, force: true })
})

test('第二次计划给出去掉/新增的差异', () => {
  const d = tmp(); const dbPath = join(d, 's.db')
  planWithProgress({ taskId: 't1', brandId: '1', goal: '2.4', dict, edges, dbPath })
  const second = planWithProgress({ taskId: 't1', brandId: '1', goal: '2.4', dict, edges, have: ['2.1', '2.3'], dbPath })
  assert.ok(second.diff, '第二版应有 diff')
  assert.ok(second.diff.removed.includes('2.1'))
  assert.ok(second.diff.removed.includes('2.3'))
  assert.equal(second.version, 2)
  rmSync(d, { recursive: true, force: true })
})
