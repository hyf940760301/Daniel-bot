/**
 * P0 · 社媒洞察三个子模块的**语义分流**守护测试
 * （SEO 声量份额／曝光声量份额／行动中心）。
 *
 * 这一组测试钉的是四件在旧版里混在一起的事：
 *   ① 一句话先判口径，判不清就「需要澄清」，**绝不默认曝光**；
 *   ② 两种 SOV 的图表不共用 title／unit（SEO 排名／曝光播放份额）；
 *   ③ 缺口径时**零发包**，并返回一句问题＋三个选项；
 *   ④ 字段缺失清单逐项可追溯（不是硬编码空话），中英对照表三列齐全。
 *
 * 跑法：node --test tests/insight-semantics.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { apply, __setRunnerForTests, KOL_ROUTING_SECTION } from '../lib/index.js'
import { classifyQuestion } from '../lib/question-type.js'
import { fieldListOf, missingOf, missingEvidenceOf, moduleOf, normalizeCaliber } from '../lib/glossary.js'

const ROOT = new URL('../', import.meta.url)
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, ROOT)), 'utf8')
const GLOSSARY = JSON.parse(read('packs/kol/glossary.json'))

function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

const { ctx, got } = fakeCtx()
apply(ctx, { python: 'python3', timeoutMs: 5000, trace: 'off' })
const TOOL = (name) => {
  const t = got.find((x) => x.name === name)
  assert.ok(t, `${name} 没注册上`)
  return t
}
const CHART = TOOL('daniel_insight_chart')
const ACTION = TOOL('daniel_action_center')
const RUN = TOOL('daniel_run')

let CALLS = []
let RESPONSE = null
__setRunnerForTests((argv) => {
  CALLS.push(argv)
  if (typeof RESPONSE === 'function') return RESPONSE(argv)
  return RESPONSE
})

function mock (response) {
  CALLS = []
  RESPONSE = response
  return () => { CALLS = []; RESPONSE = null }
}

/** 曝光口径：`sov overview` 的载荷（dashboard.getSovOverview）。 */
function exposurePayload () {
  return {
    overview: {
      totalViews: 1234567,
      totalVideos: 98,
      brands: [
        { name: 'RayNeo', share: 27.3, viewCount: 337000, videoCount: 30 },
        { name: 'Halliday', share: 2.7, viewCount: 33300, videoCount: 3 },
      ],
    },
    availableBrands: ['RayNeo', 'Halliday'],
  }
}

/** SEO 口径：`sov seo-heatmap` 的载荷（seoSov.getHeatmap，CLI 已整形）。 */
function seoPayload () {
  return {
    周次: '2026-W41',
    关键词数: 2,
    品牌数: 2,
    本品牌: 'Halliday',
    关键词: ['ai glasses review', 'ai glasses for meetings'],
    品牌: ['Halliday', 'RayNeo'],
    热力图: {
      'ai glasses review': { Halliday: { 排名: 8 }, RayNeo: { 排名: 1 } },
      'ai glasses for meetings': { Halliday: { 排名: 1 }, RayNeo: { 排名: 4 } },
    },
  }
}

/** 周快照列表（接口按新→旧返回；这里故意再给一个乱序版本验证「取最新」）。 */
function seoWeeksPayload (labels = ['2026-W42', '2026-W41', '2026-W40']) {
  return { 周次数: labels.length, 周次: labels.map((周次) => ({ 周次 })) }
}

/** 单品牌热力图：明细行数应等于关键词数（一行一个关键词）。 */
function seoOneBrandPayload () {
  return {
    周次: '2026-W42',
    关键词数: 4,
    品牌数: 1,
    本品牌: 'Halliday',
    关键词: ['ai glasses review', 'ai glasses for meetings', 'ai glasses battery', 'ai glasses price'],
    品牌: ['Halliday'],
    热力图: {
      'ai glasses review': { Halliday: { 排名: 8, 视频标题: 'Review A', 播放量: 12000 } },
      'ai glasses for meetings': { Halliday: { 排名: 1, 视频标题: 'Meetings B', 播放量: 45000 } },
      'ai glasses battery': { Halliday: { 排名: 5, 视频标题: 'Battery C', 播放量: 8000 } },
      // 第 4 个关键词没有排名：明细仍要保留这一行，并排在最后。
      'ai glasses price': { Halliday: { 视频标题: 'Price D' } },
    },
  }
}

/** 40 个关键词 × 8 个品牌 = 320 个格；部分格没有排名，用来验证分页不重不漏、空值排最后。 */
function seoBigPayload ({ keywords = 40, brands = 8 } = {}) {
  const kws = Array.from({ length: keywords }, (_, i) => `kw-${String(i + 1).padStart(2, '0')}`)
  const bs = Array.from({ length: brands }, (_, i) => `brand-${i + 1}`)
  const 热力图 = {}
  kws.forEach((kw, i) => {
    热力图[kw] = {}
    bs.forEach((b, j) => {
      // 每 11 个格留一个空排名，保证「空值排最后」也有数据可验。
      if ((i + j) % 11 === 0) return
      Object.assign(热力图[kw], {
        [b]: { 排名: ((i * 7 + j * 3) % 80) + 1, 视频标题: `video-${i}-${j}`, 播放量: 1000 + i * 10 + j },
      })
    })
  })
  return {
    周次: '2026-W42',
    关键词数: keywords,
    品牌数: brands,
    本品牌: bs[0],
    关键词: kws,
    品牌: bs,
    热力图,
  }
}

