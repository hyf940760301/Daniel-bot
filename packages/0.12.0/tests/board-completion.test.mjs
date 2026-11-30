/**
 * 看板「完成数」回归（2026-11-20）。
 *
 * 缺陷现象：地图已经定位在 2.1，三列列头却都写「完成 0」。根因不是定位，而是
 * `看板` 只下发 `定位` 与节点列，没有带「哪些节点已经过去」——列头没有可统计的集合。
 *
 * 这个文件钉住三件事：
 *   ① 定位 2.1 时，`看板.已完成` 恰为 1.1–1.3，三列完成数 3/0/0；
 *   ② 定位 1.1 时，`看板.已完成` 是空数组，三列全 0（不能把后面的节点算完成）；
 *   ③ 定位之后（含定位自己）绝不出现在已完成里；`kol_guide` 回执里的
 *      `看板.已完成` 与 `计划.按已过处理` 同源。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardPayload } from '../lib/board-payload.js'
import { KOL_NODES } from '../lib/kol-guide.js'
import { apply } from '../lib/index.js'

/** 三个阶段各自的节点，按看板执行顺序（3 / 4 / 7）。 */
const COLUMNS = ['1', '2', '3'].map(phase => KOL_NODES.filter(node => node.phase === phase))

/**
 * 用看板下发的已完成集合算三列完成数（与客户端列头同一口径：完成 + 跳过）。
 * @param done - `看板.已完成` 里的节点编号。
 * @returns the three columns' completed counts.
 */
function completedByColumn (done) {
  const set = new Set(done)
  return COLUMNS.map(nodes => nodes.filter(node => set.has(node.id)).length)
}

/** 看板节点的 id 列表，按节点列自己的顺序。 */
function nodeIds (board) {
  return board.计划.节点.map(node => node.id)
}

test('定位 2.1：已完成恰为 1.1–1.3，三列完成数 3/0/0', () => {
  const board = boardPayload({ goal: '2.4', current: '2.1' })

  assert.equal(board.定位.id, '2.1')
  assert.deepEqual(board.已完成, ['1.1', '1.2', '1.3'], '定位之前的 1.1／1.2／1.3 才算完成')
  assert.deepEqual(board.计划.已完成, board.已完成, '计划子对象与顶层同源')
  assert.deepEqual(completedByColumn(board.已完成), [3, 0, 0], '三列完成数必须是 3/0/0')

  // 定位自己不是「已完成」；定位之后的节点一个都不许标完成。
  for (const id of ['2.1', '2.2', '2.3', '2.4']) {
    assert.ok(!board.已完成.includes(id), `${id} 在定位之后（或是定位自己），不许算完成`)
  }

  // 节点状态与完成集合一致：done / now / todo 三态各就各位。
  const byId = new Map(board.计划.节点.map(node => [node.id, node]))
  for (const id of ['1.1', '1.2', '1.3']) {
    assert.equal(byId.get(id).状态, 'done', `${id} 应是 done`)
    assert.equal(byId.get(id).ready, false, `${id} 已完成，不该再算「就绪」`)
  }
  assert.equal(byId.get('2.1').状态, 'now', '2.1 是当前步')
  assert.equal(byId.get('2.1').ready, true, '当前步应就绪')
  assert.deepEqual(board.计划.就绪, ['2.1'], '就绪集合只留当前步，不含已完成的 1.x')
  for (const id of ['2.2', '2.3', '2.4']) {
    assert.equal(byId.get(id).状态, 'todo', `${id} 应是未开始`)
    assert.equal(byId.get(id).ready, false, `${id} 未开始，不该就绪`)
  }
  assert.deepEqual(nodeIds(board).sort(), ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '2.4'])
})

test('定位 1.1：已完成为空数组，三列全 0，后面的节点一个都不算完成', () => {
  const board = boardPayload({ goal: '2.4', current: '1.1' })

  assert.deepEqual(board.已完成, [], '1.1 是第一步，前面没有已完成的节点')
  assert.deepEqual(board.计划.已完成, [])
  assert.deepEqual(completedByColumn(board.已完成), [0, 0, 0], '定位 1.1 时三列完成数必须全 0')

  const byId = new Map(board.计划.节点.map(node => [node.id, node]))
  assert.equal(byId.get('1.1').状态, 'now')
  for (const id of ['1.2', '1.3', '2.1', '2.2', '2.3', '2.4']) {
    assert.ok(!board.已完成.includes(id), `${id} 在 1.1 之后，绝不能被标成完成`)
    assert.equal(byId.get(id).状态, 'todo', `${id} 应是未开始`)
  }
})

test('定位 2.2：已完成只多出 2.1，阶段二计 1 个，阶段三仍 0', () => {
  const board = boardPayload({ goal: '2.4', current: '2.2' })

  assert.deepEqual(board.已完成, ['1.1', '1.2', '1.3', '2.1'])
  assert.deepEqual(completedByColumn(board.已完成), [3, 1, 0])
  for (const id of ['2.2', '2.3', '2.4']) {
    assert.ok(!board.已完成.includes(id), `${id} 在定位之后（或是定位自己），不许算完成`)
  }
})

test('kol_guide 回执：看板.已完成与计划.按已过处理同源，定位 2.1 时为 1.1–1.3', async () => {
  const got = []
  apply({ tools: { register: tool => got.push(tool) } }, { trace: 'off' })
  const guide = got.find(tool => tool.name === 'kol_guide')
  assert.ok(guide, 'kol_guide 没注册上')

  const out = await guide.execute(
    { question: '我有一个 Halliday 的项目，要启动红人合作', stage: '已经在找人/网红名单拉取' },
    {},
  )
  assert.equal(out.ok, true)
  const data = out.data
  assert.equal(data['识别到的阶段'].matched, true)
  assert.equal(data['看板'].定位.id, '2.1')
  assert.deepEqual(data['看板'].已完成, ['1.1', '1.2', '1.3'])
  assert.deepEqual(data['看板'].已完成, data['计划']['按已过处理'], '两份已完成集合必须同源')
  assert.deepEqual(completedByColumn(data['看板'].已完成), [3, 0, 0])
  // 看板里的节点也得跟这份集合一致，不能出现「列头说完成了、节点还写着未开始」。
  const byId = new Map(data['看板'].计划.节点.map(node => [node.id, node]))
  for (const id of ['1.1', '1.2', '1.3']) assert.equal(byId.get(id).状态, 'done')
  assert.equal(byId.get('2.1').状态, 'now')
})
