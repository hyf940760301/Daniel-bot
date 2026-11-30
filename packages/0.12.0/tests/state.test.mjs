import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  openState, createTask, getTask, setNodeStatus, getNodeStatuses,
  savePlan, latestPlan, setPlanVersion, NODE_STATUSES,
} from '../lib/state.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'state-'))
const dbPath = dir => join(dir, 'state.db')
const auditCount = (db, action = 'node_status') =>
  db.prepare('SELECT COUNT(*) AS n FROM audit_event WHERE action = ?').get(action).n

test('建表：任务/节点/快照/审计/元数据都在，重开不重建', () => {
  const dir = tmp()
  let db = openState(dbPath(dir))
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name)
  for (const t of ['task', 'node_state', 'plan_snap', 'audit_event', 'meta']) {
    assert.ok(names.includes(t), `缺表 ${t}`)
  }
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schemaVersion'").get().value, '1')
  db.close()

  // 重启：同一路径再开一次，不抛错、不重复写 meta
  db = openState(dbPath(dir))
  const metaRows = db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key = 'schemaVersion'").get().n
  assert.equal(metaRows, 1)
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('建任务：默认 open、版本 1，重复创建不覆盖已有任务', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  const created = createTask(db, { taskId: 't1', brandId: '4800025', goal: '2.4' })
  assert.deepEqual(created, { taskId: 't1', created: true, status: 'open', planVersion: 1 })
  const task = getTask(db, 't1')
  assert.equal(task.taskId, 't1')
  assert.equal(task.brandId, '4800025')
  assert.equal(task.goal, '2.4')
  assert.equal(task.planVersion, 1)
  assert.equal(task.status, 'open')
  assert.ok(task.createdAt && task.updatedAt)

  const again = createTask(db, { taskId: 't1', brandId: 'other', goal: 'other' })
  assert.equal(again.created, false)
  assert.equal(getTask(db, 't1').goal, '2.4')
  assert.equal(auditCount(db, 'task_create'), 1)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('状态流转：pending→doing→blocked→doing→done，读回 Record', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1', brandId: 'b1', goal: 'g' })

  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'pending' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.2', status: 'doing' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'doing' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'blocked' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'doing' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'done' })

  assert.deepEqual(getNodeStatuses(db, 't1'), { '1.1': 'done', '1.2': 'doing' })
  assert.deepEqual(getNodeStatuses(db, 'missing'), {})
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('终态不回退：done 改成 doing/pending/blocked 都抛错，状态与审计不变', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'doing' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'done' })
  const audits = auditCount(db)

  for (const status of ['doing', 'pending', 'blocked']) {
    assert.throws(() => setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status }), /终态/)
  }
  assert.equal(getNodeStatuses(db, 't1')['1.1'], 'done')
  assert.equal(auditCount(db), audits)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('skipped 只能推进到 done', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  setNodeStatus(db, { taskId: 't1', nodeId: '2.1', status: 'skipped' })
  assert.throws(() => setNodeStatus(db, { taskId: 't1', nodeId: '2.1', status: 'doing' }), /skipped/)
  assert.throws(() => setNodeStatus(db, { taskId: 't1', nodeId: '2.1', status: 'pending' }), /skipped/)

  const res = setNodeStatus(db, { taskId: 't1', nodeId: '2.1', status: 'done' })
  assert.equal(res.changed, true)
  assert.equal(getNodeStatuses(db, 't1')['2.1'], 'done')
  assert.throws(() => setNodeStatus(db, { taskId: 't1', nodeId: '2.1', status: 'skipped' }), /终态/)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('同状态重复写是空操作：不新增行、不写审计', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  setNodeStatus(db, { taskId: 't1', nodeId: '3.1', status: 'done' })
  const audits = auditCount(db)
  const res = setNodeStatus(db, { taskId: 't1', nodeId: '3.1', status: 'done' })
  assert.deepEqual(res, { taskId: 't1', nodeId: '3.1', before: 'done', after: 'done', changed: false })
  assert.equal(auditCount(db), audits)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('重复写同一节点是更新不是新增：(task_id,node_id) 只有一行', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  setNodeStatus(db, { taskId: 't1', nodeId: '4.1', status: 'pending' })
  setNodeStatus(db, { taskId: 't1', nodeId: '4.1', status: 'doing' })
  setNodeStatus(db, { taskId: 't1', nodeId: '4.1', status: 'blocked' })
  const rows = db.prepare('SELECT status FROM node_state WHERE task_id = ? AND node_id = ?').all('t1', '4.1')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'blocked')
  assert.equal(auditCount(db), 3)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('非法入参拒绝：状态白名单、未知任务、空 id、非正版本', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })

  assert.throws(() => setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'finished' }),
    /pending\|doing\|done\|skipped\|blocked/)
  assert.throws(() => setNodeStatus(db, { taskId: 'missing', nodeId: '1.1', status: 'doing' }), /任务不存在/)
  assert.throws(() => setNodeStatus(db, { taskId: '', nodeId: '1.1', status: 'doing' }), /taskId/)
  assert.throws(() => setNodeStatus(db, { taskId: 't1', nodeId: '  ', status: 'doing' }), /nodeId/)
  assert.throws(() => createTask(db, {}), /taskId/)
  assert.throws(() => savePlan(db, { taskId: 't1', version: 0, payload: {} }), /正整数/)
  assert.throws(() => savePlan(db, { taskId: 't1', version: 1 }), /payload/)
  assert.throws(() => savePlan(db, { taskId: 'missing', version: 1, payload: {} }), /任务不存在/)
  assert.throws(() => setPlanVersion(db, 't1', 0), /正整数/)
  assert.throws(() => setPlanVersion(db, 'missing', 1), /任务不存在/)
  assert.deepEqual(NODE_STATUSES, ['pending', 'doing', 'done', 'skipped', 'blocked'])
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('重启后读回：节点状态、计划版本、最新快照都在', () => {
  const dir = tmp()
  let db = openState(dbPath(dir))
  createTask(db, { taskId: 't1', brandId: 'b1', goal: 'g' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'done' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.2', status: 'skipped' })
  setNodeStatus(db, { taskId: 't1', nodeId: '2.1', status: 'doing' })
  savePlan(db, { taskId: 't1', version: 1, payload: { nodes: ['1.1'] } })
  savePlan(db, { taskId: 't1', version: 2, payload: { nodes: ['1.1', '1.2'] } })
  setPlanVersion(db, 't1', 2)
  db.close()

  db = openState(dbPath(dir)) // 模拟进程重启
  assert.deepEqual(getNodeStatuses(db, 't1'), { '1.1': 'done', '1.2': 'skipped', '2.1': 'doing' })
  assert.equal(getTask(db, 't1').goal, 'g')
  assert.equal(getTask(db, 't1').planVersion, 2)
  const latest = latestPlan(db, 't1')
  assert.equal(latest.version, 2)
  assert.deepEqual(latest.payload, { nodes: ['1.1', '1.2'] })
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('审计：每次变化一条 node_status，payload 含 before/after 与操作者', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'doing' })
  setNodeStatus(db, { taskId: 't1', nodeId: '1.1', status: 'done', actor: 'jack' })
  assert.equal(auditCount(db), 2)

  const last = db.prepare(`SELECT * FROM audit_event WHERE action = 'node_status'
    ORDER BY rowid DESC LIMIT 1`).get()
  assert.equal(last.actor, 'jack')
  assert.equal(last.action, 'node_status')
  assert.equal(last.target, 't1:1.1')
  assert.deepEqual(JSON.parse(last.payload), {
    taskId: 't1', nodeId: '1.1', before: 'doing', after: 'done',
  })
  const first = db.prepare(`SELECT payload FROM audit_event WHERE action = 'node_status'
    ORDER BY rowid ASC LIMIT 1`).get()
  assert.deepEqual(JSON.parse(first.payload), {
    taskId: 't1', nodeId: '1.1', before: null, after: 'doing',
  })
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('plan 快照：latest 取最高版本、旧版本保留、同版本覆盖', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  assert.equal(latestPlan(db, 't1'), null)

  const v1 = savePlan(db, { taskId: 't1', version: 1, payload: { nodes: ['a'] } })
  assert.deepEqual(v1, { taskId: 't1', version: 1, created: true })
  const v2 = savePlan(db, { taskId: 't1', version: 2, payload: '{"nodes":["a","b"]}' })
  assert.equal(v2.created, true)

  assert.deepEqual(latestPlan(db, 't1').payload, { nodes: ['a', 'b'] })
  assert.equal(latestPlan(db, 't1').version, 2)
  // 旧版本仍在，可回查
  const old = db.prepare('SELECT payload FROM plan_snap WHERE task_id = ? AND version = 1').get('t1')
  assert.deepEqual(JSON.parse(old.payload), { nodes: ['a'] })

  // 同版本重存：覆盖、不新增行
  const again = savePlan(db, { taskId: 't1', version: 2, payload: { nodes: ['a'] } })
  assert.equal(again.created, false)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plan_snap WHERE task_id = ?').get('t1').n, 2)
  assert.deepEqual(latestPlan(db, 't1').payload, { nodes: ['a'] })
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('计划版本只进不退：同版本幂等，回退抛错', () => {
  const dir = tmp(); const db = openState(dbPath(dir))
  createTask(db, { taskId: 't1' })
  assert.deepEqual(setPlanVersion(db, 't1', 2), { taskId: 't1', planVersion: 2, changed: true })
  assert.deepEqual(setPlanVersion(db, 't1', 2), { taskId: 't1', planVersion: 2, changed: false })
  assert.throws(() => setPlanVersion(db, 't1', 1), /不能回退/)
  assert.equal(getTask(db, 't1').planVersion, 2)
  db.close(); rmSync(dir, { recursive: true, force: true })
})
