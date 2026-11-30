/**
 * 应用侧口径守护：插件的系统提示词（KOL_ROUTING_SECTION）＋ SOP 正文，
 * 必须和 Codex 技能包（daniel-insight/SKILL.md）讲同一套话。
 *
 * 为什么单开一份测试：Codex 的 `skills/*.md` 只对 Codex 生效，桌面应用读的是
 * 插件注册的系统提示词与 `packs/kol/sop.json`。两边只要有一边漏了，同一个问题
 * 在应用里就会答得不一样（例如说「Daniel 没开放」「就是这些」）。
 *
 * 守三块：
 *   ① 反截断：五字段（总数／已返回／已截断／还有更多／下一页 offset）＋
 *      `已截断: 是` 时必须给参数或导出路径，禁止无参数收尾；
 *   ② 措辞三禁：不编「没开放／系统未提供」、空周照实说、重名从候选品牌选 brandId；
 *   ③ SEO 工具选择：完整排名用 daniel_seo_sov（自动取最新周要给采用周次），
 *      曝光份额用 daniel_insight_chart(kind='exposure_sov')。
 *
 * 跑法：node --test tests/app-prompt-parity.test.mjs
 * 只读文件，不联网、不写盘。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { KOL_ROUTING_SECTION } from '../lib/index.js'

const SOP = JSON.parse(readFileSync(new URL('../packs/kol/sop.json', import.meta.url), 'utf8'))
const CODEX_INSIGHT = fileURLToPath(new URL('../../../插件包/daniel-codex-0.1.0/skills/daniel-insight/SKILL.md', import.meta.url))

/** 一个 SOP 节点里所有会被模型读到的文字（与 sop-content.test.mjs 同款口径）。 */
function nodeText (id) {
  const n = SOP[id]
  assert.ok(n, `sop.json 缺节点 ${id}`)
  return [
    n['一句话'], n['产出'], n['谁做'], n['判断标准'], n['模板'],
    ...(n['怎么做'] || []), ...(n['坑'] || []),
  ].filter(Boolean).join('\n')
}

test('提示词·反截断：五个分页字段齐全，`已截断: 是` 必须给参数或导出路径', () => {
  const text = KOL_ROUTING_SECTION.text
  for (const field of ['总数', '已返回', '已截断', '还有更多', '下一页 offset']) {
    assert.ok(text.includes(field), `KOL_ROUTING_SECTION 缺分页字段「${field}」`)
  }
  assert.match(text, /已截断: 是/, '提示词必须写死 `已截断: 是` 的判定')
  assert.match(text, /不许说「就是这些」/, '提示词必须禁止把一页说成全部')
  assert.match(text, /下一页 offset=X/, '提示词必须给出「下一页 offset=X」的写法')
  assert.match(text, /导出文件路径/, '提示词要给出导出文件路径这条出路')
  assert.match(text, /没有参数的收尾/, '提示词必须禁止「数据量较大，建议分批」这类无参数收尾')
})

test('提示词·措辞三禁：不编能力、空周照实说、重名给 brandId', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /不说「Daniel 没开放／系统未提供」/, '提示词必须禁止「没开放／系统未提供」')
  assert.match(text, /以工具的实际返回为准/, '能力有无要以实际返回为准')
  assert.match(text, /不要翻本机别的 daniel 副本/, '提示词必须禁止 rg 本机旧副本后下结论')
  assert.match(text, /这一周没有排名数据/, '空周必须照实说「这一周没有排名数据」')
  assert.match(text, /候选品牌/, '重名必须从候选品牌里选')
  assert.match(text, /Halliday 在多个工作区存在，我按 3690002（brandId）取的/, '重名必须说明取的是哪一个 brandId')
  assert.match(text, /不推给系统能力/, '空周不许把锅推给系统能力')
})

test('提示词·SEO 选工具：完整排名走 daniel_seo_sov，曝光份额走 kind=exposure_sov', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /daniel_seo_sov/, '完整排名必须点名 daniel_seo_sov')
  assert.match(text, /自动取最新一周/, 'daniel_seo_sov 不传周次要自动取最新一周')
  assert.match(text, /采用周次/, '回答里必须告诉用户采用周次')
  assert.match(text, /daniel_insight_chart\(kind='exposure_sov'\)/, '曝光份额必须点名 daniel_insight_chart(kind=\'exposure_sov\')')
  assert.match(text, /曝光份额/, '提示词要写「曝光份额」')
  assert.match(text, /不能互相替代/, 'SEO 排名与曝光份额不能互相替代')
})

test('SOP 3.7（SOV／洞察收口）：分页、导出、重名、空周都写进判断标准', () => {
  const text = nodeText('3.7')
  for (const needle of ['分页', '导出', '重名', '已截断', '这一周没有排名数据', '候选品牌']) {
    assert.ok(text.includes(needle), `3.7 判断标准缺「${needle}」`)
  }
  assert.match(text, /下一页 offset=X/, '3.7 要给出翻页参数写法')
  assert.match(text, /导出 CSV 的路径与行数/, '3.7 要给出导出路径与行数')
  assert.match(text, /Halliday 在多个工作区存在，我按 3690002 取的/, '3.7 要给重名时的说明示例')
})

test('SOP 2.1（找人）：要全量必须翻页取完或导出，汇报写「本次返回 N 条，共 M 条」', () => {
  const text = nodeText('2.1')
  assert.match(text, /全部／全量/, '2.1 要写明用户要全量的场景')
  assert.match(text, /翻页取完或导出/, '2.1 要写死翻页取完或导出')
  assert.match(text, /不许只拿第一页下结论/, '2.1 不许拿第一页当全部')
  assert.match(text, /本次返回 N 条，共 M 条/, '2.1 汇报条数必须写全')
  assert.match(text, /下一页 offset=X/, '2.1 只给一页时要补下一页参数')
})

test('与 Codex daniel-insight 技能对齐：三条禁令逐字一致', { skip: !existsSync(CODEX_INSIGHT) ? '本机没有 Codex 适配包（单包安装时跳过）' : false }, () => {
  const codex = readFileSync(CODEX_INSIGHT, 'utf8')
  const app = KOL_ROUTING_SECTION.text

  // 三条禁令的关键句必须两边都能逐字找到（不要求整段相同，但关键词一个字都不能改）。
  const BANS = [
    '不说「Daniel 没开放／系统未提供」',
    '这一周没有排名数据',
    'Halliday 在多个工作区存在，我按 3690002（brandId）取的',
  ]
  for (const sentence of BANS) {
    assert.ok(codex.includes(sentence), `Codex skill 缺这条禁令原文：「${sentence}」`)
    assert.ok(app.includes(sentence), `应用提示词缺这条禁令原文：「${sentence}」`)
  }

  // 反截断的判定词也要同口径（Codex §0.6 ↔ 应用提示词）。
  for (const phrase of ['已截断: 是', '不许说「就是这些」', '下一页 offset']) {
    assert.ok(codex.includes(phrase), `Codex skill 缺分页判定「${phrase}」`)
    assert.ok(app.includes(phrase), `应用提示词缺分页判定「${phrase}」`)
  }

  // 重名走 brandId 这条两边都得有同一个入口字段。
  assert.ok(codex.includes('候选品牌'), 'Codex skill 缺「候选品牌」')
  assert.ok(app.includes('候选品牌'), '应用提示词缺「候选品牌」')
})
