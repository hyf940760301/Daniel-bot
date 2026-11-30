/**
 * 路径卡回归守护：`kol_guide` 的返回必须能让「本次路径」卡出现。
 *
 * 为什么单列一个文件（2026-11-20）：12 类分类层上线后，用户反馈「历史里所有回答
 * 底部的本次路径卡都不见了」。排查结论是两条硬条件：
 *
 *   ① 客户端只认**这一轮调过 `kol_guide`**（名字逐字，MCP 前缀不认）；
 *      —— `ProductCardEntry`：`if (!(calls ?? []).some(call => call.name === 'kol_guide')) return null`
 *   ② 回执里要能读出「当前节点」（`board-store.locatedFromResult`）；
 *      —— 优先 `下一节点.id`，其次 `识别到的阶段.next.id`，最后 `定位.id`
 *
 * 所以这个文件守三件事：
 *   · flow／kickoff（推进流程、立项）：`计划.节点` ≥1 ＋ `看板` 必须在，第一轮（还没问
 *     出阶段）也不能缺——原来第一轮只给「建议起点」，等于这一轮没有路径数据；
 *   · insight（数据洞察）：路径字段必须一个都没有——这是设计（洞察不画路径），
 *     不能为了修前者把洞察类又变成「有路径」；
 *   · 客户端取数用到的字段名逐字存在（`看板`／`下一节点`／`识别到的阶段`／`定位`），
 *     字段改名就红，免得客户端悄悄读不到。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, KOL_ROUTING_SECTION } from '../lib/index.js'
import { KOL_NODES } from '../lib/kol-guide.js'

const NODE_IDS = KOL_NODES.map(n => n.id)

/** 假 ctx：只收工具（与 kol-routing／mentor 测试同款）。 */
function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

function guideTool () {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const tool = got.find(t => t.name === 'kol_guide')
  assert.ok(tool, 'kol_guide 没注册上')
  return tool
}

/** 用户截图里的真实问法（前三条 flow／kickoff，后面三条 insight，再后面两条非阶段类）。 */
const FLOW_CASES = [
  { question: '我有一个 Halliday 的项目，要启动红人合作', want: 'flow' },
  // 「这个项目…要做什么」判 kickoff（立项）也对：两类都是 适用阶段=是，都要出路径卡。
  { question: '目前 Halliday 这个项目可能要开启红人的合作，所以我要做什么呢？', want: 'kickoff' },
  { question: '有个新的智能眼镜项目，想做一轮红人推广', want: 'kickoff' },
]

const INSIGHT_CASES = [
  '看近三个月竞品在 YouTube 的视频表现',
  '看一下竞品最近 28 天的视频表现和声量趋势',
  'Reddit 上怎么评价我们',
]

/** 客户端 `board-store` 会去读的四个键（逐字取自 src/client/board-store.ts）。 */
const CLIENT_BOARD_KEYS = ['看板', '下一节点', '识别到的阶段', '定位']

test('客户端取数契约：工具名必须逐字是 kol_guide（ProductCardEntry 按名字放行）', () => {
  // 客户端那行判断是 `call.name === 'kol_guide'`：名字一变（前缀、别名）卡就不渲染。
  assert.equal(guideTool().name, 'kol_guide')
})

test('flow／kickoff：计划含节点（≥1）＋看板，第一轮也不缺', async () => {
  const guide = guideTool()
  for (const c of FLOW_CASES) {
    const out = await guide.execute({ question: c.question }, {})
    const d = out.data
    assert.equal(d['问题类型'].id, c.want, `「${c.question}」应判 ${c.want}`)
    assert.equal(d['问题类型'].适用阶段, '是')

    // ① 计划节点：路径图的节点列
    assert.ok(Array.isArray(d.计划.节点), `「${c.question}」缺 计划.节点`)
    assert.ok(d.计划.节点.length >= 1, `「${c.question}」计划.节点 为空`)
    for (const n of d.计划.节点) assert.ok(NODE_IDS.includes(n.id), `计划里出现未知节点 ${n.id}`)

    // ② 看板：客户端认的路径数据（定位 ＋ 计划）
    assert.ok(d['看板'], `「${c.question}」缺 看板`)
    assert.ok(NODE_IDS.includes(d['看板'].定位.id), `看板.定位 不是已知节点：${d['看板'].定位.id}`)
    assert.ok(d['看板'].计划.节点.length >= 1, '看板.计划.节点 不能为空')

    // ③ 下一节点：客户端优先用它当「当前节点」
    assert.ok(d['下一节点'] && NODE_IDS.includes(d['下一节点'].id), '缺 下一节点.id')

    // ④ 第一轮（还没问出阶段）语义不变：不声称起点／终点，但节点列照给
    if (!d['识别到的阶段'].matched) {
      assert.equal('起点' in d.计划, false, '第一轮不该声称「起点」')
      assert.ok(d.计划.建议起点, '第一轮仍要给建议起点')
    }
  }
})

