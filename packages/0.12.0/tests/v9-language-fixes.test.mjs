/**
 * v9 验收「说错话」缺陷的守护测试（node:test；不联网、不写盘）。
 *
 * 守四件事：
 *   D1  用户贴 brief 的那一轮，`kol_guide` 必须把 1.2 的「产出／判断标准」当判据带出来，
 *       提示词也必须有「检索词矩阵是本步交付、只给一页纸不算完成」的硬规则，
 *       并且出词前必须读 kol-discovery、按语料十个类别 × 四行分层出，不许自造维度；
 *   D2  没让写就不给写卡：普通问句不带 writeIntent，提示词与返回都明说不要提写入；
 *       只有用户明确要求写入（且落点 2.4）才带 writeIntent；
 *   D4  写首封必须逐人填称呼与频道名，不许留 [Name]／{name}／Hello there 占位；
 *   D5  只能出草稿，发送在用户邮箱或 Nox 里，禁止「可以发送／已发送／已为你发出」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, KOL_ROUTING_SECTION } from '../lib/index.js'

// 语料 §2.1.10 A 的四行分层（逐字）：Tag／长句／短尾词／条件词
const LAYERS = ['Tag', '长句', '短尾词', '条件词']
// 语料 §2.1.10 C 的词量下限（逐字）
const WORD_COUNTS = ['Tag ≥ 4', '短尾词 ≥ 5', '长句 ≥ 3', '≥ 300 条']

/** 假 ctx：只收工具（与 kol-routing.test.mjs 同款）。 */
function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

async function guideTool () {
  const { ctx, got } = fakeCtx()
  apply(ctx, { trace: 'off' })
  const guide = got.find(t => t.name === 'kol_guide')
  assert.ok(guide, 'kol_guide 没注册上')
  return guide
}

test('D1：贴 brief 的那一轮，判据带出 1.2 的产出／判断标准与语料分层', async () => {
  const guide = await guideTool()
  const question = [
    '这是品牌方的 brief：',
    '产品：Halliday 智能眼镜（提词、翻译）',
    '目标市场：美国',
    '竞品：Ray-Ban Meta',
    '帮我拆一下，出检索词。',
  ].join('\n')
  const out = await guide.execute({ question }, {})
  assert.equal(out.ok, true)
  const delivery = out.data['判据']?.['本步交付']
  assert.ok(delivery, '贴 brief 的场景必须带「判据·本步交付」')

  const text = JSON.stringify(delivery)
  for (const layer of LAYERS) assert.ok(text.includes(layer), `本步交付缺语料分层：${layer}`)
  for (const count of WORD_COUNTS) assert.ok(text.includes(count), `本步交付缺词量标准：${count}`)
  assert.match(text, /词表是本步交付/, '本步交付要写明「词表是本步交付」')
  assert.match(text, /只给一页纸不算完成/, '本步交付要写明「只给一页纸不算完成」')
  assert.match(text, /不是下一步的产物/, '本步交付要写明词表不是下一步的产物')
  // 只带 1.2 的产出与判断标准，不整份 SOP
  assert.equal('全量SOP' in out.data, false, '默认仍不许下发全量 SOP')
  assert.ok(out.data['回答提示'].includes('检索词矩阵'), '回答提示要点名检索词矩阵')
})

test('D1：只给阶段、没贴 brief 二字，落到 1.2 时也要带检索词矩阵判据', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '接下来做什么', stage: '刚开完 kickoff，brief 还没拆' }, {})
  assert.equal(out.data['下一节点']?.id, '1.2')
  const text = JSON.stringify(out.data['判据']?.['本步交付'] || {})
  for (const layer of LAYERS) assert.ok(text.includes(layer), `缺语料分层：${layer}`)
  for (const count of WORD_COUNTS) assert.ok(text.includes(count), `缺词量标准：${count}`)
})

test('D1：提示词硬规则——出检索词前读 kol-discovery，按语料分层与词量出，不许自造维度', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /贴了 brief/, '提示词要点名「贴了 brief」的场景')
  assert.match(text, /daniel_skills_read\(\{skill:'kol-discovery'\}\)/, '提示词要写明出词前读 kol-discovery')
  assert.match(text, /不许自造维度/, '提示词要写明不许自造维度')
  for (const layer of LAYERS) assert.ok(text.includes(layer), `提示词缺语料分层：${layer}`)
  for (const count of WORD_COUNTS) assert.ok(text.includes(count), `提示词缺词量标准：${count}`)
  assert.match(text, /词表是本步交付/, '提示词要写明「词表是本步交付」')
  assert.match(text, /只给一页纸不算完成/, '提示词要写明「只给一页纸不算完成」')
})

test('D2：普通问句不带 writeIntent，返回与提示词都明说「没让写就不给写卡」', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '接下来做什么', stage: '已经在找人' }, {})
  assert.equal('writeIntent' in out.data, false, '没让写时不许返回 writeIntent')
  assert.match(String(out.data['写卡']), /没让写就不给写卡/, '返回里要写明没让写就不给写卡')
  assert.match(String(out.data['写卡']), /不要调用 daniel_write_plan/, '返回里要点名不许调写计划')
  assert.match(KOL_ROUTING_SECTION.text, /没让写就不许给写卡/, '提示词要加「没让写就不许给写卡」硬规则')
})

test('D2：用户明确要求写入且落点 2.4 时，才允许带 writeIntent', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '帮我把这批人写进 Daniel 名单' }, {})
  assert.equal(out.data['定位']?.id, '2.4')
  assert.ok(out.data['writeIntent'], '用户明确要求写入时允许给写意图（仅这一步）')
  assert.equal(out.data['writeIntent']['需要确认'], true, '写意图必须标「需要确认」')
  assert.match(String(out.data['写卡']), /先干跑/, '写卡必须先干跑、等确认')
})

test('D4：写首封必须逐人填称呼与频道名，禁止 [Name]／{name}／Hello there 占位', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '帮我写封首封邮件给 Tech It Easy' }, {})
  const rule = String(out.data['邮件纪律'] || '')
  assert.match(rule, /逐人填称呼与频道名/, '邮件纪律要要求逐人填称呼与频道名')
  assert.match(rule, /拿不到人名就用频道名/, '拿不到人名要用频道名，不许空着')
  for (const bad of ['[Name]', '{name}', 'Hello there']) {
    assert.ok(rule.includes(bad), `邮件纪律要明确禁止占位 ${bad}`)
  }
  assert.match(KOL_ROUTING_SECTION.text, /逐人填称呼与频道名/, '提示词要有 D4 硬规则')
})

test('D5：只能出草稿，发送在用户邮箱/Nox；禁止「可以发送／已发送／已为你发出」', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '帮我写封首封邮件给 Tech It Easy' }, {})
  const rule = String(out.data['邮件纪律'] || '')
  assert.match(rule, /只能出草稿/, '邮件纪律要写明只能出草稿')
  assert.match(rule, /发送在你的邮箱或 Nox 里/, '邮件纪律要写明发送在用户邮箱或 Nox')
  assert.match(rule, /禁止说「可以发送／已发送／已为你发出」/, '邮件纪律要列出禁止说法')

  const prompt = KOL_ROUTING_SECTION.text
  assert.match(prompt, /邮件只出草稿/, '提示词要写明邮件只出草稿')
  assert.match(prompt, /发送在用户的邮箱或 Nox 里/, '提示词要写明发送在用户的邮箱或 Nox')
  assert.match(prompt, /不许说「可以发送」「已发送」「已为你发出」/, '提示词要列禁止说法')
})
