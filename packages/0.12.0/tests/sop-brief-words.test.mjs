/**
 * P0 回归 · 「拆 brief 后出检索词」必须按语料结构出（node:test；只读包内 JSON，不联网、不写盘）。
 *
 * 历史：用户说「这是产品 brief」时，1.2 只回三条卖点表＋预算账＋时间倒排，
 * 词表被推到下一步——用户要的词表在那一轮根本不出现。后来补过一版自造的
 * 「六维度」，但和 Halliday 时期按 Daniel 语料做的矩阵差距很大
 * （2026-11-22 用户裁决退回重做）。
 *
 * 现在的判据全部逐字来自 `kol-discovery` 语料：
 *   §2.1.8 产品需求侧反推法（先需求侧画像，再组装检索词）
 *   §2.1.9 锚点法则（每条检索式至少 1 个锚点；能力词只能 AND）
 *   §2.1.10 呈现与词量标准（十类别 × Tag／长句／短尾词／条件词；每类 Tag ≥ 4、短尾词 ≥ 5、长句 ≥ 3；全表 ≥ 300 条；改版只增不减）
 *
 * 守五件事：
 *   ① 1.2 的 产出 把一页纸与检索词矩阵并列，写明词表是本步交付、不是下一步的产物；
 *   ② 1.2 的 产出／判断标准 出现语料规定的分层名（Tag／长句／短尾词／条件词）、十个类别与词量数字；
 *   ③ 1.2 的 怎么做 给出同样的分层与词量下限，并保留锚点与反向抽检；
 *   ④ 14 个节点 怎么做 仍 ≤5 条（精简版上限，ALL_BRIEF_LIMITS 不许被破）；
 *   ⑤ 1.3 只承接 1.2 的词表做抽检与渠道，不再另写一套；全份 sop / copy 不再出现自造维度口径。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ALL_BRIEF_LIMITS } from '../lib/sop.js'

const DIR = fileURLToPath(new URL('../packs/kol/', import.meta.url))
const SOP = JSON.parse(readFileSync(DIR + 'sop.json', 'utf8'))
const COPY = JSON.parse(readFileSync(DIR + 'copy.json', 'utf8'))

/** 一个节点里所有会被模型读到的文字。 */
function nodeText (id) {
  const n = SOP[id]
  return [
    n['一句话'], n['产出'], n['谁做'], n['判断标准'], n['模板'],
    ...(n['怎么做'] || []), ...(n['坑'] || []),
  ].filter(Boolean).join('\n')
}

/** 语料 §2.1.10 A 的四行分层（逐字）。 */
const LAYERS = ['Tag', '长句', '短尾词', '条件词']

/** 语料 §2.1.10 B 的固定十类（逐字）。 */
const CATEGORIES = [
  '品类与形态', '竞品与替代品', '官方功能', '使用场景', '人群与职业',
  '内容形态与创作者类型', '市场与语言', '节奏与档期', '品牌与型号', '扩圈相邻垂类',
]

/** 语料 §2.1.10 C 的词量下限（逐字，含空格）。 */
const WORD_COUNTS = ['Tag ≥ 4', '短尾词 ≥ 5', '长句 ≥ 3', '≥ 300 条', 'Tag ＋ 短尾词 ＋ 条件词 ＋ 长句']

test('1.2 产出：一页纸与检索词矩阵并列，分层、十类与词量数字都按语料写', () => {
  const out = SOP['1.2']['产出']
  assert.match(out, /一页纸/, '1.2 产出缺「一页纸」')
  assert.match(out, /检索词/, '1.2 产出缺「检索词」——词表又被推走了')
  assert.match(out, /不是下一步的产物/, '1.2 产出必须写明词表不是下一步的产物')
  assert.match(out, /两份交付/, '1.2 产出要把一页纸与词表并列为两份交付')
  for (const layer of LAYERS) assert.ok(out.includes(layer), `1.2 产出缺语料分层「${layer}」`)
  for (const cat of CATEGORIES) assert.ok(out.includes(cat), `1.2 产出缺语料类别「${cat}」`)
  for (const count of WORD_COUNTS) assert.ok(out.includes(count), `1.2 产出缺词量标准「${count}」`)
  for (const needle of ['锚点', '观察词']) {
    assert.ok(out.includes(needle), `1.2 产出里的词表缺「${needle}」`)
  }
})

