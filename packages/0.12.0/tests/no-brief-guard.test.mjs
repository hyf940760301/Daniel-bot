/**
 * 流程越界防护 · 「brief 还没拆」不许拿档案冒充读过 brief（node:test；不联网、不写盘）。
 *
 * 缺陷形态（2026-11-19 用户裁决）：用户只说「刚开完 kickoff，brief 还没拆」，
 * Bot 却用 Daniel 品牌档案推导出产品定位、三条卖点排序、三个直接对手，
 * 写成「一页纸 brief」，看起来像读过 brief。
 *
 * 裁决口径：
 *   · 档案里的事实可以用，但**必须标来源**（来自 Daniel 品牌档案）；
 *   · 判断类（定位／卖点排序／对手关系）**没有 brief 原文不许推导**；
 *   · 没有原文时，交的是「档案里已有什么 ＋ 还缺什么」，不是「一页纸」。
 *
 * 守四件事：
 *   ① 无 brief 原文：判据·本步交付与回答提示都带「来自 Daniel 品牌档案」＋「需要 brief 原文才能定」；
 *   ② 无 brief 原文：不出现能被当成卖点排序／定位表的结构（标题、字段、模板）；
 *      下一节点详情也不能再把「一页纸」当本步产出；
 *   ③ 正控（brief 正文）：允许出现检索词矩阵要求（十个类别 × 四行分层），但仍要求标注来源；
 *   ④ 正控（brief 链接）：同上；提示词里的两条新规则必须落地。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, KOL_ROUTING_SECTION } from '../lib/index.js'

// 语料 §2.1.10 A 的四行分层（逐字）：Tag／长句／短尾词／条件词
const LAYERS = ['Tag', '长句', '短尾词', '条件词']
// 语料 §2.1.10 C 的词量下限（逐字）
const WORD_COUNTS = ['Tag ≥ 4', '短尾词 ≥ 5', '长句 ≥ 3', '≥ 300 条']

/** 一眼能认成「卖点排序／定位表」的字段、标题或模板。 */
const TABLE_MARKERS = [
  '三条卖点',
  '卖点排序',
  '直接对手',
  '定位表',
  '【定位】',
  '【卖点前三】',
  '【三个对手】',
]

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

/** 递归收集对象字段名（用于抓「卖点表／定位表」这类标题）。 */
function keysOf (v, out = []) {
  if (Array.isArray(v)) {
    for (const x of v) keysOf(x, out)
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.push(k)
      keysOf(x, out)
    }
  }
  return out
}

function assertNoPositioningTable (value, label) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  for (const marker of TABLE_MARKERS) {
    assert.ok(!text.includes(marker), `${label} 出现了「${marker}」——没有 brief 原文时不许出卖点排序／定位表`)
  }
  // 字段名也不能是「卖点」「定位」「对手」这类表头（值里提到它们不算）。
  for (const key of keysOf(typeof value === 'string' ? {} : value)) {
    assert.ok(!/卖点|定位|对手/.test(key), `${label} 的字段「${key}」像一张判断表，没有 brief 原文时不许给`)
  }
}

test('无 brief 原文：只给档案事实与缺项，判断类标「需要 brief 原文才能定」', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '刚开完 kickoff，brief 还没拆', stage: '刚开完 kickoff' }, {})
  assert.equal(out.ok, true)
  assert.equal(out.data['下一节点']?.id, '1.2', '这句应落到 1.2')

  const delivery = out.data['判据']?.['本步交付']
  assert.ok(delivery, '走到 1.2 必须带「判据·本步交付」')
  const text = JSON.stringify(delivery)
  assert.match(text, /来自 Daniel 品牌档案/, '档案事实必须逐条标来源')
  assert.match(text, /需要 brief 原文才能定/, '判断类必须标「需要 brief 原文才能定」')

  const hint = String(out.data['回答提示'] || '')
  assert.match(hint, /来自 Daniel 品牌档案/, '回答提示也要要求标来源')
  assert.match(hint, /需要 brief 原文才能定/, '回答提示也要要求判断类标缺 brief')
  assert.match(hint, /先要 brief|要 brief/, '提示要先向用户要 brief 原文')

  // 两类结构都不许出现：卖点排序、定位表。
  assertNoPositioningTable(delivery, '判据·本步交付')
  assertNoPositioningTable(hint, '回答提示')
})

