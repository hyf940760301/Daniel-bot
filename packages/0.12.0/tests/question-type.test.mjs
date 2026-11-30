/**
 * 「问题类型」分类层（lib/question-type.js）的守护测试。
 *
 * 这一层的存在理由：旧版所有红人相关请求都套同一条 14 步流程，用户问
 * 「看竞品视频表现」也被弹「你在哪一步」＋五个合作阶段选项。下面守住四件事：
 *   ① 12 类常量齐全（id／名称／适用阶段／输出形态／判据信号）；
 *   ② 12 条代表样例各自分类正确，且只有 flow／kickoff 适用阶段；
 *   ③ 同句命中多类时按优先级取前者（write > execution > insight > flow；
 *      「先看竞品再找人」按 search）；
 *   ④ `kol_guide` 对 insight 与判不出类型的两类问句：不给建议起点、不给阶段选项，
 *      只允许一句带猜测的澄清；提示词里有「先判问题类型」的硬规则。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyQuestion, QUESTION_TYPES, QUESTION_TYPE_BY_ID, FALLBACK_CLARIFY,
} from '../lib/question-type.js'
import { apply, KOL_ROUTING_SECTION } from '../lib/index.js'

/** 12 条代表样例：每个类型一条。 */
const CASES = [
  ['这个项目下一步该做什么？', 'flow'],
  ['有个新的智能眼镜项目，想做一轮红人推广', 'kickoff'],
  ['这是品牌方给的 brief，帮我拆一下', 'brief'],
  ['帮我找 10 个做智能眼镜测评的美国红人，粉丝 1 万到 10 万', 'search'],
  ['帮我写一封给这批红人的首封邮件', 'outreach'],
  ['他说 2000 美金一条，这个报价贵不贵？', 'pricing'],
  ['样品已经寄出，帮我审一下博主的 preview', 'execution'],
  ['这轮合作效果怎么样？帮我做个复盘', 'retro'],
  ['看一下竞品最近 28 天的视频表现和声量趋势', 'insight'],
  ['帮我查一下 @CasandChary 这个红人的档案', 'lookup'],
  ['把这批人写进 Daniel 名单，再给她们打标签', 'write'],
  ['CPM 到底怎么算？用粉丝数还是均播？', 'method'],
]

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

test('12 类常量：id／名称／适用阶段／输出形态／判据信号齐全，只有 flow／kickoff 适用阶段', () => {
  assert.equal(QUESTION_TYPES.length, 12, '问题类型必须恰好 12 类')
  const ids = QUESTION_TYPES.map(t => t.id)
  assert.deepEqual(ids, ['flow', 'kickoff', 'brief', 'search', 'outreach', 'pricing', 'execution', 'retro', 'insight', 'lookup', 'write', 'method'])
  assert.equal(new Set(ids).size, 12, '类型 id 不能重复')

  for (const t of QUESTION_TYPES) {
    assert.equal(typeof t.id, 'string')
    assert.ok(t.名称 && typeof t.名称 === 'string', `${t.id} 缺名称`)
    assert.ok(t.适用阶段 === '是' || t.适用阶段 === '否', `${t.id} 适用阶段只能是 是／否`)
    assert.ok(t.输出形态 && typeof t.输出形态 === 'string', `${t.id} 缺输出形态`)
    assert.ok(Array.isArray(t.signals) && t.signals.length > 0, `${t.id} 缺判据信号`)
    assert.ok(t.signals.every(re => re instanceof RegExp), `${t.id} 的判据信号必须是正则`)
    assert.ok(t.判据 && typeof t.判据 === 'string', `${t.id} 缺判据说明`)
    assert.equal(QUESTION_TYPE_BY_ID[t.id], t, `${t.id} 的索引与常量不同源`)
  }

  const stageYes = QUESTION_TYPES.filter(t => t.适用阶段 === '是').map(t => t.id)
  assert.deepEqual(stageYes, ['flow', 'kickoff'], '只有推进流程与立项才需要阶段')
  const stageNo = QUESTION_TYPES.filter(t => t.适用阶段 === '否').map(t => t.id)
  assert.equal(stageNo.length, 10)
  // insight 绝不问阶段：分类层面就钉死
  assert.equal(QUESTION_TYPE_BY_ID.insight.适用阶段, '否')
})

test('12 类样例逐条分类正确', () => {
  assert.equal(CASES.length, 12)
  for (const [question, want] of CASES) {
    const r = classifyQuestion(question)
    assert.equal(r.id, want, `「${question}」应判 ${want}，实际 ${r.id}（依据：${r.依据}）`)
    assert.equal(r.名称, QUESTION_TYPE_BY_ID[want].名称)
    assert.equal(r.适用阶段, QUESTION_TYPE_BY_ID[want].适用阶段)
    assert.ok(typeof r.依据 === 'string' && r.依据.length > 0, `「${question}」缺依据`)
  }
})

test('否定词：被否定的信号不算命中（「先不找人，先看竞品」按 insight）', () => {
  assert.equal(classifyQuestion('先不找人，先看竞品视频表现').id, 'insight')
  assert.equal(classifyQuestion('先不看竞品，先找人').id, 'search')
  const written = classifyQuestion('先别写进名单')
  assert.notEqual(written.id, 'write', '「先别写进」不能算写操作')
})