test('flow／kickoff 带 stage：计划里就有起点／终点，看板照样在', async () => {
  const guide = guideTool()
  const out = await guide.execute(
    { question: 'Halliday 项目刚开完 kickoff，brief 还没拆，接下来怎么做', stage: '刚开完 kickoff，brief 还没拆' },
    {},
  )
  const d = out.data
  assert.equal(d['问题类型'].适用阶段, '是')
  assert.equal(d.计划.起点, '1.2')
  assert.ok(d.计划.节点.some(n => n.id === '1.2'))
  assert.ok(d['看板'], '带阶段时也要有看板')
  assert.equal(d['看板'].定位.id, '1.2')
})

test('insight：路径字段一个都不给（设计如此，不为修卡把它变回「有路径」）', async () => {
  const guide = guideTool()
  for (const question of INSIGHT_CASES) {
    const out = await guide.execute({ question }, {})
    const d = out.data
    assert.equal(d['问题类型'].id, 'insight', `「${question}」应判 insight`)
    assert.equal(d['问题类型'].适用阶段, '否')

    assert.equal('看板' in d, false, `「${question}」不许带 看板`)
    assert.equal('下一节点' in d, false, `「${question}」不许带 下一节点`)
    assert.equal('全景' in d, false, 'insight 不许出路径卡')
    assert.equal('阶段选项' in d, false)
    assert.deepEqual(d.计划, { 不适用: '这是数据/执行类问题，不需要阶段' })
    assert.equal(JSON.stringify(d).includes('建议起点'), false)
    // 定位只剩一句说明，没有 id：客户端据此解析不出节点
    assert.equal(d.定位 && d.定位.id, undefined, 'insight 的 定位 不能带 id')
  }
})

test('非阶段非洞察（找人／报价）：不塞看板，但当前节点要能定位（客户端读 定位／下一节点）', async () => {
  const guide = guideTool()
  const CASES = [
    ['帮我找做智能眼镜测评的美国人', '2.1'],
    ['他报价 2000 美金，贵不贵', '3.3'],
  ]
  for (const [question, wantId] of CASES) {
    const out = await guide.execute({ question }, {})
    const d = out.data
    assert.equal(d['问题类型'].适用阶段, '否')
    assert.equal('看板' in d, false, '非阶段类不塞计划型看板（洞察不画路径的另一半）')
    assert.equal(d['下一节点'].id, wantId)
    assert.equal(d.定位.id, wantId, '定位 的 id 是客户端回落用的当前节点')
  }
})

test('客户端取数用到的字段名逐字存在（改名就红）', async () => {
  const guide = guideTool()
  const flow = (await guide.execute({ question: '我有一个 Halliday 的项目，要启动红人合作' }, {})).data
  // flow：四个键齐全
  for (const key of CLIENT_BOARD_KEYS) assert.ok(key in flow, `flow 返回缺字段「${key}」`)
  // 逐字断言（不是「差不多」）：这几个键就是 board-store 里的读法
  assert.ok(flow['看板'] && typeof flow['看板'].定位.id === 'string')
  assert.ok(flow['看板'].计划 && Array.isArray(flow['看板'].计划.节点))
  assert.ok(Array.isArray(flow['看板'].计划.就绪))
  assert.ok(flow['下一节点'] && typeof flow['下一节点'].id === 'string')

  const insight = (await guide.execute({ question: INSIGHT_CASES[0] }, {})).data
  assert.equal('看板' in insight, false)
  assert.equal('下一节点' in insight, false)
})

test('提示词：flow／kickoff 必须出卡，非阶段类禁止出卡，两条口径并列且不冲突', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /flow（推进流程）和 kickoff（立项）.*路径卡/, '提示词要写明 flow／kickoff 必须出路径卡')
  assert.match(text, /完整计划节点与看板/, '提示词要写明带完整计划节点与看板')
  assert.match(text, /禁止出路径卡/, '非阶段类仍要明确禁止出路径卡')
  assert.match(text, /insight 类绝不问阶段/, 'insight 仍单独钉死')
  assert.match(text, /不冲突/, '两条口径要写明不冲突（只按当轮问题类型判）')
  // 旧口径「首轮不给全量计划」不再出现在提示词里（那是卡片消失的直接原因）
  assert.doesNotMatch(text, /不给全量计划/)
})
