/**
 * 检索词矩阵 · 按语料重写的守护测试（node:test；不联网、不写盘）。
 *
 * 背景（2026-11-22 用户裁决）：拆 brief 后出的六个维度是自造的，和 Halliday 时期
 * 基于 Daniel 的矩阵差距很大。判据必须回到 `kol-discovery` 语料：
 *   §2.1.8 产品需求侧反推法
 *   §2.1.9 检索式缺陷防治（锚点法则／迁移可达性／反向抽检）
 *   §2.1.10 检索词矩阵的呈现与词量标准（十类别 × Tag／长句／短尾词／条件词）
 *
 * 守四件事：
 *   ① 1.2 产出／判断标准里出现语料的分层名与词量数字，且这些字符串能在语料原文里逐字找到；
 *   ② brief 场景的 kol_guide 返回带「必读语料: kol-discovery」；
 *   ③ 系统提示词含硬规则：出检索词前必须读 kol-discovery，按语料结构出，不许自造维度；
 *   ④ 生产文件里不再出现旧的「六维」硬编码表述。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply, KOL_ROUTING_SECTION } from '../lib/index.js'

const ROOT = new URL('../', import.meta.url)
const SOP = JSON.parse(readFileSync(fileURLToPath(new URL('packs/kol/sop.json', ROOT)), 'utf8'))
const CORPUS = readFileSync(
  fileURLToPath(new URL('vendor/data/daniel-cli/mcp/corpus/kol-discovery/references/10-discovery-steps.md', ROOT)),
  'utf8',
)

/** 语料 §2.1.10 A 的四行分层（逐字）。 */
const LAYERS = ['Tag', '长句', '短尾词', '条件词']

/** 语料 §2.1.10 B 的固定十类（逐字，顺序不可换）。 */
const CATEGORIES = [
  '品类与形态', '竞品与替代品', '官方功能', '使用场景', '人群与职业',
  '内容形态与创作者类型', '市场与语言', '节奏与档期', '品牌与型号', '扩圈相邻垂类',
]

/** 语料 §2.1.10 C 的词量下限（逐字，含空格）。 */
const WORD_COUNTS = ['Tag ≥ 4', '短尾词 ≥ 5', '长句 ≥ 3', '≥ 300 条', 'Tag ＋ 短尾词 ＋ 条件词 ＋ 长句']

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

test('语料原文核对：分层名、十类别、词量数字都能在 kol-discovery 里逐字找到', () => {
  for (const layer of LAYERS) assert.ok(CORPUS.includes(layer), `语料原文缺分层名「${layer}」`)
  for (const cat of CATEGORIES) assert.ok(CORPUS.includes(cat), `语料原文缺类别「${cat}」`)
  assert.ok(CORPUS.includes('每类：Tag ≥ 4、短尾词 ≥ 5、长句 ≥ 3'), '语料原文缺每类词量下限整句')
  // 语料里这句带 Markdown 粗体标记（`**≥ 300 条**`），比对时允许标记存在。
  assert.match(CORPUS, /全表合计（Tag ＋ 短尾词 ＋ 条件词 ＋ 长句）\*{0,2}≥ 300 条/, '语料原文缺全表词量下限整句')
  assert.ok(CORPUS.includes('改版只增不减'), '语料原文缺「改版只增不减」')
})

test('1.2 产出：分层名与词量数字按语料写，且一页纸与词表并列', () => {
  const out = SOP['1.2']['产出']
  assert.match(out, /一页纸/, '1.2 产出缺「一页纸」')
  assert.match(out, /不是下一步的产物/, '1.2 产出必须写明词表不是下一步的产物')
  for (const layer of LAYERS) assert.ok(out.includes(layer), `1.2 产出缺分层「${layer}」`)
  for (const cat of CATEGORIES) assert.ok(out.includes(cat), `1.2 产出缺类别「${cat}」`)
  for (const count of WORD_COUNTS) assert.ok(out.includes(count), `1.2 产出缺词量数字「${count}」`)
})

test('1.2 判断标准：词量下限与「改版只增不减」都写进去，并保留无 brief 原文规则', () => {
  const t = SOP['1.2']['判断标准']
  for (const count of WORD_COUNTS) assert.ok(t.includes(count), `1.2 判断标准缺词量数字「${count}」`)
  assert.match(t, /改版只增不减/, '1.2 判断标准缺「改版只增不减」')
  assert.match(t, /十个类别齐全/, '1.2 判断标准缺十个类别齐全')
  assert.match(t, /没有 brief 原文/, '1.2 判断标准必须保留无 brief 原文的处置')
  assert.match(t, /需要 brief 原文才能定/, '判断类必须标「需要 brief 原文才能定」')
})

test('长句行写明「自然语言搜索层」：NP 与 LT／LT-E 都按一条一句写', () => {
  const text = [SOP['1.2']['产出'], ...(SOP['1.2']['怎么做'] || [])].join('\n')
  assert.match(text, /自然语言搜索层/, '1.2 要写明长句＝自然语言搜索层')
  assert.match(text, /NP/, '1.2 要写 NP 自然语言提示词')
  assert.match(text, /LT/, '1.2 要写 LT 长尾词／LT-E 扩圈')
})

test('brief 场景的返回带「必读语料: kol-discovery」', async () => {
  const guide = await guideTool()
  const question = [
    '这是品牌方的 brief：',
    '产品：Halliday 智能眼镜（提词、翻译）',
    '目标市场：美国',
    '帮我拆一下，出检索词矩阵。',
  ].join('\n')
  const out = await guide.execute({ question }, {})
  assert.equal(out.ok, true)
  assert.ok(out.data['判据']?.['本步交付'], '贴 brief 的场景必须带「判据·本步交付」')

  const corpus = out.data['必读语料']
  assert.ok(Array.isArray(corpus) && corpus.length > 0, 'brief 场景必须带「必读语料」')
  const one = corpus.find(item => item['名称'] === 'kol-discovery')
  assert.ok(one, `必读语料里没有 kol-discovery：${JSON.stringify(corpus)}`)
  assert.match(String(one['怎么读']), /daniel_skills_read\(\{skill:'kol-discovery'\}\)/, '要给出读法')
})

test('提示词硬规则：出检索词前必须读 kol-discovery、按语料结构出、不许自造维度', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /daniel_skills_read\(\{skill:'kol-discovery'\}\)/, '提示词缺「出词前读 kol-discovery」')
  assert.match(text, /不许自造维度/, '提示词缺「不许自造维度」')
  assert.match(text, /十个类别/, '提示词缺十个类别')
  for (const layer of LAYERS) assert.ok(text.includes(layer), `提示词缺分层「${layer}」`)
  for (const count of WORD_COUNTS) assert.ok(text.includes(count), `提示词缺词量数字「${count}」`)
})

test('不再出现旧的「六维」硬编码表述（生产文件逐个扫）', () => {
  const files = [
    'packs/kol/sop.json',
    'packs/kol/dict.json',
    'packs/kol/modules.json',
    'lib/index.js',
    'lib/question-type.js',
    'lib/kol-guide.js',
  ]
  for (const rel of files) {
    const text = readFileSync(fileURLToPath(new URL(rel, ROOT)), 'utf8')
    assert.ok(!/六维|六个维度/.test(text), `${rel} 里还留着旧的维度硬编码`)
  }
})