/** 空热力图：40 个关键词一个都没命中。 */
function seoEmptyPayload ({ keywords = 40 } = {}) {
  const kws = Array.from({ length: keywords }, (_, i) => `kw-${i + 1}`)
  return {
    周次: '2026-W42',
    关键词数: keywords,
    品牌数: 8,
    本品牌: 'Halliday',
    关键词: kws,
    品牌: ['Halliday', 'RayNeo'],
    热力图: {},
  }
}

/** 用指定配置另起一套工具（导出测试要换数据落点，不能写到真实 HOME）。 */
function toolsWith (config) {
  const bag = []
  apply({ tools: { register: (t) => bag.push(t) } }, { python: 'python3', timeoutMs: 5000, trace: 'off', ...config })
  return (name) => {
    const t = bag.find((x) => x.name === name)
    assert.ok(t, `${name} 没注册上`)
    return t
  }
}

/* ── ① 三句样例：判成三个口径 ─────────────────────────────────────────── */

test('语义分流：三句样例分别判成 seo_sov／exposure_sov／action_center', () => {
  const seo = classifyQuestion('这周 SEO 声量份额怎么样，关键词排名有没有涨')
  assert.equal(seo.id, 'insight')
  assert.equal(seo.洞察口径, 'seo_sov', seo.依据)
  assert.equal(seo.需要澄清, false)

  const exposure = classifyQuestion('近 30 天竞品的播放份额和视频数是多少')
  assert.equal(exposure.id, 'insight')
  assert.equal(exposure.洞察口径, 'exposure_sov', exposure.依据)

  const action = classifyQuestion('行动中心里这周有什么待办，还有几张审核单')
  assert.equal(action.id, 'insight')
  assert.equal(action.洞察口径, 'action_center', action.依据)
})

test('语义分流：两类词同句出现时判「需要澄清」，不猜其中一个', () => {
  const mixed = classifyQuestion('把份额和关键词排名放在一起看')
  assert.equal(mixed.id, 'insight')
  assert.equal(mixed.洞察口径, null, '两类词都在，不能判成任何单一口径')
  assert.equal(mixed.需要澄清, true)
  assert.match(mixed.澄清问题, /搜索排名口径/)
  assert.match(mixed.澄清问题, /播放口径/)
  assert.equal(mixed.口径候选.length >= 2, true)
  // 关键回归：旧版这里会默认曝光；现在必须为空
  assert.notEqual(mixed.洞察口径, 'exposure_sov')
})

test('语义分流：只有泛词（声量／SOV）时也要问，不许默认曝光', () => {
  for (const q of ['这轮占多少声量', '看看 SOV', '出一份声量报告']) {
    const r = classifyQuestion(q)
    assert.equal(r.id, 'insight', q)
    assert.equal(r.洞察口径, null, `${q} 不许默认成某个口径`)
    assert.equal(r.需要澄清, true, `${q} 必须标需要澄清`)
    assert.notEqual(r.洞察口径, 'exposure_sov')
  }
})

/* ── ② 两种 SOV 的图表 title／unit 不同 ─────────────────────────────── */

test('图表：SEO 口径画「关键词排名（名）」，曝光口径画「播放份额（%）」，不共用 title/unit', async () => {
  let restore = mock({ ok: true, exitCode: 0, data: exposurePayload(), error: null })
  let exp
  try {
    exp = await CHART.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov', country: 'US' }, {})
  } finally { restore() }
  assert.equal(exp.ok, true, JSON.stringify(exp))
  assert.equal(exp['图表'].unit, '%')
  assert.match(exp['图表'].title, /曝光口径/)
  assert.match(exp['图表'].title, /播放份额/)

  restore = mock((argv) => (argv[1] === 'seo-weeks'
    ? { ok: true, exitCode: 0, data: { 周次数: 1, 周次: [{ 周次: '2026-W41' }] }, error: null }
    : { ok: true, exitCode: 0, data: seoPayload(), error: null }))
  let seo
  try {
    seo = await CHART.execute({ brand: 'Halliday', kind: 'seo_sov', '口径': 'seo_sov', country: 'US' }, {})
  } finally { restore() }
  assert.equal(seo.ok, true, JSON.stringify(seo))
  assert.equal(seo['图表'].unit, '名')
  assert.match(seo['图表'].title, /SEO 口径/)
  assert.match(seo['图表'].title, /排名/)

  assert.notEqual(seo['图表'].title, exp['图表'].title, '两种 SOV 不许共用同一个 title')
  assert.notEqual(seo['图表'].unit, exp['图表'].unit, '两种 SOV 不许共用同一个 unit')
  // 数字与接口逐项相等：排名升序，取本品牌
  assert.deepEqual(seo['图表'].series.map((s) => [s.label, s.value]), [
    ['ai glasses for meetings', 1],
    ['ai glasses review', 8],
  ])
})

/* ── ③ 缺口径：零发包＋三选项；确认后带「本次口径」 ──────────────────── */

