/**
 * 写入账本（G5 的地基）。
 *
 * 为什么需要它：`lists.add-items` 按批写、没有"移除成员"接口、进程一退内存计划就没了。
 * 没有账本，写到第 2 批崩了，就不知道写到哪、也撤不掉。
 *
 * 规则（见 specs/G5-WRITE-LEDGER.md）：
 *   ① 先写 planned 行，再发请求；
 *   ② 每批完成同事务更新；
 *   ③ 终态不回退。
 */
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS write_op (
  op_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  brand_id TEXT NOT NULL,
  list_id TEXT,
  list_name TEXT NOT NULL,
  channel_ids TEXT NOT NULL,
  expected_count INTEGER NOT NULL,
  written_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  idem_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS write_batch (
  op_id TEXT NOT NULL,
  batch_index INTEGER NOT NULL,
  channel_ids TEXT NOT NULL,
  ok_count INTEGER NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  PRIMARY KEY (op_id, batch_index)
);
`

const TERMINAL = new Set(['done', 'failed', 'cancelled'])

/** 幂等键：同品牌 + 同名单 + 同成员集合 → 同一个键。 */
export function idemKey (brandId, listId, channelIds) {
  const sorted = [...channelIds].map(String).sort()
  return createHash('sha256').update(`${brandId}|${listId ?? ''}|${sorted.join(',')}`).digest('hex')
}

/** 打开（或新建）账本。 */
export function openLedger (path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(SCHEMA)
  return db
}

/**
 * 登记一次写入意图（先记账，再动手）。
 * @param {DatabaseSync} db 账本
 * @param {{taskId:string,brandId:string,listId?:string,listName:string,channelIds:string[]}} input 目标
 * @returns {{opId:string,idemKey:string,duplicate:boolean}}
 */
export function createOp (db, input) {
  const key = idemKey(input.brandId, input.listId, input.channelIds)
  const exists = db.prepare('SELECT op_id, status FROM write_op WHERE idem_key = ?').get(key)
  if (exists) return { opId: exists.op_id, idemKey: key, duplicate: true }
  const opId = randomUUID()
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO write_op
    (op_id, task_id, brand_id, list_id, list_name, channel_ids, expected_count, written_count, status, idem_key, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,0,'planned',?,?,?)`)
    .run(opId, input.taskId, input.brandId, input.listId ?? null, input.listName,
      JSON.stringify(input.channelIds), input.channelIds.length, key, now, now)
  return { opId, idemKey: key, duplicate: false }
}

/**
 * 记一批结果（同事务更新 op 的计数与状态）。
 * @param {DatabaseSync} db 账本
 * @param {{opId:string,batchIndex:number,channelIds:string[],okCount:number,status:'ok'|'failed',error?:string}} batch 批次
 */
export function recordBatch (db, batch) {
  const op = db.prepare('SELECT status FROM write_op WHERE op_id = ?').get(batch.opId)
  if (!op) throw new Error(`账本里没有这个写入：${batch.opId}`)
  if (TERMINAL.has(op.status)) throw new Error(`写入已是终态（${op.status}），不能再记批次`)
  const now = new Date().toISOString()
  db.exec('BEGIN')
  try {
    db.prepare(`INSERT INTO write_batch (op_id, batch_index, channel_ids, ok_count, status, error)
      VALUES (?,?,?,?,?,?)`)
      .run(batch.opId, batch.batchIndex, JSON.stringify(batch.channelIds), batch.okCount, batch.status, batch.error ?? null)
    const total = db.prepare('SELECT COALESCE(SUM(ok_count),0) AS n FROM write_batch WHERE op_id = ? AND status = ?').get(batch.opId, 'ok').n
    const expected = db.prepare('SELECT expected_count FROM write_op WHERE op_id = ?').get(batch.opId).expected_count
    const status = total >= expected ? 'done' : 'partial'
    db.prepare('UPDATE write_op SET written_count = ?, status = ?, updated_at = ? WHERE op_id = ?').run(total, status, now, batch.opId)
    db.exec('COMMIT')
    return { written: total, expected, status }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** 置终态（只允许从非终态进入）。 */
export function finishOp (db, opId, status, listId) {
  const op = db.prepare('SELECT status FROM write_op WHERE op_id = ?').get(opId)
  if (!op) throw new Error(`账本里没有这个写入：${opId}`)
  if (TERMINAL.has(op.status)) return { changed: false, status: op.status }
  db.prepare('UPDATE write_op SET status = ?, list_id = COALESCE(?, list_id), updated_at = ? WHERE op_id = ?')
    .run(status, listId ?? null, new Date().toISOString(), opId)
  return { changed: true, status }
}

/**
 * 回读对账：以名单实际人数为准，决定终态。
 *
 * 为什么必须有：崩溃那批可能"请求已发出、响应没回来"——账本只记确认过的批次，
 * 会少算；只有回读名单才能知道到底写进去几个。
 * @param {DatabaseSync} db 账本
 * @param {string} opId 写入编号
 * @param {number} actualCount 回读到的实际人数
 * @returns {{status:string, written:number, expected:number}}
 */
export function reconcile (db, opId, actualCount) {
  const op = db.prepare('SELECT expected_count, status FROM write_op WHERE op_id = ?').get(opId)
  if (!op) throw new Error(`账本里没有这个写入：${opId}`)
  const status = actualCount >= op.expected_count ? 'done' : 'partial'
  db.prepare('UPDATE write_op SET written_count = ?, status = ?, updated_at = ? WHERE op_id = ?')
    .run(actualCount, status, new Date().toISOString(), opId)
  return { status, written: actualCount, expected: op.expected_count }
}

/** 找可续跑的写入（崩溃后重启用）。 */
export function resumable (db) {
  return db.prepare("SELECT * FROM write_op WHERE status IN ('planned','partial','running') ORDER BY created_at").all()
    .map(row => ({ ...row, channel_ids: JSON.parse(row.channel_ids) }))
}

/** 差集：目标成员 - 已存在成员（回读后只补差额）。 */
export function missing (channelIds, existing) {
  const have = new Set(existing.map(String))
  return channelIds.filter(id => !have.has(String(id)))
}
