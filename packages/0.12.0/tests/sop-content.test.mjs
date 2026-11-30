/**
 * SOP 正文回归 · 单测（node:test；只读包内 JSON，不联网、不写盘）。
 *
 * 守的是 2026-11-18 P0-a 修回来的内容：
 *   ① 3.3 砍价：CPM 基准（SOP 186–201）、目标价算式、还价台阶、什么时候不再还、integrated 硬底线；
 *   ② 2.3 对内审核：pitch list 6 列、CRM 提报表 11 项、三类红人、谁审（leader/mentor）；
 *   ③ 3.4 合同：>$5000 门槛、母版复制副本、对外审核 5 前置、Dennis 签名；
 *   ④ 3.6 UTM：GA 四段参数＋Nox 短链名（合称五段）、不能有空格、只报总 UV；
 *   ⑤ 3.7 请款：飞书审批路径、付款日一/三/五 14:00、PayPal 双确认、invoice 命名、与广告端配合；
 *   ⑥ 3.2 跟进节奏：2–3 天一次（不再是一周一档）；
 *   ⑦ 条款数量统一为七项，sop 与 copy 两份列表逐项一致。
 *
 * 这些句子都必须能在 SOP 原文（out/reference/kol-sop.md）里找到出处，不在此处另编数字。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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

test('3.3 砍价：CPM 基准、目标价算式、还价台阶、什么时候不再还、integrated 硬底线', () => {
  const t = nodeText('3.3')
  for (const needle of [
    'YouTube 常规 100', 'Q4 旺季 120', 'Instagram 30', 'TikTok 30', // SOP 186–201
    '基准 1.1 倍', '1.1–1.5 倍', '>1.5 倍',
    '目标价', '预算单价上限', '基准 CPM × 均播 ÷ 1000', '只让一档',
    '这三种情况不再还价', '不再还价',
    'integrated', '标题和封面必须出现品牌名', '不少于 5 分钟',
    '看语气判砍价空间',
  ]) {
    assert.ok(t.includes(needle), `3.3 缺「${needle}」——砍价章（SOP 162–185）没落全`)
  }
  // 还价四步逐条在正文里（SOP 170–179）
  assert.match(t, /还价按四步走/)
  assert.match(t, /点名他哪条内容打动了我们/)
  assert.match(t, /替代方案/)
})

test('2.3 对内审核：两张表各要什么列、三类红人、谁审', () => {
  const t = nodeText('2.3')
  for (const needle of [
    // pitch list 的列（SOP 54–58）
    'KOL 名称', '主页链接', '邮箱', '近 10 条均播', '报价', '来源',
    // CRM 红人提报表必填（SOP 141–151）
    '合作平台', 'POI 备注', '平均播放量', '合作内容和权益', '第一轮报价',
    '砍价进度', '合作视频数', '预计发布日期', '红人来源', '品牌方', '合作产品',
    '关联项目', 'handle',
    // 归谁审（SOP 121–126）
    'leader/mentor', '预计砍价金额', '审核人',
  ]) {
    assert.ok(t.includes(needle), `2.3 缺「${needle}」——对内审核（SOP 111–152）没落全`)
  }
  // 三类红人都要进库（SOP 116–118）
  assert.match(t, /确认合作的/)
  assert.match(t, /沟通中的/)
  assert.match(t, /不符合本项目需求/)
  // 没过审不许发信（SOP 54–55）
  assert.match(t, /没拿到通过结论前，一封 pitch 都没发出去/)
})

test('3.4 合同：>$5000 门槛、母版复制副本、对外 5 前置、Dennis 签名', () => {
  const t = nodeText('3.4')
  for (const needle of [
    '>$5000', '母版', '复制副本', '不在原文档上改', 'leader/mentor',
    '内部审核已通过', '已砍价到内部对齐的报价', '条款已确认', '使用权限已确认',
    '样机状态', '告知 @李和林', 'Dennis', '对内＋对外',
  ]) {
    assert.ok(t.includes(needle), `3.4 缺「${needle}」——合同与对外审核（SOP 153–160、230–239）没落全`)
  }
  assert.match(t, /5 个前置条件/)
})

test('3.6 UTM：GA 四段参数＋Nox 短链名、不能有空格、只报总 UV、发布跟进时点', () => {
  const t = nodeText('3.6')
  for (const needle of [
    'UTM', '五段', 'URL', 'Campaign Source', 'Campaign Medium', 'Campaign Name',
    'YouTube／Instagram／TikTok', 'KOL', 'YT/IG/TT_网红名称_型号',
    '不能有空格', '用 _ 代替',
    'Nox 短链', '效果监控-短链管理', '品牌名＋渠道＋网红名',
    '总 UV', '不比 PV',
    '2 天内', '4 天内',
  ]) {
    assert.ok(t.includes(needle), `3.6 缺「${needle}」——UTM 规范（SOP 280–324）没落全`)
  }
  // 谁建（SOP 294、319–320）
  assert.match(t, /我方 MKT 建/)
  assert.match(t, /广告同事/)
})

test('3.7 请款：飞书审批路径、付款日历、PayPal 双确认、invoice 命名、与广告端配合', () => {
  const t = nodeText('3.7')
  for (const needle of [
    '审批中心-财务-对外付款申请', '深圳出海一叮', '5 项目垫款', '2 INVOICE', '先票后款',
    '23', '24', '费用说明',
    '每周一、三、五', '14:00', '顺延',
    'PayPal', 'double confirm', '汇丰银行',
    'invoice', '项目名-KOL-名称-合作全款$',
    '已请款', '红人回信确认收到款项',
    '广告端', '转化数据', '内容 insight',
  ]) {
    assert.ok(t.includes(needle), `3.7 缺「${needle}」——请款（SOP 333–361）或广告端配合（SOP 375–376）没落全`)
  }
})

test('3.2 跟进节奏：2–3 天一次，不再是一周一档', () => {
  assert.ok(!nodeText('3.2').includes('一周一档'), '3.2 还留着「一周一档」')
  assert.ok(!nodeText('3.1').includes('等一周'), '3.1 还写着「等一周才有下一轮」')
  assert.match(nodeText('3.2'), /2–3 天/)
  assert.match(nodeText('3.2'), /两天一次/)
})

test('条款数量统一为七项：sop 与 copy 同序、逐项齐全，没有「六项」', () => {
  const terms = [
    '形式与条数', '品牌名＋hashtag', '发布时间与输出周期', '挂链与埋码',
    'preview 与修改次数', '保留一年与素材使用权限', '付款节点',
  ]
  const inSop = SOP['3.3']['怎么做'][1]
  assert.match(inSop, /七项一次摆全/)
  for (const term of terms) assert.ok(inSop.includes(term), `sop 3.3 条款缺「${term}」`)

  // 模板也按同序给全 7 行
  const template = SOP['3.3']['模板']
  assert.equal(template.split('\n').length, 7, '3.3 模板应是 7 行')
  for (const term of terms) assert.ok(template.includes(term), `3.3 模板缺「${term}」`)

  // copy.json 的键名保留（避免连锁），但显示文案必须是七项且同序
  const inCopy = COPY['next.six_terms']
  assert.match(inCopy, /七项/)
  for (const term of terms) assert.ok(inCopy.includes(term), `copy 话术缺「${term}」`)

  // 条款语境里不再出现「六项」（briefOf 六个字段、pitch list 六列是另外两回事）
  assert.ok(!/把六项|六项条款/.test(inSop), 'sop 3.3 还写着六项')
  assert.ok(!/把六项|六项条款/.test(inCopy), 'copy 还写着六项')
})

/* ── 覆盖矩阵里原本标「缺失」的条目（2026-11-19 补）──────────────── */