test('缺口径：daniel_insight_chart 不取数，返回需要确认＋三个选项', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: exposurePayload(), error: null })
  try {
    for (const args of [
      { brand: 'Halliday', kind: 'sov' },
      { brand: 'Halliday', kind: 'exposure_sov' },
      { brand: 'Halliday', kind: 'seo_sov' },
    ]) {
      CALLS = []
      const out = await CHART.execute(args, {})
      assert.equal(CALLS.length, 0, `缺口径（${JSON.stringify(args)}）时一次 CLI 都不许调`)
      assert.equal(out.ok, false)
      assert.ok(out['需要确认'], '要返回需要确认')
      assert.match(out['需要确认']['问题'], /搜索排名口径.*播放口径.*行动中心/)
      assert.equal(out['需要确认']['选项'].length, 3)
      assert.deepEqual(out['需要确认']['选项'].map((x) => x['代码']), ['seo_sov', 'exposure_sov', 'action_center'])
      for (const o of out['需要确认']['选项']) {
        assert.ok(o['英文名'], '每个选项要有英文名')
        assert.ok(o['命令名'], '每个选项要有命令名')
        assert.ok(Array.isArray(o['能回答']) && o['能回答'].length, '每个选项要写能回答什么')
      }
      assert.match(out['需要确认']['说明'], /确认后我才取数/)
      assert.equal(out['本次是否发包'], '没有')
    }
  } finally { restore() }
})

test('缺口径：daniel_action_center 不取数；确认后返回本次口径', async () => {
  const restore = mock((argv) => {
    if (argv[1] === 'status') {
      return { ok: true, exitCode: 0, data: { 周洞察: { 已生成: true }, 采集任务: {}, 可以生成: true }, error: null }
    }
    return { ok: true, exitCode: 0, data: { keywords: [], activeCount: 0, limit: 60, remaining: 60 }, error: null }
  })
  try {
    CALLS = []
    const need = await ACTION.execute({ brand: 'Halliday' }, {})
    assert.equal(CALLS.length, 0, '行动中心缺口径时一次 CLI 都不许调')
    assert.ok(need['需要确认'])
    assert.equal(need['需要确认']['选项'].length, 3)

    CALLS = []
    const out = await ACTION.execute({ brand: 'Halliday', '口径': 'action_center' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out['本次口径']['代码'], 'action_center')
    assert.equal(out['本次口径']['中文名'], '内容情报', '优先用系统中文名')
    assert.equal(out['本次口径']['英文名'], 'Action Center')
    assert.match(out['本次口径']['命令名'], /daniel intel/)
    assert.ok(out['字段清单'].some((f) => f['系统字段'] === 'actionType'))
    assert.ok(out['本口径缺失'].some((f) => f['项'] === '情感'))
    assert.equal(CALLS.length, 5, '确认后：1 次报告探测 ＋ 四条只读命令各一次')
  } finally { restore() }
})

test('缺口径：daniel_run 的 sov／intel 用法不取数；确认后带本次口径', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { brands: [] }, error: null })
  try {
    for (const argv of [['sov', 'overview', '--brand', 'Halliday'], ['intel', 'actions', '--brand', 'Halliday']]) {
      CALLS = []
      const out = await RUN.execute({ argv }, {})
      assert.equal(CALLS.length, 0, `${argv.join(' ')} 缺口径时不许取数`)
      assert.ok(out['需要确认'])
      assert.match(out['命令（未执行）'], /^sov|^intel/)
    }

    CALLS = []
    const ok = await RUN.execute({ argv: ['sov', 'overview', '--brand', 'Halliday'], '口径': 'exposure_sov' }, {})
    assert.equal(ok.ok, true)
    assert.equal(ok['本次口径']['英文名'], 'Exposure SOV')
    assert.equal(CALLS.length, 1)

    // 口径与命令不符：也不取数
    CALLS = []
    const wrong = await RUN.execute({ argv: ['sov', 'overview', '--brand', 'Halliday'], '口径': 'seo_sov' }, {})
    assert.equal(CALLS.length, 0, '口径与命令不符时不许取数')
    assert.ok(wrong['需要确认'])
  } finally { restore() }
})

/* ── ④ 字段清单／缺失清单：逐项可追溯，不是空话 ────────────────────────── */

test('字段清单：每个字段都能在词表、源码或实测原文里找到依据', () => {
  const sources = {
    seo_sov: read('vendor/.kol-tools/daniel_sov.py') + read('vendor/data/daniel-cli/daniel_cli/commands/mod_sov.py'),
    exposure_sov: read('vendor/.kol-tools/daniel_sov.py') + read('vendor/data/daniel-cli/daniel_cli/commands/mod_sov.py'),
    action_center: read('vendor/.kol-tools/daniel_intel.py') + read('vendor/data/daniel-cli/daniel_cli/commands/mod_intel.py'),
  }
  for (const code of ['seo_sov', 'exposure_sov', 'action_center']) {
    const m = moduleOf(code)
    assert.ok(m, `${code} 缺词表条目`)
    const supplement = new Map((m['实测补充字段'] || []).map((x) => [x['字段'], x['依据']]))
    const fields = fieldListOf(code)
    assert.ok(fields.length >= 5, `${code} 的字段清单太少`)
    for (const f of fields) {
      assert.ok(f['中文名'] && f['系统字段'], `${code} 字段缺中文名/系统字段`)
      assert.ok(f['引用写法'].includes(`系统字段：${f['系统字段']}`), `${code}.${f['系统字段']} 引用写法缺系统字段名`)
      const inSource = sources[code].includes(f['系统字段'])
      const inSupplement = supplement.has(f['系统字段']) && String(supplement.get(f['系统字段'])).includes(f['系统字段'])
      assert.ok(inSource || inSupplement, `${code}.${f['系统字段']} 在源码与实测原文里都找不到依据（疑似硬编码）`)
    }
  }
})

