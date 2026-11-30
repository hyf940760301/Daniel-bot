#!/usr/bin/env node
/**
 * G5 · 写入账本门禁（替代占位的 G4）
 *
 * 验的是：写到一半崩了，账本知道写到哪；重启能只补差额；不重复写；失败不静默。
 * 默认跑本地假写入器（不碰 Daniel）；`--live` 才走真接口（需人工确认，不在 CI 跑）。
 *
 * 用法：node daniel-bot/app/tests/g5-write-ledger-gate.mjs [--live]
 * 退出码：0 = 六条全过；1 = 有失败。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'
import { Gate } from './lib/gate.mjs'

const LEDGER = fileURLToPath(new URL('../../packages/0.12.0/lib/ledger.js', import.meta.url))
const { openLedger, createOp, recordBatch, finishOp, resumable, missing, reconcile } = await import(pathToFileURL(LEDGER).href)

const gate = new Gate('G5', '写入账本门禁')
const dir = mkdtempSync(join(tmpdir(), 'g5-'))
const listFile = join(dir, 'fake-list.json')
const dbFile = join(dir, 'ledger.db')

/** 假写入器：把 channel 写进文件，可按批崩溃/失败。 */
function fakeAdd (channels, { crashAfterBatch, failBatch, batchNo }) {
  if (failBatch === batchNo) throw new Error(`模拟第 ${batchNo} 批失败`)
  if (crashAfterBatch === batchNo) {
    // 先写一半再崩：模拟"请求已发出、响应没回来"
    const half = channels.slice(0, Math.ceil(channels.length / 2))
    const state = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []
    writeFileSync(listFile, JSON.stringify([...new Set([...state, ...half])]))
    throw Object.assign(new Error('模拟进程崩溃'), { crash: true })
  }
  const state = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []
  const next = [...new Set([...state, ...channels])]
  writeFileSync(listFile, JSON.stringify(next))
  return channels.length
}

/** 一次写入流程：批次 = 10，遇崩/失败返回状态。 */
function runOnce (db, opId, channels, opts = {}) {
  const batches = []
  for (let i = 0; i < channels.length; i += 10) batches.push(channels.slice(i, i + 10))
  const startIndex = opts.startIndex ?? 0
  let written = 0
  for (let i = 0; i < batches.length; i++) {
    const batchIndex = startIndex + i
    const batchNo = i + 1
    try {
      const ok = fakeAdd(batches[i], { ...opts, batchNo })
      recordBatch(db, { opId, batchIndex, channelIds: batches[i], okCount: ok, status: 'ok' })
      written += ok
    } catch (error) {
      if (error.crash) return { written, crashedAt: batchNo }
      recordBatch(db, { opId, batchIndex, channelIds: batches[i], okCount: 0, status: 'failed', error: error.message })
      return { written, failedAt: batchNo }
    }
  }
  return { written }
}

const ids = Array.from({ length: 33 }, (_, i) => `UC${String(i + 1).padStart(3, '0')}`)
let db = openLedger(dbFile)
const op = createOp(db, { taskId: 'g5', brandId: '4800025', listId: '8700001', listName: 'TEST-KOL-LEDGER-2026-11', channelIds: ids })

// G5-1/2：第 2 批后崩溃（第 2 批一半落盘），账本应为 partial，written=10
const first = runOnce(db, op.opId, ids, { crashAfterBatch: 2 })
const row1 = db.prepare('SELECT status, written_count FROM write_op WHERE op_id = ?').get(op.opId)
gate.check('G5-2 崩溃后账本状态正确（partial，已记 10）', {
  expected: 'status=partial，written_count=10',
  actual: `status=${row1.status}，written_count=${row1.written_count}，崩在第 ${first.crashedAt} 批`,
  ok: row1.status === 'partial' && row1.written_count === 10,
})

// 模拟重启：新连接 → 回读已有 → 只补差额
db.close()
db = openLedger(dbFile)
const pending = resumable(db)
const existing = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []
const todo = missing(ids, existing)
const maxBatch = db.prepare('SELECT COALESCE(MAX(batch_index), -1) AS m FROM write_batch WHERE op_id = ?').get(op.opId).m
const resumed = runOnce(db, op.opId, todo, { startIndex: maxBatch + 1 })
const finalState = JSON.parse(readFileSync(listFile, 'utf8'))
reconcile(db, op.opId, finalState.length)
const row2 = db.prepare('SELECT status, written_count FROM write_op WHERE op_id = ?').get(op.opId)

gate.check('G5-1 崩溃重启后无重复，最终人数 = 期望', {
  expected: `33 人且无重复`,
  actual: `${finalState.length} 人，唯一 ${new Set(finalState).size}，status=${row2.status}`,
  ok: finalState.length === 33 && new Set(finalState).size === 33 && row2.status === 'done',
})
gate.check('G5-4 续跑只补差额', {
  expected: `重启时待补 ${33 - existing.length} 人`,
  actual: `已有 ${existing.length}，待补 ${todo.length}，续跑写入 ${resumed.written}`,
  ok: todo.length === 33 - existing.length && resumed.written === todo.length,
})

// G5-3 幂等：同目标再登记不产生新 op
const dup = createOp(db, { taskId: 'g5-2', brandId: '4800025', listId: '8700001', listName: 'TEST-KOL-LEDGER-2026-11', channelIds: ids })
gate.check('G5-3 幂等键生效（同一集合第二次不新建 op）', {
  expected: 'duplicate=true 且 op 不变',
  actual: `duplicate=${dup.duplicate}，opId 相同=${dup.opId === op.opId}`,
  ok: dup.duplicate === true && dup.opId === op.opId,
})

// G5-5 失败不静默：新 op，第 2 批失败
const op2 = createOp(db, { taskId: 'g5-3', brandId: '4800025', listId: '8700001', listName: 'TEST-KOL-LEDGER-2026-11', channelIds: ['A1', 'A2', 'A3'] })
const failed = runOnce(db, op2.opId, ['A1', 'A2', 'A3'], { failBatch: 1 })
const row3 = db.prepare('SELECT status, written_count FROM write_op WHERE op_id = ?').get(op2.opId)
const errRow = db.prepare("SELECT error FROM write_batch WHERE op_id = ? AND status = 'failed'").get(op2.opId)
gate.check('G5-5 单批失败：状态 partial 且错误留存', {
  expected: 'status=partial，error 非空',
  actual: `status=${row3.status}，written=${row3.written_count}，error=${errRow?.error ?? '无'}`,
  ok: row3.status === 'partial' && Boolean(errRow?.error),
})

// G5-6 回读不一致可发现：人为改名单后，差集不为空
const tampered = [...finalState.slice(0, 30), 'INTRUDER']
writeFileSync(listFile, JSON.stringify(tampered))
const diff = missing(ids, tampered)
gate.check('G5-6 人为改动后可发现差异（差集非空）', {
  expected: '差集 = [UC031, UC032, UC033]',
  actual: JSON.stringify(diff),
  ok: diff.length === 3 && diff.join(',') === 'UC031,UC032,UC033',
})

db.close()
rmSync(dir, { recursive: true, force: true })

const failedCount = gate.finish()
process.exit(failedCount === 0 ? 0 : 1)
