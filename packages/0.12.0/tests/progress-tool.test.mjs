/**
 * kol_progress：把节点状态记进**本地**状态库（不写 Daniel）。
 *
 * 这里测的是工具出口的契约（注册名、参数、返回话术），不是 state.js 的规则本身；
 * 规则仍由 state.js 负责，所以「done 回退」「skipped 只能到 done」都按它的报错走。
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openState, getNodeStatuses, getTask } from '../lib/state.js'

const { apply } = await import('../lib/index.js')

const tools = new Map()
apply({ tools: { register: (t) => tools.set(t.name, t) } }, { trace: 'off' })
const kolProgress = tools.get('kol_progress')

let dir
let dbPath

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kol-progress-tool-'))
  dbPath = join(dir, 'state.db')
  process.env.DANIEL_BOT_STATE_DB = dbPath
})

afterEach(() => {
  delete process.env.DANIEL_BOT_STATE_DB
  rmSync(dir, { recursive: true, force: true })
})

/** 直接读回状态库（不是再调一次工具），确认真的落盘了。 */
function readBack (taskId) {
  const db = openState(dbPath)
  try {
    return { task: getTask(db, taskId), statuses: getNodeStatuses(db, taskId) }
  } finally {
    db.close()
  }
}

function auditCount () {
  const db = openState(dbPath)
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM audit_event').get().n
  } finally {
    db.close()
  }
}

test('工具已注册；正常标记 done 后能读回 done', async () => {
  assert.ok(kolProgress, 'kol_progress 应该注册在插件里')
  assert.match(kolProgress.description, /只改本地进度，不写 Daniel/)
  assert.match(kolProgress.description, /不要替用户判定/)
  assert.deepEqual(kolProgress.parameters.required, ['taskId', 'nodeId', 'status'])

  const out = await kolProgress.execute({
    taskId: 'task-1', nodeId: '2.1', status: 'done', brandId: '3690002',
  })
  assert.equal(out.ok, true)
  assert.equal(out.data.节点, '2.1')
  assert.equal(out.data.状态, 'done')
  assert.equal(out.data.之前, '未标记')
  assert.deepEqual(out.data.任务进度.done, ['2.1'])
  assert.deepEqual(out.data.任务进度.skipped, [])

  const back = readBack('task-1')
  assert.equal(back.statuses['2.1'], 'done')
  assert.equal(back.task.brandId, '3690002')
})

test('未知任务：自动建任务，再把节点记下来', async () => {
  assert.equal(existsSync(dbPath), false, '一开始没有状态库')

  const out = await kolProgress.execute({ taskId: 'brand-new', nodeId: '1.1', status: 'doing' })
  assert.equal(out.ok, true)
  assert.equal(out.data.之前, '未标记')

  const back = readBack('brand-new')
  assert.ok(back.task, '任务应自动建好')
  assert.equal(back.statuses['1.1'], 'doing')
})

test('非法 status：拒绝，且库里什么都没变（新库也不会被创建）', async () => {
  await kolProgress.execute({ taskId: 'task-2', nodeId: '1.1', status: 'doing' })
  const before = readBack('task-2').statuses
  const auditsBefore = auditCount()

  // status 的枚举在 DSH 类型化工具层就校验，非法值到不了 execute；但拒绝必须发生在任何写之前。
  await assert.rejects(
    () => kolProgress.execute({ taskId: 'task-2', nodeId: '1.1', status: 'finished' }),
    (error) => {
      assert.equal(error.code, 'INVALID_ARGS')
      assert.match(error.message, /status/)
      return true
    },
  )
  assert.deepEqual(readBack('task-2').statuses, before, '节点状态不能被改')
  assert.equal(auditCount(), auditsBefore, '不该多写一条审计')

  const fresh = join(dir, 'fresh.db')
  process.env.DANIEL_BOT_STATE_DB = fresh
  await assert.rejects(
    () => kolProgress.execute({ taskId: 't', nodeId: '1.1', status: 'whatever' }),
    (error) => error.code === 'INVALID_ARGS',
  )
  assert.equal(existsSync(fresh), false, '非法状态不该顺手建库')
})

test('done 回退：拒绝并给人话原因，进度仍停在 done', async () => {
  await kolProgress.execute({ taskId: 'task-3', nodeId: '2.1', status: 'done' })
  const before = readBack('task-3').statuses

  const out = await kolProgress.execute({ taskId: 'task-3', nodeId: '2.1', status: 'doing' })
  assert.equal(out.ok, false)
  assert.match(out.error.message, /完成是终态/)
  assert.match(out.error.message, /不能改回/)
  assert.ok(!/\n\s+at\s/.test(out.error.message), '不能把调用栈抛给模型')
  assert.deepEqual(readBack('task-3').statuses, before, '被拒后进度不变')
  assert.equal(readBack('task-3').statuses['2.1'], 'done')
})

test('skipped 的规则也由 state.js 说了算：只能再推进到完成', async () => {
  await kolProgress.execute({ taskId: 'task-4', nodeId: '1.3', status: 'skipped' })
  assert.deepEqual(readBack('task-4').statuses, { '1.3': 'skipped' })

  const back = await kolProgress.execute({ taskId: 'task-4', nodeId: '1.3', status: 'doing' })
  assert.equal(back.ok, false)
  assert.match(back.error.message, /跳过只能再推进到完成/)
  assert.deepEqual(back.data ?? {}, {}, '被拒时不该给出一份假进度')
  assert.equal(readBack('task-4').statuses['1.3'], 'skipped')

  const done = await kolProgress.execute({ taskId: 'task-4', nodeId: '1.3', status: 'done' })
  assert.equal(done.ok, true)
  assert.equal(done.data.之前, 'skipped')
  assert.equal(readBack('task-4').statuses['1.3'], 'done')
})
