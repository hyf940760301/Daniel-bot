/**
 * 看板数据 · 单测（node:test；不联网、不写盘）
 *
 * 覆盖四件事：
 *   ① `boardPayload()` 的结构：定位／计划／分层／节点／就绪，且节点 id 都落在 14 节点里；
 *   ② 默认 goal=2.4：计划含 2.4、不含后续阶段 3.1；
 *   ③ `daniel_deep_research` 与 `daniel_open_research` 出计划的返回里确有 `看板`
 *      （用假 ctx 注册、worker 用测试缝 mock，**一次网络请求都不发**）；
 *   ④ 出错路径不附加看板；`kol_guide` 的描述写明"任何红人相关请求先调本工具"。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardPayload } from '../lib/board-payload.js'
import { KOL_NODES } from '../lib/kol-guide.js'
import { apply, __setWorkerForTests } from '../lib/index.js'

const NODE_IDS = new Set(KOL_NODES.map(n => n.id))

/** 用假 ctx 注册全部工具（与宿主注册路径一致），返回 name → tool */
function registerTools () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { python: 'python3', timeoutMs: 5000, trace: 'off' })
  return Object.fromEntries(got.map(t => [t.name, t]))
}

/** deep 第一段只调一次 research_plan；这里给最小可用回包 */
const PLAN_REPLY = {
  brand: { id: 3690002, name: 'Halliday', category: 'AI Glasses', competitors: ['Even Realities'] },
  query: 'AI glasses review and hands-on test',
  queryChars: 34,
  maxQueryChars: 501,
  limit: 10,
}

test('看板：结构含定位／计划／已完成，分层与节点齐全，节点 id 都属于 14 节点', () => {
  const b = boardPayload()
  assert.deepEqual(Object.keys(b).sort(), ['定位', '已完成', '计划'].sort())
  assert.deepEqual(Object.keys(b.计划).sort(), ['分层', '就绪', '节点', '已完成'].sort())

  // 默认定位在 2.1（网红名单拉取）
  assert.equal(b.定位.id, '2.1')
  assert.equal(b.定位.name, '网红名单拉取')

  assert.ok(Array.isArray(b.计划.分层) && b.计划.分层.length > 0)
  assert.ok(Array.isArray(b.计划.节点) && b.计划.节点.length > 0)
  assert.ok(Array.isArray(b.计划.就绪))

  for (const n of b.计划.节点) {
    assert.ok(NODE_IDS.has(n.id), `节点 ${n.id} 不在 14 节点里`)
    assert.equal(typeof n.name, 'string')
    assert.equal(typeof n.ready, 'boolean')
    assert.equal(typeof n.owner, 'string')
  }
  for (const layer of b.计划.分层) {
    assert.equal(typeof layer.index, 'number')
    assert.ok(Array.isArray(layer.nodes) && layer.nodes.length > 0)
    for (const id of layer.nodes) assert.ok(NODE_IDS.has(id), `分层里的 ${id} 不在 14 节点里`)
  }

  // 分层是把同一批节点重新分组：并集＝节点，且不重复
  const flat = b.计划.分层.flatMap(l => l.nodes)
  assert.equal(new Set(flat).size, flat.length, '分层里同一个节点不能出现两次')
  assert.deepEqual([...flat].sort(), b.计划.节点.map(n => n.id).sort())

  // 就绪是节点的子集，且只含 ready=true 的
  const ready = new Set(b.计划.节点.filter(n => n.ready).map(n => n.id))
  assert.deepEqual([...b.计划.就绪].sort(), [...ready].sort())
})

test('看板：goal=2.4 含 2.4、不含 3.1；定位节点可换', () => {
  const b = boardPayload({ goal: '2.4' })
  const ids = b.计划.节点.map(n => n.id)
  assert.ok(ids.includes('2.4'), '目标节点 2.4 必须在计划里')
  assert.ok(!ids.includes('3.1'), '2.4 的计划不该带出下一阶段的 3.1')
  assert.ok(!ids.includes('3.2'))

  // 传别的 current 时定位跟着走；计划的分层与节点不变，只多出「2.1 已完成」。
  const c = boardPayload({ goal: '2.4', current: '2.2' })
  assert.equal(c.定位.id, '2.2')
  assert.equal(c.定位.name, '补资料并按门槛筛')
  assert.deepEqual(c.计划.分层, b.计划.分层)
  assert.deepEqual(c.计划.节点.map(n => n.id), b.计划.节点.map(n => n.id))
  assert.deepEqual(c.已完成, ['1.1', '1.2', '1.3', '2.1'])

  // 目标换成 3.1 时 3.1 才会出现（说明"不含 3.1"是因为目标边界，不是数据缺失）
  const d = boardPayload({ goal: '3.1' })
  assert.ok(d.计划.节点.some(n => n.id === '3.1'))
})

