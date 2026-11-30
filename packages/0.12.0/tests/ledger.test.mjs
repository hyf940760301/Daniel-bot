import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openLedger, createOp, recordBatch, finishOp, resumable, missing, idemKey } from '../lib/ledger.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'ledger-'))

test('先记账：planned 行在批次之前就有', () => {
  const dir = tmp(); const db = openLedger(join(dir, 'l.db'))
  const op = createOp(db, { taskId: 't1', brandId: '4800025', listName: 'TEST', channelIds: ['a', 'b', 'c'] })
  assert.equal(op.duplicate, false)
  const row = db.prepare('SELECT status, expected_count, written_count FROM write_op WHERE op_id = ?').get(op.opId)
  assert.deepEqual({ ...row }, { status: 'planned', expected_count: 3, written_count: 0 })
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('崩溃注入：两批后中断，状态 partial，可续跑', () => {
  const dir = tmp(); const db = openLedger(join(dir, 'l.db'))
  const ids = Array.from({ length: 6 }, (_, i) => `c${i}`)
  const op = createOp(db, { taskId: 't1', brandId: '4800025', listName: 'TEST', channelIds: ids })
  recordBatch(db, { opId: op.opId, batchIndex: 0, channelIds: ids.slice(0, 3), okCount: 3, status: 'ok' })
  recordBatch(db, { opId: op.opId, batchIndex: 1, channelIds: ids.slice(3, 5), okCount: 2, status: 'ok' })
  const row = db.prepare('SELECT status, written_count FROM write_op WHERE op_id = ?').get(op.opId)
  assert.equal(row.status, 'partial')
  assert.equal(row.written_count, 5)
  assert.equal(resumable(db).length, 1)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('续跑只补差额', () => {
  const dir = tmp(); const db = openLedger(join(dir, 'l.db'))
  const ids = ['a', 'b', 'c', 'd']
  const op = createOp(db, { taskId: 't1', brandId: '1', listName: 'T', channelIds: ids })
  recordBatch(db, { opId: op.opId, batchIndex: 0, channelIds: ['a', 'b'], okCount: 2, status: 'ok' })
  assert.deepEqual(missing(ids, ['a', 'b']), ['c', 'd'])
  recordBatch(db, { opId: op.opId, batchIndex: 1, channelIds: ['c', 'd'], okCount: 2, status: 'ok' })
  const row = db.prepare('SELECT status, written_count FROM write_op WHERE op_id = ?').get(op.opId)
  assert.equal(row.status, 'done')
  assert.equal(row.written_count, 4)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('幂等：同目标集合重复登记不产生第二个 op', () => {
  const dir = tmp(); const db = openLedger(join(dir, 'l.db'))
  const a = createOp(db, { taskId: 't1', brandId: '1', listName: 'T', channelIds: ['x', 'y'] })
  const b = createOp(db, { taskId: 't2', brandId: '1', listName: 'T', channelIds: ['y', 'x'] })
  assert.equal(b.duplicate, true)
  assert.equal(a.opId, b.opId)
  assert.equal(a.idemKey, idemKey('1', undefined, ['y', 'x']))
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('终态不回退：done 之后再记批次要抛错', () => {
  const dir = tmp(); const db = openLedger(join(dir, 'l.db'))
  const op = createOp(db, { taskId: 't1', brandId: '1', listName: 'T', channelIds: ['a'] })
  recordBatch(db, { opId: op.opId, batchIndex: 0, channelIds: ['a'], okCount: 1, status: 'ok' })
  assert.equal(db.prepare('SELECT status FROM write_op WHERE op_id = ?').get(op.opId).status, 'done')
  assert.throws(() => recordBatch(db, { opId: op.opId, batchIndex: 1, channelIds: ['b'], okCount: 1, status: 'ok' }), /终态/)
  db.close(); rmSync(dir, { recursive: true, force: true })
})

test('失败批次不静默：partial + 错误留存', () => {
  const dir = tmp(); const db = openLedger(join(dir, 'l.db'))
  const op = createOp(db, { taskId: 't1', brandId: '1', listName: 'T', channelIds: ['a', 'b'] })
  recordBatch(db, { opId: op.opId, batchIndex: 0, channelIds: ['a'], okCount: 1, status: 'ok' })
  recordBatch(db, { opId: op.opId, batchIndex: 1, channelIds: ['b'], okCount: 0, status: 'failed', error: 'timeout' })
  const row = db.prepare('SELECT status, written_count FROM write_op WHERE op_id = ?').get(op.opId)
  assert.equal(row.status, 'partial')
  assert.equal(row.written_count, 1)
  const err = db.prepare("SELECT error FROM write_batch WHERE op_id = ? AND status = 'failed'").get(op.opId)
  assert.equal(err.error, 'timeout')
  db.close(); rmSync(dir, { recursive: true, force: true })
})