test('缺失清单：逐项写清系统字段与查过哪些路由；搜索量／情感确实不在系统里', () => {
  const allVendor = read('vendor/.kol-tools/daniel_sov.py')
    + read('vendor/.kol-tools/daniel_intel.py')
    + read('vendor/data/daniel-cli/daniel_cli/commands/mod_mentions.py')
    + read('vendor/data/daniel-cli/daniel_cli/commands/mod_sov.py')
    + read('vendor/data/daniel-cli/daniel_cli/commands/mod_intel.py')

  for (const code of ['seo_sov', 'exposure_sov', 'action_center']) {
    const raw = missingEvidenceOf(code)
    const out = missingOf(code)
    assert.ok(raw.length >= 3, `${code} 的缺失清单太少`)
    assert.equal(raw.length, out.length)
    for (const x of raw) {
      assert.ok(x['项'], `${code} 缺项名`)
      assert.ok(x['系统字段'], `${code}.${x['项']} 缺系统字段`)
      assert.ok(x['说明'] && x['说明'].length >= 8, `${code}.${x['项']} 的说明像空话`)
      assert.ok(Array.isArray(x['查过']) && x['查过'].length, `${code}.${x['项']} 没写查过哪些路由`)
      assert.ok(x['依据'], `${code}.${x['项']} 缺依据`)
    }
    // 不能同一个人既在「能拿到」又在「没返回」
    const provided = new Set(fieldListOf(code).map((f) => f['系统字段']))
    for (const x of out) {
      if (provided.has(x['系统字段'])) {
        assert.fail(`${code}.${x['系统字段']} 同时出现在字段清单与本口径缺失里`)
      }
    }
  }

  // 硬证据：这三个字段名在整个能力层源码里都不存在 ⇒ 「系统没返回」不是我们编的
  for (const token of ['searchVolume', 'sentiment', 'monthlyTrend']) {
    if (token === 'monthlyTrend') {
      // 提及口径有 monthlyTrend（另一模块）；三个洞察口径的源码里没有
      const insightSources = read('vendor/.kol-tools/daniel_sov.py')
        + read('vendor/.kol-tools/daniel_intel.py')
        + read('vendor/data/daniel-cli/daniel_cli/commands/mod_sov.py')
        + read('vendor/data/daniel-cli/daniel_cli/commands/mod_intel.py')
      assert.equal(insightSources.includes(token), false, `${token} 不该出现在三个洞察口径的源码里`)
    } else {
      assert.equal(allVendor.includes(token), false, `${token} 不该出现在任何能力层源码里`)
    }
  }
})

test('中英对照表：模块三列齐全；系统没中文名的显式标注，不硬编', () => {
  for (const [code, m] of Object.entries(GLOSSARY.modules)) {
    assert.ok('中文名' in m, `${code} 缺中文名列`)
    assert.ok(m['英文名'], `${code} 缺英文名`)
    assert.ok(m['命令名'], `${code} 缺命令名`)
    if (m['中文名'] === null) {
      assert.equal(m['中文名缺失'], true, `${code} 没有中文名就必须显式标注「缺失」`)
      assert.ok(m['中文说明'], `${code} 缺中文说明`)
    } else {
      assert.ok(m['中文名来源'], `${code} 的中文名必须给出系统出处，不能自己翻`)
    }
  }
  assert.equal(GLOSSARY.modules['seo_sov']['中文名'], null)
  assert.equal(GLOSSARY.modules['seo_sov']['中文名缺失'], true)
  assert.equal(GLOSSARY.modules['exposure_sov']['中文名'], '声量份额')
  assert.equal(GLOSSARY.modules['action_center']['中文名'], '内容情报')
})

test('中英对照表：字段引用写法都能写成「中文（系统字段：english）」；工具输出不出现表外字段', async () => {
  for (const f of GLOSSARY.fields) {
    assert.ok(f['中文名'] && f['英文名'], '字段缺中文名或英文名')
    if (f['系统是否提供'] === false) {
      assert.ok(String(f['引用写法']).includes(f['英文名']), f['英文名'] + ' 的缺失引用写法不规范')
    } else {
      assert.ok(String(f['引用写法']).includes('系统字段：' + f['英文名']), f['英文名'] + ' 的引用写法不规范')
    }
  }
  const names = new Set(GLOSSARY.fields.map((f) => f['英文名']))
  const routeLike = new Set(['exposureSov.getBrandVideos', 'reviews[]'])   // 缺失项写的是「路由/列表」而非字段
  for (const [code, list] of Object.entries(GLOSSARY['缺失'])) {
    for (const x of list) {
      assert.ok(names.has(x['系统字段']) || routeLike.has(x['系统字段']),
        `缺失项「${x['项']}」（${code}）的字段名不在映射表里：${x['系统字段']}`)
    }
  }
  // 工具实际返回的字段清单／缺失清单也必须在表内
  const restore = mock((argv) => (argv[1] === 'seo-weeks'
    ? { ok: true, exitCode: 0, data: { 周次数: 1 }, error: null }
    : { ok: true, exitCode: 0, data: { 关键词数: 0 }, error: null }))
  try {
    const out = await CHART.execute({ brand: 'Halliday', kind: 'seo_sov', '口径': 'seo_sov' }, {})
    for (const f of out['字段清单']) assert.ok(names.has(f['系统字段']), `表外字段：${f['系统字段']}`)
    for (const x of out['本口径缺失']) {
      assert.ok(names.has(x['系统字段']) || routeLike.has(x['系统字段']), `表外缺失字段：${x['系统字段']}`)
    }
    // 行动中心的字段清单同样只能出现表内字段
    const action = await ACTION.execute({ brand: 'Halliday', '口径': 'action_center' }, {})
    for (const f of action['字段清单']) assert.ok(names.has(f['系统字段']), `行动中心表外字段：${f['系统字段']}`)
    for (const x of action['本口径缺失']) {
      assert.ok(names.has(x['系统字段']) || routeLike.has(x['系统字段']), `行动中心表外缺失字段：${x['系统字段']}`)
    }
  } finally { restore() }
})