test('红人四类与合作定位（SOP 3–23）：四类用法＋筛选侧重都在 2.2', () => {
  const t = nodeText('2.2')
  for (const needle of ['头部', '垂直', '腰尾', '短视频', '带量', '曝光', '铺量', '广告素材']) {
    assert.ok(t.includes(needle), `2.2 缺四类红人里的「${needle}」`)
  }
  assert.match(t, /互动和制作能力不能差|播放差／互动差／内容差的不建联/)
  assert.match(t, /同一个号可能占两类/)
})

test('IG 联系电话三种取法＋私信 5 封/天（SOP 45–49）在 2.2', () => {
  const t = nodeText('2.2')
  for (const needle of ['Meta Business Suite', 'contact us', '每天 5 封', '个人网站', '不要多人切换登录']) {
    assert.ok(t.includes(needle), `2.2 缺 IG 取邮箱规则「${needle}」`)
  }
})

test('池子捞干三招（SOP 50–53）在 2.1', () => {
  const t = nodeText('2.1')
  assert.match(t, /竞品社媒账号下发过内容的红人/)
  assert.match(t, /非垂直/)
  assert.match(t, /关注列表/)
  assert.match(t, /帖子评论/)
})

test('收藏夹公开、同项目防重复、跨项目查 six gong（SOP 56–64）在 2.4', () => {
  const t = nodeText('2.4')
  for (const needle of ['收藏夹全部公开', '多个项目文件夹', 'six gong', '重复 pitch']) {
    assert.ok(t.includes(needle), `2.4 缺收藏夹／跨项目查重规则「${needle}」`)
  }
})

test('Nox 批量触达工序（SOP 67–85）在 3.1', () => {
  const t = nodeText('3.1')
  for (const needle of [
    '企业邮箱', 'six 企业邮箱', '项目名+渠道+使用人+时间', '全部子账号',
    '先手写', '变量', '模板', '2–3 天',
  ]) {
    assert.ok(t.includes(needle), `3.1 缺 Nox 批量触达工序「${needle}」`)
  }
})

test('名单规模 15% 跑单余量（SOP 273）在 1.1；发布后 ROI／评论／销售／周查（SOP 325–329）在 3.7', () => {
  assert.match(nodeText('1.1'), /1\.15/)
  assert.match(nodeText('1.1'), /15%/)
  const t = nodeText('3.7')
  for (const needle of ['ROI 表', '评论风向', '销售变化', '每周查一次']) {
    assert.ok(t.includes(needle), `3.7 缺发布后跟进「${needle}」`)
  }
})