test('优先级：同句矛盾时取前者；write > execution > insight > flow；先看竞品再找人 → search', () => {
  // 要求里点名的四个相对顺序
  assert.equal(classifyQuestion('先把这批人写进名单，审稿的事等会儿').id, 'write', 'write 高于 execution')
  assert.equal(classifyQuestion('样品寄到了，接下来看竞品数据').id, 'execution', 'execution 高于 insight')
  assert.equal(classifyQuestion('先看竞品数据，下一步怎么办').id, 'insight', 'insight 高于 flow')
  // 用户实测的矛盾句：先看竞品（洞察）再找人（找人）→ 取 search
  const r = classifyQuestion('先看竞品再找人')
  assert.equal(r.id, 'search', `先看竞品再找人应取 search，实际 ${r.id}`)
  assert.match(r.依据, /优先级/, '多类命中时依据要说明按优先级取')
  assert.match(r.依据, /竞品/, '依据要写出冲突的另一类')
})

test('判不出类型：默认不问阶段，且只给一句带猜测的澄清（不是阶段卡）', () => {
  const r = classifyQuestion('你好，在吗')
  assert.equal(r.id, 'insight', '判不出来时默认与 insight 同级')
  assert.equal(r.适用阶段, '否', '判不出来时绝不同阶段')
  assert.equal(r.默认, true, '要标出这是默认兜底，不是真判成洞察')
  assert.equal(r.澄清, FALLBACK_CLARIFY)
  assert.equal((r.澄清.match(/？/g) || []).length, 1, '澄清只能有一句问句')
  assert.match(r.澄清, /数据|找人/, '澄清要带猜测，不能空问「你想问什么」')
})

test('kol_guide · insight：无建议起点／无先问阶段／无阶段选项，回答提示先结论再数据再图', async () => {
  const guide = guideTool()
  const out = await guide.execute({ question: '看一下竞品最近 28 天的视频表现和声量趋势' }, {})
  assert.equal(out.ok, true)
  const d = out.data

  assert.equal(d['问题类型'].id, 'insight')
  assert.equal(d['问题类型'].适用阶段, '否')
  assert.equal(d['问题类型'].输出形态, '结论→数据→图→表')

  // 三个禁止项：建议起点、先问阶段、阶段选项
  const text = JSON.stringify(d)
  assert.equal(text.includes('建议起点'), false, 'insight 返回不许出现「建议起点」')
  assert.equal(text.includes('先问阶段'), false, 'insight 返回不许出现「先问阶段」')
  assert.equal('阶段选项' in d, false, 'insight 返回不许带阶段选项')
  assert.equal('全景' in d, false, 'insight 不许出路径卡')
  assert.deepEqual(d.计划, { 不适用: '这是数据/执行类问题，不需要阶段' })

  // 回答提示按用户裁决的固定顺序：先结论、再数据、再图，禁止问阶段
  const hint = String(d.回答提示)
  assert.match(hint, /先结论/)
  assert.match(hint, /再数据/)
  assert.match(hint, /再图/)
  assert.match(hint, /禁止问阶段/)
  assert.doesNotMatch(hint, /哪一步/)

  // 调用提示也不能反向要求「先问用户当前阶段」
  assert.doesNotMatch(String(d.调用提示), /先问用户当前阶段|哪一步/)
})

test('kol_guide · 判不出类型：无阶段卡，回答提示只允许一句带猜测的澄清', async () => {
  const guide = guideTool()
  const out = await guide.execute({ question: '你好，在吗' }, {})
  const d = out.data

  assert.equal(d['问题类型'].默认, true)
  assert.equal(d['问题类型'].适用阶段, '否')
  assert.equal('阶段选项' in d, false, '判不出来时不许用阶段卡代替澄清')
  assert.equal(JSON.stringify(d).includes('建议起点'), false)
  assert.match(String(d.回答提示), /只问一句带猜测的澄清/)
  assert.equal((String(d.回答提示).match(/？/g) || []).length, 1, '只允许澄清一句')
})

test('kol_guide · search：不问阶段，计划为「不适用」，但定位仍落到找人这一步', async () => {
  const guide = guideTool()
  const out = await guide.execute({ question: '帮我找 10 个做智能眼镜测评的美国红人' }, {})
  const d = out.data
  assert.equal(d['问题类型'].id, 'search')
  assert.equal(d['问题类型'].适用阶段, '否')
  assert.deepEqual(d.计划, { 不适用: '这是数据/执行类问题，不需要阶段' })
  assert.equal(d.下一节点.id, '2.1', '定位仍要落到找人这一步，只是不用阶段卡')
  assert.equal('阶段选项' in d, false)
})

test('提示词：先判问题类型；适用阶段为否的类型禁止阶段卡（问哪一步／阶段 tag／路径卡）', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /先判问题类型/, '提示词必须要求先判问题类型')
  assert.match(text, /适用阶段/, '提示词必须点名「适用阶段」这个开关')
  assert.match(text, /禁止问「你在哪一步」/, '非阶段类必须禁止问「你在哪一步」')
  assert.match(text, /禁止给阶段 tag/, '非阶段类必须禁止阶段 tag')
  assert.match(text, /禁止出路径卡/, '非阶段类必须禁止路径卡')
  assert.match(text, /insight 类绝不问阶段/, 'insight 必须单独钉死「绝不问阶段」')
})