test('无 brief 原文：下一节点详情不再把「一页纸」当本步产出', async () => {
  const guide = await guideTool()
  const out = await guide.execute({ question: '刚开完 kickoff，brief 还没拆', stage: '刚开完 kickoff' }, {})
  const detail = out.data['下一节点详情']
  assert.ok(detail, '缺 下一节点详情')
  assert.equal(detail.id, '1.2')
  assert.match(String(detail['产出']), /来自 Daniel 品牌档案/, '下一节点详情的产出也要标来源')
  assert.match(String(detail['判断标准']), /需要 brief 原文才能定/, '下一节点详情的完成标准也要标缺 brief')
  // 这两个字段是模型据以出件的正文；没有原文时不许再写成「定位＋三条卖点＋三个对手」。
  assert.ok(!String(detail['产出']).includes('三条卖点'), '下一节点详情产出还在要三条卖点')
  assert.ok(!String(detail['判断标准']).includes('三条卖点'), '下一节点详情的完成标准还在要三条卖点')
  // 步骤也不能留着「三条卖点排序／三个直接对手」的原始写法，否则模型照做又出一页纸。
  assertNoPositioningTable(detail['怎么做'], '下一节点详情·怎么做')
})

test('正控：贴了 brief 正文，允许检索词矩阵要求，但仍要求标来源', async () => {
  const guide = await guideTool()
  const question = [
    '这是品牌方的 brief：',
    '产品：Halliday 智能眼镜（提词、翻译）',
    '目标市场：美国',
    '竞品：Ray-Ban Meta',
    '人群：经常开会的商务人士',
    '帮我拆一下，出检索词。',
  ].join('\n')
  const out = await guide.execute({ question }, {})
  const delivery = out.data['判据']?.['本步交付']
  assert.ok(delivery, '贴了 brief 正文必须带「判据·本步交付」')

  const text = JSON.stringify(delivery)
  for (const layer of LAYERS) assert.ok(text.includes(layer), `本步交付缺语料分层：${layer}`)
  for (const count of WORD_COUNTS) assert.ok(text.includes(count), `本步交付缺词量标准：${count}`)
  assert.match(text, /词表是本步交付/, '有 brief 时仍要写明词表是本步交付')
  assert.match(text, /只给一页纸不算完成/, '有 brief 时仍要写明只给一页纸不算完成')
  assert.match(text, /来自 Daniel 品牌档案/, '有 brief 时仍要标档案事实的来源')
  assert.match(String(out.data['回答提示']), /检索词矩阵/, '回答提示要点名检索词矩阵')
  assert.equal('全量SOP' in out.data, false, '默认仍不许下发全量 SOP')
})

test('正控：brief 是链接，也按「有原文」走，且要求标来源', async () => {
  const guide = await guideTool()
  const question = 'brief 在这：https://example.com/halliday-brief.pdf，刚开完 kickoff，帮我拆'
  const out = await guide.execute({ question, stage: '刚开完 kickoff' }, {})
  const delivery = out.data['判据']?.['本步交付']
  assert.ok(delivery, '给了 brief 链接必须带「判据·本步交付」')
  const text = JSON.stringify(delivery)
  assert.match(text, /来源标注/, '有原文时必须带来源标注')
  assert.match(text, /来自 Daniel 品牌档案/, '档案事实仍要标来源')
  assert.match(text, /检索词结构/, '有原文时必须给出语料的分层结构')
  const corpus = out.data['必读语料']
  assert.ok(Array.isArray(corpus) && corpus.some(item => item['名称'] === 'kol-discovery'), '有原文时必须点名必读语料 kol-discovery')
})

test('提示词：两条新规则必须写进 KOL_ROUTING_SECTION', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /用 Daniel 档案回答时，事实要标来源（来自 Daniel 品牌档案）/, '提示词缺「事实标来源」规则')
  assert.match(text, /没有 brief 原文时，不许从档案推导产品定位、卖点排序、对打关系，只列事实与缺项/, '提示词缺「判断类不许推导」规则')
  assert.match(text, /用户说 brief 还没拆\/还没给时，先要 brief/, '提示词缺「先要 brief」规则')
  assert.match(text, /档案里已有什么 \+ 还缺什么/, '提示词缺「给已有什么＋还缺什么」规则')
  assert.match(text, /不是『一页纸』/, '提示词要写明给的不是「一页纸」')
})
