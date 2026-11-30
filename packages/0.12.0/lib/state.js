/**
 * 画板进度持久化（见 specs/L0-CONTRACTS.md §三 状态模型）。
 *
 * 为什么需要它：画板的进度原先只在内存里，进程一退就全没了；
 * 节点状态落 SQLite 后，重启能接着上次的进度继续。
 *
 * 规则：
 *   ① done/skipped 只由用户动作写入，本模块不做任何推断；
 *   ② 终态不回退：done 不能改回去；skipped 只能再推进到 done；
 *   ③ node_state 以 (task_id, node_id) 为主键，重复写是更新；
 *   ④ 每次节点状态变化同事务写一条 audit_event（action='node_status'）。
 */
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 节点状态的唯一合法集合（L0 §三）。 */
export const NODE_STATUSES = Object.freeze(['pending', 'doing', 'done', 'skipped', 'blocked'])

const STATUS = new Set(NODE_STATUSES)
const SCHEMA_VERSION = '1'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS task (
  task_id TEXT PRIMARY KEY,
  brand_id TEXT,
  goal TEXT,
  plan_version INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS node_state (
  task_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (task_id, node_id)
);
CREATE TABLE IF NOT EXISTS plan_snap (
  task_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, version)
);
CREATE TABLE IF NOT EXISTS audit_event (
  event_id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT,
  action TEXT NOT NULL,
  target TEXT,
  payload TEXT
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
`

/** 打开（或新建）状态库；已存在的库不会被重建。 */
export function openState (path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(SCHEMA)
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('schemaVersion', SCHEMA_VERSION)
  return db
}

/**
 * 建任务。同 taskId 重复创建是幂等空操作（重启后重放不会覆盖已有进度）。
 * @param {DatabaseSync} db 状态库
 * @param {{taskId:string,brandId?:string|null,goal?:string|null}} input 任务
 * @returns {{taskId:string,created:boolean,status:string,planVersion:number}}
 */
export function createTask (db, input = {}) {
  const taskId = requireText(input.taskId, 'taskId')
  const brandId = optionalText(input.brandId, 'brandId')
  const goal = optionalText(input.goal, 'goal')

  const existing = taskRow(db, taskId)
  if (existing) {
    return { taskId, created: false, status: existing.status, planVersion: existing.plan_version ?? 1 }
  }

  const now = new Date().toISOString()
  const planVersion = 1
  transaction(db, () => {
    db.prepare(`INSERT INTO task (task_id, brand_id, goal, plan_version, status, created_at, updated_at)
      VALUES (?,?,?,?,'open',?,?)`)
      .run(taskId, brandId, goal, planVersion, now, now)
    writeAudit(db, {
      actor: 'user',
      action: 'task_create',
      target: taskId,
      payload: { taskId, brandId, goal },
    })
  })
  return { taskId, created: true, status: 'open', planVersion }
}

/**
 * 读任务（重启后恢复用）。
 * @returns {{taskId:string,brandId:string|null,goal:string|null,planVersion:number|null,status:string,createdAt:string|null,updatedAt:string|null}|null}
 */
export function getTask (db, taskId) {
  requireText(taskId, 'taskId')
  const row = taskRow(db, taskId)
  if (!row) return null
  return {
    taskId: row.task_id,
    brandId: row.brand_id,
    goal: row.goal,
    planVersion: row.plan_version,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * 写一个节点的状态。
 *
 * 只接受调用方（用户动作）给出的目标状态——本函数既不推断"前置都完成了就自动 done"，
 * 也不把 blocked 自动改回 pending。
 * @param {DatabaseSync} db 状态库
 * @param {{taskId:string,nodeId:string,status:string,actor?:string}} input 变更
 * @returns {{taskId:string,nodeId:string,before:string|null,after:string,changed:boolean}}
 */
export function setNodeStatus (db, input = {}) {
  const taskId = requireText(input.taskId, 'taskId')
  const nodeId = requireText(input.nodeId, 'nodeId')
  const status = input.status
  if (!STATUS.has(status)) {
    throw new Error(`节点状态只能是 ${NODE_STATUSES.join('|')}，收到：${String(status)}`)
  }
  if (!taskRow(db, taskId)) throw new Error(`任务不存在：${taskId}`)

  const row = db.prepare('SELECT status FROM node_state WHERE task_id = ? AND node_id = ?').get(taskId, nodeId)
  const before = row?.status ?? null
  if (before === status) {
    return { taskId, nodeId, before, after: status, changed: false }
  }

  if (before === 'done') {
    throw new Error(`节点 ${nodeId} 已是 done，终态不回退（收到 ${status}）`)
  }
  if (before === 'skipped' && status !== 'done') {
    throw new Error(`节点 ${nodeId} 已 skipped，只能推进到 done（收到 ${status}）`)
  }

  const now = new Date().toISOString()
  const actor = optionalText(input.actor, 'actor') ?? 'user'
  transaction(db, () => {
    db.prepare(`INSERT INTO node_state (task_id, node_id, status, updated_at)
      VALUES (?,?,?,?)
      ON CONFLICT (task_id, node_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`)
      .run(taskId, nodeId, status, now)
    db.prepare('UPDATE task SET updated_at = ? WHERE task_id = ?').run(now, taskId)
    writeAudit(db, {
      actor,
      action: 'node_status',
      target: `${taskId}:${nodeId}`,
      payload: { taskId, nodeId, before, after: status },
    })
  })
  return { taskId, nodeId, before, after: status, changed: true }
}

/**
 * 读一个任务的全部节点状态。
 * @returns {Record<string,string>} nodeId → status
 */
export function getNodeStatuses (db, taskId) {
  requireText(taskId, 'taskId')
  const rows = db.prepare('SELECT node_id, status FROM node_state WHERE task_id = ? ORDER BY node_id').all(taskId)
  const out = {}
  for (const row of rows) out[row.node_id] = row.status
  return out
}

/**
 * 存一份计划快照（同一 task + version 重复存是覆盖，不新增行）。
 * @param {DatabaseSync} db 状态库
 * @param {{taskId:string,version:number,payload:object|string}} input 快照
 * @returns {{taskId:string,version:number,created:boolean}}
 */
export function savePlan (db, input = {}) {
  const taskId = requireText(input.taskId, 'taskId')
  const version = input.version
  if (!Number.isInteger(version) || version < 1) throw new Error(`计划版本必须是正整数，收到：${String(version)}`)
  if (input.payload === undefined || input.payload === null) throw new Error('计划快照缺少 payload')
  if (!taskRow(db, taskId)) throw new Error(`任务不存在：${taskId}`)

  const payload = typeof input.payload === 'string' ? input.payload : JSON.stringify(input.payload)
  const exists = db.prepare('SELECT 1 AS n FROM plan_snap WHERE task_id = ? AND version = ?').get(taskId, version)
  db.prepare(`INSERT INTO plan_snap (task_id, version, payload, created_at)
    VALUES (?,?,?,?)
    ON CONFLICT (task_id, version) DO UPDATE SET payload = excluded.payload`)
    .run(taskId, version, payload, new Date().toISOString())
  return { taskId, version, created: !exists }
}

/**
 * 取最新一份计划快照。
 * @returns {{taskId:string,version:number,payload:any,createdAt:string}|null}
 */
export function latestPlan (db, taskId) {
  requireText(taskId, 'taskId')
  const row = db.prepare(`SELECT task_id, version, payload, created_at FROM plan_snap
    WHERE task_id = ? ORDER BY version DESC LIMIT 1`).get(taskId)
  if (!row) return null
  return {
    taskId: row.task_id,
    version: row.version,
    payload: parsePayload(row.payload),
    createdAt: row.created_at,
  }
}

/**
 * 更新任务的当前计划版本。版本只进不退（回退会让"最新计划"指向旧快照）。
 * @param {DatabaseSync} db 状态库
 * @param {string} taskId 任务
 * @param {number} version 新版本号
 * @returns {{taskId:string,planVersion:number,changed:boolean}}
 */
export function setPlanVersion (db, taskId, version) {
  requireText(taskId, 'taskId')
  if (!Number.isInteger(version) || version < 1) throw new Error(`计划版本必须是正整数，收到：${String(version)}`)
  const task = taskRow(db, taskId)
  if (!task) throw new Error(`任务不存在：${taskId}`)

  const current = task.plan_version ?? 0
  if (version < current) throw new Error(`计划版本不能回退：当前 ${current}，收到 ${version}`)
  if (version === current) return { taskId, planVersion: current, changed: false }

  db.prepare('UPDATE task SET plan_version = ?, updated_at = ? WHERE task_id = ?')
    .run(version, new Date().toISOString(), taskId)
  return { taskId, planVersion: version, changed: true }
}

// ---- 内部 ----

function taskRow (db, taskId) {
  return db.prepare('SELECT * FROM task WHERE task_id = ?').get(taskId)
}

function requireText (value, name) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} 必须是非空字符串`)
  return value
}

function optionalText (value, name) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error(`${name} 必须是字符串`)
  return value
}

function writeAudit (db, { actor, action, target, payload }) {
  db.prepare(`INSERT INTO audit_event (event_id, at, actor, action, target, payload)
    VALUES (?,?,?,?,?,?)`)
    .run(randomUUID(), new Date().toISOString(), actor, action, target, JSON.stringify(payload))
}

function transaction (db, fn) {
  db.exec('BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function parsePayload (text) {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