/* ── ⑤ 行动中心：无数据用业务语言，不说技术话 ─────────────────────────── */

test('行动中心：接口返回 0 条时如实说「0 条／没有」，不冒充失败也不编数', async () => {
  const restore = mock((argv) => {
    const key = argv.join(' ')
    if (key.startsWith('intel actions')) return { ok: true, exitCode: 0, data: [], error: null }
    if (key.startsWith('intel keywords')) return { ok: true, exitCode: 0, data: { keywords: [], activeCount: 0, limit: 60, remaining: 60 }, error: null }
    if (key.startsWith('intel topics')) return { ok: true, exitCode: 0, data: [], error: null }
    return { ok: true, exitCode: 0, data: [], error: null }
  })
  try {
    const out = await ACTION.execute({ brand: 'Halliday', '口径': 'action_center' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out['待办']['条数'], 0)
    assert.equal(out['审核单']['条数'], 0)
    assert.match(out['数据情况']['待办'], /0 条.*不是没跑出来/)
    assert.match(out['数据情况']['审核单'], /0 张.*不是没跑出来/)
    assert.match(out['说明'], /待办 0 条（系统字段：actionCenter\.actions\.list）/)
    // 不许把「0 条」写成技术错误，也不许编一个数字
    assert.equal(/HTTP 500|Internal Server Error|undefined|null/.test(JSON.stringify(out)), false)
  } finally { restore() }
})

test('行动中心：全挂时 ok=false、给业务语言、不返回空数字', async () => {
  const restore = mock({ ok: false, exitCode: 1, data: null, error: { kind: 'upstream', message: 'HTTP 500 Internal Server Error' } })
  try {
    const out = await ACTION.execute({ brand: 'Halliday', '口径': 'action_center' }, {})
    assert.equal(out.ok, false)
    assert.match(out['说明'], /没读到行动中心的任何一块/)
    assert.equal(/HTTP 500|Internal Server Error/.test(out['说明']), false)
    assert.equal('待办' in out, false)
  } finally { restore() }
})

/* ── ⑤b 「未跑」与「无数据」分开：先探、零触发、确认后才跑 ─────────────── */

test('未跑（曝光）：返回「需要先跑一份」＋完整触发参数，一次都不触发', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { overview: { brands: [] }, availableBrands: [] }, error: null })
  try {
    CALLS = []
    const out = await CHART.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov', country: 'US', days: 30 }, {})
    assert.equal(out.ok, false)
    const first = out['需要先跑一份']
    assert.ok(first, '没跑过必须返回「需要先跑一份」')
    assert.match(first['说明'], /没有.*报告/)
    assert.match(first['说明'], /不是系统没有这个能力|不是.*没有.*能力/)
    assert.equal(first['这是写操作'], true)
    assert.deepEqual(Object.keys(first['将触发的参数']).sort(), ['平台', '市场', '品牌', '时间窗'].sort())
    assert.equal(first['将触发的参数']['品牌'], 'Halliday')
    assert.equal(first['将触发的参数']['市场'], 'US')
    assert.match(first['将触发的参数']['时间窗'], /30 天/)
    assert.match(first['写命令'], /run-exposure/)
    assert.match(first['下一步'], /daniel_write_plan/)
    assert.match(first['查询进度'], /daniel_insight_status/)
    // 只做了只读探测，没有任何触发
    assert.ok(CALLS.length >= 1, '至少要读一次 overview')
    assert.equal(CALLS.some((a) => a.includes('--confirm') || a.includes('run-exposure') || a.includes('run-seo')), false, '没确认前不许触发采集')
  } finally { restore() }
})

test('未跑（SEO）：seo-weeks 是 0 周时返回「需要先跑一份」，不继续取热力图', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { 周次数: 0, 周次: [] }, error: null })
  try {
    CALLS = []
    const out = await CHART.execute({ brand: 'Halliday', kind: 'seo_sov', '口径': 'seo_sov', country: 'US' }, {})
    assert.ok(out['需要先跑一份'])
    assert.match(out['需要先跑一份']['写命令'], /run-seo/)
    assert.equal(CALLS.some((a) => a[1] === 'seo-heatmap'), false, '未跑时不许继续取热力图')
    assert.equal(CALLS.some((a) => a.includes('--confirm')), false)
  } finally { restore() }
})

test('未跑（行动中心）：只读一次 status，返回「需要先跑一份」，不拉四条列表', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { 周洞察: '（本轮还没生成）', 采集任务: {}, 可以生成: false, 卡点: [] }, error: null })
  try {
    CALLS = []
    const out = await ACTION.execute({ brand: 'Halliday', '口径': 'action_center' }, {})
    assert.ok(out['需要先跑一份'])
    assert.match(out['需要先跑一份']['写命令'], /intel refresh/)
    assert.equal(CALLS.length, 1, '只探一次状态')
    assert.equal(CALLS[0][1], 'status')
    assert.equal(CALLS.some((a) => a[1] === 'actions'), false)
  } finally { restore() }
})

