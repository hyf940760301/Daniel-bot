/**
 * 单元测试 · 「回答纪律」（`ANSWER_POLICY`）的**新口径**（2026-11-18 P0-1）
 *
 * 背景（审计 `out/audit/A-answer-quality.md` §2.1）：原来这条纪律 545 字，被 `clean()`
 * 塞进**每一个**工具返回，里面钉死了「单独一行写『下一步：』」「- 模块名：具体动作」
 * 「业务思路：」「自我检讨：」等格式。系统提示说"别套模板"，工具返回每次又说"照这个格式写"，
 * 于是每条回答都长成同一副模板——这是"回答僵硬、人机感"的直接根因。
 *
 * 现在的口径**只讲原则、不给格式**：
 *   ① 长度 ≤80 字（硬上限，防止下一轮又把格式加回来）；
 *   ② 三条原则必须在：业务语言、不编数字、给具体下一步（不写空话）；
 *   ③ 唯一保留的形式要求是「用列表」——不许指定标题行、模块名格式或说明段标题；
 *   ④ 不许再把九个业务模块名点一遍（那是另一套词表，且会诱导模型每轮播报模块）；
 *   ⑤ 不许出现系统内部词（接口名/字段名/路由名）。
 *
 * 跑法：node --test daniel-bot/packages/0.12.0/tests/answer-policy.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { ANSWER_POLICY } from '../lib/normalize.js'

/** 旧版里的格式标记：出现任意一条就说明模板又被加回来了。 */
const FORMAT_MARKERS = [
  '下一步：', '业务思路：', '自我检讨：', '- 模块名',
  '单独一行', '1–2 条', '1–4 条', '1–3 条',
]

/** 旧版点名的九个业务模块（与前端卡片词表同源，但不该再写进纪律）。 */
const MODULES = [
  '账号与盘点', '品牌档案', '红人检索', '红人名单', '真实性核验',
  '合作追踪', '品牌提及', '内容情报', '声量份额',
]

test('① 长度硬上限：≤80 字（旧版 545 字）', () => {
  assert.equal(typeof ANSWER_POLICY, 'string')
  assert.ok(ANSWER_POLICY.trim().length > 0, '纪律不能为空')
  assert.ok(
    ANSWER_POLICY.length <= 80,
    `回答纪律 ${ANSWER_POLICY.length} 字，超过 80 字上限（旧版的问题就是太长、塞满格式）`,
  )
})

test('② 三条原则都在：业务语言、不编数字、具体动作（不写空话）', () => {
  assert.match(ANSWER_POLICY, /业务语言/, '缺「业务语言」这条原则')
  assert.match(ANSWER_POLICY, /不编数字|不要编/, '缺「不编数字」这条原则')
  assert.match(ANSWER_POLICY, /具体的事|具体动作/, '缺「给具体的事（动作）」这条原则')
  assert.match(ANSWER_POLICY, /不写空话/, '缺「不写空话」这条要求')
  // 用户 2026-11-18 裁决：唯一保留的形式要求是"用列表"，且只要列表、不要标题/模块名格式。
  assert.match(ANSWER_POLICY, /用列表/, '缺「用列表写清 1–2 件具体的事」这条要求')
  assert.match(ANSWER_POLICY, /1–2 件/, '缺下一步的件数（1–2 件）')
})

test('③ 不含任何格式指令（标题行／列表写法／说明段标题）', () => {
  for (const marker of FORMAT_MARKERS) {
    assert.ok(!ANSWER_POLICY.includes(marker), `纪律里还残留格式指令：${marker}`)
  }
  // 「下一步」只作为原则出现（用列表写具体的事），不许再规定标题行或模块名格式
  assert.doesNotMatch(ANSWER_POLICY, /下一步[:：]/, '不许再要求「下一步：」标题行')
  assert.doesNotMatch(ANSWER_POLICY, /标题|模块/, '不许再指定标题或模块名格式')
})

test('④ 不再点名九个业务模块（避免另一套模块词表 + 每轮播报）', () => {
  for (const name of MODULES) {
    assert.ok(!ANSWER_POLICY.includes(name), `纪律里不该再出现模块名：${name}`)
  }
  assert.ok(!ANSWER_POLICY.includes(MODULES.join('／')), '纪律里不该再连续列出模块清单')
})

test('⑤ 不出现系统内部词（接口名／字段名／路由名）', () => {
  assert.doesNotMatch(ANSWER_POLICY, /otherProductLines|industryKeywords|payload/, '纪律里出现了英文内部标识')
  assert.doesNotMatch(ANSWER_POLICY, /接口名|路由名|字段名|HTTP/, '纪律里不该用内部术语描述自己（讲人话即可）')
})