test('1.2 判断标准：这一轮必须出现词表，且词量按语料报数与达标', () => {
  const t = SOP['1.2']['判断标准']
  assert.match(t, /这一轮回答里必须出现词表/, '1.2 判断标准缺「这一轮回答里必须出现词表」')
  assert.match(t, /只给一页纸不算完成|只交一页纸不算完成/, '1.2 判断标准缺「只给一页纸不算完成」')
  assert.match(t, /推到下一步/, '1.2 判断标准要点明「把词表推到下一步就是没做完」')
  for (const count of WORD_COUNTS) assert.ok(t.includes(count), `1.2 判断标准缺词量标准「${count}」`)
  assert.match(t, /十个类别齐全/, '1.2 判断标准要要求十个类别齐全')
  assert.match(t, /改版只增不减/, '1.2 判断标准要写「改版只增不减」')
  assert.match(t, /没有 brief 原文/, '1.2 判断标准要保留「没有 brief 原文」的处置')
  assert.match(t, /需要 brief 原文才能定/, '没有原文时判断类必须标缺 brief')
})

test('1.2 怎么做：拆完 brief 立刻按语料分层出词，带锚点与反向抽检', () => {
  const steps = SOP['1.2']['怎么做']
  const t = steps.join('\n')
  assert.match(t, /拆完 brief 立刻出检索词矩阵/, '1.2 怎么做缺「拆完 brief 立刻出检索词矩阵」这一步')
  assert.match(t, /不等下一步/, '1.2 怎么做要写明出词不等下一步')
  assert.match(t, /需求侧画像/, '1.2 怎么做要按 §2.1.8 先写需求侧画像')
  for (const layer of LAYERS) assert.ok(t.includes(layer), `1.2 怎么做缺语料分层「${layer}」`)
  for (const cat of CATEGORIES) assert.ok(t.includes(cat), `1.2 怎么做缺语料类别「${cat}」`)
  for (const count of WORD_COUNTS) assert.ok(t.includes(count), `1.2 怎么做缺词量标准「${count}」`)
  for (const needle of ['锚点', '无锚点的词一律废弃', '迁移可达性', '反向抽检']) {
    assert.ok(t.includes(needle), `1.2 怎么做缺「${needle}」`)
  }
  assert.match(t, /一份交付|两份交付/, '1.2 怎么做要把一页纸与词表并列为两份交付')
})

test('14 个节点 怎么做 仍 ≤5 条、坑 ≤3 条（精简版上限不许破）', () => {
  assert.equal(Object.keys(SOP).length, 14, 'sop.json 应仍是 14 个节点')
  assert.equal(ALL_BRIEF_LIMITS['怎么做'], 5, '精简版 怎么做 上限应仍是 5 条')
  assert.equal(ALL_BRIEF_LIMITS['坑'], 3, '精简版 坑 上限应仍是 3 条')
  for (const [id, node] of Object.entries(SOP)) {
    assert.ok(Array.isArray(node['怎么做']), `${id} 怎么做 应是数组`)
    assert.ok(node['怎么做'].length > 0, `${id} 怎么做 不能为空`)
    assert.ok(
      node['怎么做'].length <= ALL_BRIEF_LIMITS['怎么做'],
      `${id} 怎么做 有 ${node['怎么做'].length} 条，超过 ${ALL_BRIEF_LIMITS['怎么做']} 条上限`,
    )
    assert.ok(
      node['坑'].length <= ALL_BRIEF_LIMITS['坑'],
      `${id} 坑 有 ${node['坑'].length} 条，超过 ${ALL_BRIEF_LIMITS['坑']} 条上限`,
    )
  }
})

test('1.3 承接 1.2 的词表做抽检与渠道，不再另写一套类别', () => {
  const t = nodeText('1.3')
  assert.match(t, /承接 1\.2 的词表/, '1.3 要明说承接 1.2 的词表')
  assert.ok(!/维度各出一组/.test(t), '1.3 不该再写「维度各出一组」——两处各写一套')
  assert.ok(!/三组/.test(t), '1.3 还留着「三组词」的旧口径')
  // 1.3 的职责仍在：抽检、锚点、渠道三栏
  assert.match(t, /抽检|试跑/, '1.3 缺抽检')
  assert.match(t, /锚点/, '1.3 缺锚点校验')
  assert.match(t, /有没有频道数据/, '1.3 缺渠道三栏')
})

test('全份 sop / copy 不再出现自造的维度口径；词表只从 1.2 出', () => {
  const all = JSON.stringify(SOP)
  assert.ok(!/六维|六个维度/.test(all), 'sop.json 里还留着自造的维度口径')
  assert.ok(!/三组/.test(all), 'sop.json 里还有「三组」的旧口径')
  assert.ok(!/六维|六个维度|三组词/.test(JSON.stringify(COPY)), 'copy.json 里还留着旧口径')

  // 2.1 拿的必须是 1.2 出的检索词矩阵（经 1.3 抽检），不能再写成「上一步那几组」
  const t21 = nodeText('2.1')
  assert.match(t21, /1\.2 出的检索词矩阵/, '2.1 没指明词表出自 1.2，模型会以为是 1.3 才出词')
})