test('正在跑（行动中心）：返回进度状态，不重复触发、不当成「没跑过」', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { 周洞察: '（本轮还没生成）', 采集任务: { exposure: { 状态: 'running', 进度: 40 } }, 卡点: [] }, error: null })
  try {
    const out = await ACTION.execute({ brand: 'Halliday', '口径': 'action_center' }, {})
    assert.equal(out.ok, false)
    assert.equal('需要先跑一份' in out, false, '正在跑不能说成没跑过')
    assert.equal(out['报告状态']['状态'], '运行中')
    assert.match(out['报告状态']['查询进度'], /daniel_insight_status/)
  } finally { restore() }
})

test('进度工具：运行中／完成／失败三档分明，失败不冒充成功', async () => {
  const STATUS = TOOL('daniel_insight_status')
  let restore = mock({ ok: true, exitCode: 0, data: { 任务编号: 't1', 状态: 'running', 进度: 40 }, error: null })
  try {
    const running = await STATUS.execute({ brand: 'Halliday', '口径': 'exposure_sov', taskId: 't1' }, {})
    assert.equal(running.ok, false, '运行中不算成功')
    assert.equal(running['阶段'], '运行中')
    assert.match(running['说明'], /还没到终态|过一会儿/)
  } finally { restore() }

  restore = mock({ ok: true, exitCode: 0, data: { 任务编号: 't1', 状态: 'completed', 结果: { weekOf: '2026-W41' } }, error: null })
  try {
    const done = await STATUS.execute({ brand: 'Halliday', '口径': 'seo_sov', taskId: 't1' }, {})
    assert.equal(done.ok, true)
    assert.equal(done['阶段'], '完成')
    assert.match(done['下一步'], /重跑取数工具/)
  } finally { restore() }

  restore = mock({ ok: true, exitCode: 0, data: { 任务编号: 't1', 状态: 'failed', 错误: 'WORKER_NOT_DEPLOYED' }, error: null })
  try {
    const failed = await STATUS.execute({ brand: 'Halliday', '口径': 'exposure_sov', taskId: 't1' }, {})
    assert.equal(failed.ok, false, '失败绝不许冒充成功')
    assert.equal(failed['阶段'], '失败')
    assert.match(failed['说明'], /没有产出/)
    assert.match(failed['下一步'], /重试|换时间窗/)
  } finally { restore() }
})

test('进度工具：缺口径零发包；缺 taskId 时不猜', async () => {
  const STATUS = TOOL('daniel_insight_status')
  const restore = mock({ ok: true, exitCode: 0, data: {}, error: null })
  try {
    CALLS = []
    const need = await STATUS.execute({ brand: 'Halliday' }, {})
    assert.ok(need['需要确认'])
    assert.equal(CALLS.length, 0)
    CALLS = []
    const noTask = await STATUS.execute({ brand: 'Halliday', '口径': 'exposure_sov' }, {})
    assert.equal(noTask.ok, false)
    assert.match(noTask['说明'], /taskId/)
    assert.equal(CALLS.length, 0)
  } finally { restore() }
})

test('确认后才触发：写链先 plan（零触发）→ 用户确认 → commit 才发 --confirm', async () => {
  const PLAN = TOOL('daniel_write_plan')
  const COMMIT = TOOL('daniel_write_commit')
  const restore = mock((argv) => (argv.includes('--confirm')
    ? { ok: true, exitCode: 0, data: { detail: { 任务编号: 't1' } }, error: null }
    : { ok: false, exitCode: 3, data: { plan: { 动作: '发起一次曝光采集' }, action: { 对象: 'Halliday/US' } }, error: null }))
  try {
    CALLS = []
    const argv = ['sov', 'run-exposure', '--brand', 'Halliday', '--country', 'US', '--days', '30']
    const planned = await PLAN.execute({ argv }, {})
    assert.equal(planned.ok, true, JSON.stringify(planned))
    assert.ok(planned.data.planId)
    assert.equal(CALLS.some((a) => a.includes('--confirm')), false, 'plan 阶段不许触发')
    assert.equal(CALLS.length, 1)

    const committed = await COMMIT.execute({ plan_id: planned.data.planId }, {})
    assert.equal(committed.ok, true, JSON.stringify(committed))
    const triggers = CALLS.filter((a) => a.includes('--confirm'))
    assert.equal(triggers.length, 1, '确认后只触发一次')
    assert.deepEqual(triggers[0], [...argv, '--confirm'])
  } finally { restore() }
})

test('跑完再取数：进度到「完成」后，同一口径取数成功', async () => {
  const STATUS = TOOL('daniel_insight_status')
  const restore = mock((argv) => {
    if (argv[1] === 'task-status') {
      return { ok: true, exitCode: 0, data: { 任务编号: 't1', 状态: 'completed', 结果: { weekOf: '2026-W41' } }, error: null }
    }
    return { ok: true, exitCode: 0, data: exposurePayload(), error: null }
  })
  try {
    const st = await STATUS.execute({ brand: 'Halliday', '口径': 'exposure_sov', taskId: 't1' }, {})
    assert.equal(st.ok, true)
    assert.equal(st['阶段'], '完成')

    const out = await CHART.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov', country: 'US' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.ok(out['图表'])
    assert.equal(out['图表'].unit, '%')
  } finally { restore() }
})

/* ── ⑤c SEO 热力图：取最新一周、出图、出明细、可分页、可导出 ───────────── */