test('daniel_deep_research 出计划：返回里有看板，结构与 boardPayload 一致', async () => {
  let calls = 0
  __setWorkerForTests(async (op) => {
    calls += 1
    assert.equal(op, 'research_plan')
    return PLAN_REPLY
  })
  const tools = registerTools()
  const out = await tools.daniel_deep_research.execute(
    { brand: 'Halliday', query: 'AI glasses review and hands-on test' }, {},
  )

  assert.equal(out.ok, true)
  assert.equal(calls, 1, '出计划只调一次 worker')
  const board = out.data.看板
  assert.ok(board, 'deep 出计划的返回里必须有 看板')
  assert.deepEqual(board, boardPayload(), '看板与 boardPayload() 同源')
  assert.ok(board.计划.节点.some(n => n.id === '2.4'))
  assert.ok(!board.计划.节点.some(n => n.id === '3.1'))
  // 原有字段一个不少、也没被看板挤掉
  assert.ok(out.data.planId)
  assert.equal(out.data['将提交的检索式'], PLAN_REPLY.query)
})

test('daniel_open_research 出计划：返回里有看板，且零发包', async () => {
  let calls = 0
  __setWorkerForTests(async () => {
    calls += 1
    throw new Error('出计划这一步不该发请求')
  })
  const tools = registerTools()
  const out = await tools.daniel_open_research.execute({ brand: 'Halliday', topic: 'AI glasses for business travel' }, {})

  assert.equal(out.ok, true)
  assert.equal(calls, 0, 'open 出计划是纯本地逻辑，不许发请求')
  const board = out.data.看板
  assert.ok(board, 'open 出计划的返回里必须有 看板')
  assert.equal(board.定位.id, '2.1')
  assert.ok(board.计划.节点.some(n => n.id === '2.4'))
  assert.ok(out.data.planId)
  assert.equal(out.data['检索式'], 'AI glasses for business travel')
})

test('出错路径不附加看板（usage／worker 失败都不加）', async () => {
  __setWorkerForTests(async () => { throw Object.assign(new Error('worker 挂了'), { kind: 'worker_down' }) })
  const tools = registerTools()

  // 参数不合法（宿主校验能过的空白值 → 工具自己的 usage 分支）
  const badOpen = await tools.daniel_open_research.execute({ brand: 'Halliday', topic: '   ' }, {})
  assert.equal(badOpen.ok, false)
  assert.equal(badOpen.data, undefined, 'usage 错误路径不挂看板')

  const badDeep = await tools.daniel_deep_research.execute({ query: 'AI glasses review' }, {})
  /* v6：品牌可选——没给品牌不报错、不发请求，只标「跨品牌」并指路开放研究；也不附加看板。 */
  assert.equal(badDeep.ok, true, '品牌缺省不该报错')
  assert.equal(badDeep.data['口径'], '跨品牌')
  assert.equal(badDeep.data['看板'], undefined, '没出计划就不该挂看板')

  // 业务失败（worker 抛错）也不挂
  const failedDeep = await tools.daniel_deep_research.execute({ brand: 'Halliday', query: 'AI glasses review' }, {})
  assert.equal(failedDeep.ok, false)
  assert.equal(failedDeep.error.kind, 'worker_down')
  assert.equal(failedDeep.data, undefined, '失败路径不挂看板')
})

test('四个检索／提交工具描述：阶段未确认先调 kol_guide，不许直接出检索计划', () => {
  const tools = registerTools()
  const names = [
    'daniel_deep_research',
    'daniel_open_research',
    'daniel_deep_research_commit',
    'daniel_open_research_commit',
  ]
  for (const n of names) {
    const desc = String(tools[n] && tools[n].description)
    assert.ok(desc.length > 0, `${n} 缺描述`)
    assert.match(desc, /^\[Daniel\]/, `${n} 丢了 [Daniel] 前缀`)
    // 前置条件：阶段已确认＋明确说要开始找人，才允许出计划／提交
    assert.match(desc, /已确认/, `${n} 没写「已确认」前置条件`)
    assert.match(desc, /先调 kol_guide/, `${n} 没写阶段未确认时先调 kol_guide`)
    assert.match(desc, /不要直接出检索计划|不要出计划、更不要提交/, `${n} 没写不许跳过路径直接出计划`)
  }
})

test('kol_guide 描述：任何红人相关请求先调本工具拿到判断依据，再决定是否检索', () => {
  const tools = registerTools()
  const desc = String(tools.kol_guide.description || '')
  // 2026-11-18 P0-4：默认返回的是判据＋精简全景（模块菜单不再每轮下发），
  // 所以描述里的"看板数据"改成"判断依据"——契约不变：红人请求必须先调本工具。
  assert.match(desc, /任何红人相关请求（找人\/筛人\/报价\/建联\/复盘）都先调用本工具拿判断依据，再决定是否执行检索/)
  assert.match(desc, /^\[Daniel\]/)
  // 原有口径没被改掉
  assert.match(desc, /只给引导，不替用户决定/)
  assert.match(desc, /14 个节点/)
})