test('SEO 未指定 week：先 seo-weeks、再按最新一周取 heatmap，返回采用周次与图表', async () => {
  const restore = mock((argv) => {
    if (argv[1] === 'seo-weeks') {
      // 故意给乱序：验证「取最新」不是靠数组第一项。
      return { ok: true, exitCode: 0, data: seoWeeksPayload(['2026-W40', '2026-W42', '2026-W41']), error: null }
    }
    return { ok: true, exitCode: 0, data: seoOneBrandPayload(), error: null }
  })
  try {
    CALLS = []
    const out = await CHART.execute({ brand: 'Halliday', kind: 'seo_sov', '口径': 'seo_sov', country: 'US' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(CALLS[0][0], 'sov')
    assert.equal(CALLS[0][1], 'seo-weeks', '未指定 week 时第一步必须是 seo-weeks')
    const heatCall = CALLS.find((a) => a[1] === 'seo-heatmap')
    assert.ok(heatCall, '拿到周列表后必须取 heatmap')
    const wi = heatCall.indexOf('--week')
    assert.ok(wi >= 0, 'heatmap 必须显式带最新一周的 --week')
    assert.equal(heatCall[wi + 1], '2026-W42')
    assert.equal(out['采用周次'], '2026-W42')
    assert.match(out['为什么用这一周'], /最新一周/)
    assert.match(out['为什么用这一周'], /seo-weeks/)
    assert.ok(out['图表'], '必须出图')
    assert.match(out['图表'].title, /排名/)
    assert.equal(out['数据条数'], 4)
    assert.equal(out['明细'].length, 4)
  } finally { restore() }
})

test('SEO 热力图为空：说「这一周没有排名数据」，不把锅推给系统能力', async () => {
  const restore = mock((argv) => {
    if (argv[1] === 'seo-weeks') return { ok: true, exitCode: 0, data: seoWeeksPayload(), error: null }
    return { ok: true, exitCode: 0, data: seoEmptyPayload(), error: null }
  })
  try {
    const out = await CHART.execute({ brand: 'Halliday', kind: 'seo_sov', '口径': 'seo_sov', country: 'US' }, {})
    const text = JSON.stringify(out)
    assert.match(out['说明'], /这一周没有排名数据/)
    assert.match(out['说明'], /40 个关键词都没命中/)
    assert.equal(/系统未返回|不提供|无法展示/.test(text), false, '空热力图不许写成系统能力问题')
    assert.ok(out['字段清单'] && out['字段清单'].length, '字段清单要保留')
    assert.ok(out['本口径缺失'].some((x) => x['项'] === '搜索量'), '搜索量要继续如实列缺失')
    assert.ok(out['本口径缺失'].some((x) => x['项'] === '情感'), '情感要继续如实列缺失')
    assert.equal(out['采用周次'], '2026-W42')
  } finally { restore() }
})

test('SEO 热力图有数据：图表标题含「排名」，明细行数 = 关键词数，空值排最后', async () => {
  const restore = mock((argv) => {
    if (argv[1] === 'seo-weeks') return { ok: true, exitCode: 0, data: seoWeeksPayload(), error: null }
    return { ok: true, exitCode: 0, data: seoOneBrandPayload(), error: null }
  })
  try {
    const out = await CHART.execute({ brand: 'Halliday', kind: 'seo_sov', '口径': 'seo_sov', country: 'US' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.match(out['图表'].title, /排名/)
    assert.equal(out['明细'].length, 4, '一行一个关键词')
    assert.equal(out['数据条数'], 4)
    assert.deepEqual(out['明细'].map((r) => r['最佳排名']), [1, 5, 8, undefined], '按排名升序，空值排最后')
    assert.equal(out['明细'][3]['关键词'], 'ai glasses price', '没排名的关键词也要保留在末尾')
  } finally { restore() }
})

test('daniel_run 的 sov seo-heatmap：自动取最新一周，明细分页不重不漏，可导出 CSV', async () => {
  const home = mkdtempSync(join(fileURLToPath(ROOT), '.tmp-seo-'))
  try {
    const RUN2 = toolsWith({ danielHome: home })
    const restore = mock((argv) => {
      if (argv[1] === 'seo-weeks') return { ok: true, exitCode: 0, data: seoWeeksPayload(), error: null }
      return { ok: true, exitCode: 0, data: seoBigPayload(), error: null }
    })
    try {
      CALLS = []
      const first = await RUN2('daniel_run').execute({
        argv: ['sov', 'seo-heatmap', '--brand', 'Halliday', '--country', 'US'],
        '口径': 'seo_sov',
      }, {})
      assert.equal(first.ok, true, JSON.stringify(first))
      assert.equal(CALLS[0][1], 'seo-weeks', '未指定 --week 时先读周列表')
      assert.equal(first['采用周次'], '2026-W42')
      assert.match(first['为什么用这一周'], /最新一周/)
      assert.equal(first['总行数'], 320, '40 关键词 × 8 品牌 = 320 行')
      assert.equal(first['数据条数'], 320)
      assert.equal(first['本页行数'], 50)
      assert.equal(first['还有更多'], true)
      assert.equal(first['下一页 offset'], 50)
      assert.equal(first['明细'].length, 50)
      assert.ok(first['图表'], '必须出图')
      assert.match(first['图表'].title, /排名/)
      assert.equal(/规模较大.*分批展开|建议继续按.*分批展开/.test(JSON.stringify(first)), false,
        '不许出现没有具体参数的空话收尾')
      assert.match(first['command'], /--week 2026-W42/)

      // 连续分页：每页 50，行数相加 = 320，且（关键词, 品牌）无重复、无遗漏。
      const seen = new Set()
      let offset = 0
      let sum = 0
      for (let page = 0; page < 20; page += 1) {
        const r = await RUN2('daniel_run').execute({
          argv: ['sov', 'seo-heatmap', '--brand', 'Halliday', '--week', '2026-W42', '--offset', String(offset), '--limit', '50'],
          '口径': 'seo_sov',
        }, {})
        assert.equal(r.ok, true, JSON.stringify(r))
        assert.equal(r['总行数'], 320)
        sum += r['明细'].length
        for (const row of r['明细']) seen.add(`${row['关键词']}|${row['品牌']}`)
        if (!r['还有更多']) break
        assert.equal(r['下一页 offset'], offset + r['明细'].length)
        offset = r['下一页 offset']
      }
      assert.equal(sum, 320, '分页行数相加必须等于总行数')
      assert.equal(seen.size, 320, '分页不许有重复或遗漏')

      // 导出：CSV 行数 = 总行数，文件必须落在数据落点内。
      const exp = await RUN2('daniel_run').execute({
        argv: ['sov', 'seo-heatmap', '--brand', 'Halliday', '--export'],
        '口径': 'seo_sov',
      }, {})
      assert.equal(exp.ok, true, JSON.stringify(exp))
      assert.ok(exp['导出路径'], '必须返回导出路径')
      assert.equal(exp['行数'], 320)
      assert.ok(exp['导出路径'].includes(join(home, 'exports')), '导出文件必须在 <数据落点>/exports/ 下')
      const lines = readFileSync(exp['导出路径'], 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)
      assert.equal(lines.length, 321, '表头 + 320 行数据')
      assert.match(lines[0], /关键词,品牌,最佳排名,视频标题,播放量,周次/)
    } finally { restore() }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('daniel_run 的 sov seo-heatmap 为空：文案是「这一周没有排名数据」', async () => {
  const restore = mock((argv) => {
    if (argv[1] === 'seo-weeks') return { ok: true, exitCode: 0, data: seoWeeksPayload(), error: null }
    return { ok: true, exitCode: 0, data: seoEmptyPayload(), error: null }
  })
  try {
    const out = await RUN.execute({
      argv: ['sov', 'seo-heatmap', '--brand', 'Halliday'],
      '口径': 'seo_sov',
    }, {})
    const text = JSON.stringify(out)
    assert.match(out['说明'], /这一周没有排名数据/)
    assert.match(out['说明'], /40 个关键词都没命中/)
    assert.equal(/系统未返回|不提供|无法展示/.test(text), false)
    assert.equal(out['总行数'], 0)
    assert.equal(out['还有更多'], false)
    assert.equal(out['采用周次'], '2026-W42')
  } finally { restore() }
})

/* ── ⑥ 提示词与 Codex 侧文字约束 ─────────────────────────────────────── */

test('提示词：先确认口径再取数、禁止默认曝光、数字带系统字段名', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.match(text, /洞察类先确认口径/, '提示词要写「先确认口径」')
  assert.match(text, /禁止默认按曝光口径答/, '提示词要明令禁止默认曝光')
  assert.match(text, /搜索排名口径.*播放口径.*行动中心/, '提示词要给出三个选项的问句')
  assert.match(text, /需要确认/, '提示词要说明工具会返回需要确认')
  assert.match(text, /系统字段/, '提示词要求数字带系统字段名')
  assert.match(text, /还没跑过/, '提示词要区分「还没跑过」与「没数据」')
  assert.match(text, /需要先跑一份/, '提示词要点名「需要先跑一份」')
  assert.match(text, /daniel_insight_status/, '提示词要点名进度工具')
})

test('工具描述：三处都写死「取数前先确认口径／缺口径时拒绝」', () => {
  for (const [name, tool] of [['daniel_insight_chart', CHART], ['daniel_action_center', ACTION], ['daniel_run', RUN]]) {
    const d = String(tool.description || '')
    assert.match(d, /口径/, `${name} 描述没写口径`)
    assert.match(d, /需要确认|确认后/, `${name} 描述没写「需要确认」兜底`)
  }
  assert.match(String(CHART.description), /一次请求都不发/)
  assert.match(String(ACTION.description), /一次请求都不发/)
})

const codexInstall = fileURLToPath(new URL('../../../插件包/daniel-codex-0.1.0/INSTALL.md', import.meta.url))
test('Codex 侧：INSTALL.md 有「取数前先确认模块口径」的硬约束', { skip: !existsSync(codexInstall) ? '本机没有 Codex 适配包（单包安装时跳过）' : false }, () => {
  const text = readFileSync(codexInstall, 'utf8')
  assert.match(text, /取数前先确认模块口径/, 'INSTALL.md 缺这条约束')
  assert.match(text, /未确认不得调用/, 'INSTALL.md 要写明「未确认不得调用」')
  assert.match(text, /SEO 声量份额/, 'INSTALL.md 要点名三个模块')
  assert.match(text, /曝光声量份额/)
  assert.match(text, /行动中心/)
  assert.match(text, /需要先跑一份/, 'INSTALL.md 要写清没跑过时返回什么')
  assert.match(text, /daniel_insight_status/, 'INSTALL.md 要点名进度工具')
})

test('口径词归一化：只认明确说法，认不出来不兜底成曝光', () => {
  assert.equal(normalizeCaliber('seo'), 'seo_sov')
  assert.equal(normalizeCaliber('曝光'), 'exposure_sov')
  assert.equal(normalizeCaliber('行动中心'), 'action_center')
  assert.equal(normalizeCaliber('随便看看'), null)
  assert.equal(normalizeCaliber(''), null)
})
