/**
 * 回归测试 · `daniel_insight_chart`（图表规格）
 *
 * 为什么单开一个文件：这个工具的价值**不在取数**（取数复用 `sov overview`／`mentions chart`
 * 两条既有只读链路），而在"接口数字 → 客户端 ChartBlock 规格"这一层。这一层最容易出的错
 * 是模型／中间层顺手加工：补零、估个数、把缺数据的品牌也塞进 series。所以断言只有一类：
 *   **图表里的每个数字，必须与接口返回逐项相等**。
 *
 * 测法：用 `__setRunnerForTests` 换掉 CLI 调用（不发子进程、不需要登录），
 * 返回体形状按两条命令的真实业务载荷造（字段名取自 CLI 的整形函数）。
 *
 * 跑法：node --test tests/insight-chart.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply, __setRunnerForTests, KOL_ROUTING_SECTION } from '../lib/index.js'
import { MENTIONS_SECTION_NAMES, SOV_SECTION_NAMES, NO_CONCLUSION_NUMBERS } from '../lib/insight-chart.js'

function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

const { ctx, got } = fakeCtx()
apply(ctx, { python: 'python3', timeoutMs: 5000, trace: 'off' })

const TOOL = got.find((t) => t.name === 'daniel_insight_chart')
assert.ok(TOOL, 'daniel_insight_chart 没注册上')
const PROPS = (TOOL.parameters && TOOL.parameters.properties) || {}

let CALLS = []
let RESPONSE = null
__setRunnerForTests((argv) => {
  CALLS.push(argv)
  return RESPONSE
})

/** 每个用例前清空调用记录／换一份假返回（用例之间不串数据）。 */
function mock (response) {
  CALLS = []
  RESPONSE = response
  return () => { CALLS = []; RESPONSE = null }
}

/** `sov overview` 的真实业务载荷形状：`{overview:{brands[],totalViews,…}, availableBrands[]}`。 */
function sovPayload () {
  return {
    overview: {
      totalViews: 1234567,
      totalVideos: 98,
      brands: [
        { name: 'RayNeo', share: 27.3, viewCount: 337000, videoCount: 30 },
        { name: 'Halliday', share: 2.7, viewCount: 33300, videoCount: 3 },
        { brand: 'Even Realities', share: '12.5', viewCount: 154000, videoCount: 12 },
        { name: 'XGIMI', share: null, viewCount: 0, videoCount: 0 },   // 接口有行、无份额
        { name: 'NoShareAtAll' },                                      // 接口连字段都没给
      ],
    },
    availableBrands: ['RayNeo', 'Halliday', 'Even Realities', 'XGIMI'],
  }
}

/** `mentions chart` 的真实业务载荷形状（CLI 已翻成业务字段）。 */
function mentionsPayload () {
  return {
    任务编号: 'job-9',
    月度趋势: [
      { 月份: '2026-01', 条数: 7, 平均播放: 12000, 平均综合分: 2.5 },
      { 月份: '2026-02', 条数: 12, 平均播放: 9000, 平均综合分: 2.1 },
      { 月份: '2026-03' },                       // 缺条数 → 不画、不补 0
    ],
    表现分布: [{ 表现档位: '平均', 条数: 19 }],
    视频类型分布: [
      { 视频类型: 'review', 条数: 5 },
      { 视频类型: 'unboxing', 条数: '3' },       // 字符串数字 → 只转数字，不改值
      { 视频类型: 'shorts' },                    // 缺条数 → 不画、不补 0
      { 条数: 2 },                               // 缺类型 → 不画
    ],
    真实性分布: [
      { 真实性档位: 'Excellent', 条数: 4 },
      { 真实性档位: null, 条数: 1 },              // 缺档位 → 不画
      { 真实性档位: 'Average', 条数: 0 },         // 0 是真实数据，照画（不补零 ≠ 丢真零）
    ],
    推广建议分布: [
      { 推广建议: 'likely_organic', 条数: 6 },
      { 推广建议: 'likely_promoted', 条数: 2 },
    ],
    分布块数: 5,
  }
}

test('sov：图表 series 每个数字与接口逐项相等，mine 标在本品牌，缺数据品牌不出现', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: sovPayload(), error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov', country: 'US' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.exitCode, 0)

    // ① 调的是既有只读链路，参数按入参搬（days 默认 90）
    // 先只读探「有没有跑过报告」（summary），再按同一窗口取数
    assert.deepEqual(CALLS, [
      ['sov', 'summary', '--brand', 'Halliday', '--days', '90', '--country', 'US'],
      ['sov', 'overview', '--brand', 'Halliday', '--days', '90', '--country', 'US'],
    ])

    // ② 图表规格：契约字段一个不多一个不少（ChartBlock 只认这套）
    const chart = out['图表']
    assert.equal(chart.type, 'bar')
    assert.equal(chart.title, '近 90 天播放份额（曝光口径）')
    assert.match(chart.sub, /^YouTube · US · \d{4}-\d{2}-\d{2}–\d{4}-\d{2}-\d{2}$/)
    assert.equal(chart.unit, '%')

    // ③ 数字逐项相等：27.3 / 2.7 / "12.5" → 12.5（只做字符串→数字，不四舍五入、不加工）
    assert.deepEqual(chart.series.map((s) => s.label), ['RayNeo', 'Halliday', 'Even Realities'])
    assert.deepEqual(chart.series.map((s) => s.value), [27.3, 2.7, 12.5])

    // ④ mine 只标本品牌（Halliday），别的品牌不许带
    assert.deepEqual(chart.series.filter((s) => s.mine).map((s) => s.label), ['Halliday'])

    // ⑤ 缺数据的品牌：不补零、不写 0、直接不进 series，并在说明里写家数
    const labels = chart.series.map((s) => s.label)
    assert.equal(labels.includes('XGIMI'), false, 'share=null 的品牌不许出现（更不许写 0）')
    assert.equal(labels.includes('NoShareAtAll'), false, '缺 share 字段的品牌不许出现')
    assert.equal(out['说明'].includes('数字来自 Daniel 接口'), true)
    assert.match(out['说明'], /2 家无数据未画/)

    // ⑥ 数据块是接口原样的业务字段（数字不许在这一层被改写）
    assert.equal(out['数据'].overview.totalViews, 1234567)
    assert.equal(out['数据'].overview.brands.length, 5)
  } finally {
    restore()
  }
})

test('sov：品牌编号入参也能标 mine（按接口里的编号比，不猜名字）', async () => {
  const payload = {
    overview: {
      brands: [
        { name: 'RayNeo', share: 27.3 },
        { name: 'Halliday', brandId: 3690002, share: 2.7 },
      ],
    },
  }
  const restore = mock({ ok: true, exitCode: 0, data: payload, error: null })
  try {
    const out = await TOOL.execute({ brand: '3690002', kind: 'exposure_sov', '口径': 'exposure_sov', days: 30 }, {})
    assert.equal(out.ok, true)
    assert.deepEqual(out['图表'].series.filter((s) => s.mine).map((s) => s.label), ['Halliday'])
    assert.equal(out['图表'].title, '近 30 天播放份额（曝光口径）')
    // 没给 country：副标题如实标「市场未指定」，不假装知道接口用的哪个市场
    assert.match(out['图表'].sub, /^YouTube · 市场未指定 · /)
    assert.deepEqual(CALLS, [
      ['sov', 'summary', '--brand', '3690002', '--days', '30'],
      ['sov', 'overview', '--brand', '3690002', '--days', '30'],
    ])
  } finally {
    restore()
  }
})

test('mentions：line 规格的 labels／points 与接口逐项相等；缺条数的月份不画', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: mentionsPayload(), error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions', jobId: 'job-9' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.deepEqual(CALLS, [['mentions', 'chart', '--brand', 'Halliday', '--job', 'job-9']])

    const chart = out['图表']
    assert.equal(chart.type, 'line')
    assert.equal(chart.title, '近 2 个月视频数')
    assert.equal(chart.sub, '单位 条')
    assert.deepEqual(chart.labels, ['2026-01', '2026-02'])
    assert.equal(chart.series.length, 1)
    assert.equal(chart.series[0].name, 'Halliday')
    assert.deepEqual(chart.series[0].points, [7, 12], '点数必须与接口「条数」逐项相等')
    assert.equal(out['说明'].includes('数字来自 Daniel 接口'), true)
    assert.match(out['说明'], /1 个月份无数据未画/)

    // 下一张图只给另外两张（不要一次全塞）
    assert.equal(out['可选的下一张图'].length, 2)
    assert.match(out['可选的下一张图'].join(' '), /mentions_mix/)
    assert.match(out['可选的下一张图'].join(' '), /mentions_authenticity/)
    assert.doesNotMatch(out['可选的下一张图'].join(' '), /mentions_trend/)
  } finally {
    restore()
  }
})

test('mentions_trend：与 mentions 同一条取数链路、同样的 line 规格，名字叫 trend 也行', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: mentionsPayload(), error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions_trend', jobId: 'job-9' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.deepEqual(CALLS, [['mentions', 'chart', '--brand', 'Halliday', '--job', 'job-9']])
    const chart = out['图表']
    assert.equal(chart.type, 'line')
    assert.deepEqual(chart.labels, ['2026-01', '2026-02'])
    assert.deepEqual(chart.series[0].points, [7, 12])
  } finally {
    restore()
  }
})

test('mentions_mix：bar 规格，类型与条数逐项相等；缺类型/缺条数不画、不补 0', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: mentionsPayload(), error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions_mix', jobId: 'job-9' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    // 与另外三张提及图共用同一条取数命令
    assert.deepEqual(CALLS, [['mentions', 'chart', '--brand', 'Halliday', '--job', 'job-9']])

    const chart = out['图表']
    assert.equal(chart.type, 'bar')
    assert.equal(chart.title, '视频类型分布')
    assert.equal(chart.unit, '条')
    assert.equal(chart.sub, '单位 条')
    // 数字与 mock 逐项相等：5 / "3"→3；缺条数与缺类型的两行都不出现
    assert.deepEqual(chart.series, [
      { label: 'review', value: 5 },
      { label: 'unboxing', value: 3 },
    ])
    // 缺数据不补零：被跳过的 2 项写进说明，而不是画成 0
    assert.deepEqual(chart.series.map((s) => s.value), [5, 3])
    assert.match(out['说明'], /2 项无数据未画/)
    assert.equal(out['可选的下一张图'].length, 2)
    const next = out['可选的下一张图'].join(' ')
    assert.match(next, /mentions_trend/)
    assert.match(next, /mentions_authenticity/)
    assert.doesNotMatch(next, /mentions_mix/)
  } finally {
    restore()
  }
})

test('mentions_authenticity：bar 规格，真实性档位与条数逐项相等；真 0 照画、缺档位不补', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: mentionsPayload(), error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions_authenticity', jobId: 'job-9' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    const chart = out['图表']
    assert.equal(chart.type, 'bar')
    assert.equal(chart.title, '真实性分布')
    assert.equal(chart.unit, '条')
    assert.deepEqual(chart.series, [
      { label: 'Excellent', value: 4 },
      { label: 'Average', value: 0 },
    ])
    // 缺档位那行不画（不补）、真 0 照画（不丢）
    assert.equal(chart.series.length, 2)
    assert.match(out['说明'], /1 项无数据未画/)
    assert.match(out['说明'], /数字来自 Daniel 接口/)
  } finally {
    restore()
  }
})

test('提及分布图接口正常但没数据：ok=false，不返回空图表，也不补零凑一张图', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { 视频类型分布: [{ 视频类型: 'review' }] }, error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions_mix', jobId: 'job-9' }, {})
    assert.equal(out.ok, false)
    assert.equal('图表' in out, false)
    assert.match(out['说明'], /1 项缺数据/)
    assert.match(out['说明'], /这次没有生成图表/)
  } finally {
    restore()
  }
})

test('坏数据（接口报错）：ok=false、给业务语言、不返回空图表', async () => {
  const restore = mock({
    ok: false,
    exitCode: 1,
    data: null,
    error: { kind: 'upstream', message: 'HTTP 500：服务端错误 Internal Server Error' },
  })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov', country: 'US' }, {})
    assert.equal(out.ok, false)
    assert.equal('图表' in out, false, '接口报错时不许返回空图表')
    assert.match(out['说明'], /这次没有生成图表/)
    assert.equal(/HTTP 500|Internal Server Error/.test(out['说明']), false, '说明里不许出现技术报错')
    assert.equal(out['错误'].kind, 'upstream')
  } finally {
    restore()
  }
})

test('接口正常但还没跑过报告：返回「需要先跑一份」，不返回空图表、也不补零', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { overview: { brands: [] } }, error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov' }, {})
    assert.equal(out.ok, false)
    assert.equal('图表' in out, false)
    assert.ok(out['需要先跑一份'], '没跑过报告要返回「需要先跑一份」，不是「没有数据」')
    assert.match(out['需要先跑一份']['说明'], /还没有.*报告|没有.*报告/)
    assert.equal(out['需要先跑一份']['这是写操作'], true)
  } finally {
    restore()
  }
})

test('结构：段名与顺序逐字来自系统字段（mod_mentions._CHART_BLOCKS），不是自造框架', async () => {
  const py = readFileSync(
    fileURLToPath(new URL('../vendor/data/daniel-cli/daniel_cli/commands/mod_mentions.py', import.meta.url)),
    'utf8',
  )
  const start = py.indexOf('_CHART_BLOCKS = (')
  const end = py.indexOf('\n)\n', start)
  assert.ok(start >= 0 && end > start, 'mod_mentions.py 里找不到 _CHART_BLOCKS')
  const names = [...py.slice(start, end).matchAll(/\("[A-Za-z]+", "([^"]+)"/g)].map((m) => m[1])
  assert.equal(names.length, 5)
  assert.deepEqual(names, [...MENTIONS_SECTION_NAMES], 'JS 段名必须与系统字段逐字一致、顺序一致')

  const schema = readFileSync(
    fileURLToPath(new URL('../vendor/data/daniel-cli/daniel_cli/schema.py', import.meta.url)),
    'utf8',
  )
  assert.equal(schema.includes('声量份额总览'), true, 'SOV 段名必须能在系统 schema 里找到原文')
  assert.deepEqual([...SOV_SECTION_NAMES], ['声量份额总览'])

  const restore = mock({ ok: true, exitCode: 0, data: mentionsPayload(), error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions', jobId: 'job-9' }, {})
    assert.deepEqual(out['结构'].map((s) => s.段名), [...MENTIONS_SECTION_NAMES])
    const allowed = new Set([...MENTIONS_SECTION_NAMES, ...SOV_SECTION_NAMES])
    for (const seg of out['结构']) {
      assert.ok(allowed.has(seg.段名), `出现自造段名：${seg.段名}`)
    }
  } finally {
    restore()
  }
})

test('提及结构：五段齐全；系统结论原文与接口字段逐字一致，数字与接口逐项相等', async () => {
  const payload = mentionsPayload()
  const restore = mock({ ok: true, exitCode: 0, data: payload, error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions', jobId: 'job-9' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))

    const byName = Object.fromEntries(out['结构'].map((s) => [s.段名, s]))
    assert.deepEqual(Object.keys(byName), [...MENTIONS_SECTION_NAMES])

    // ① 表现分布：系统结论就是接口里的 performance／表现档位，逐字搬
    assert.deepEqual(byName['表现分布']['系统结论原文'], ['平均'])
    assert.equal(byName['表现分布']['系统结论'], '平均')
    assert.deepEqual(byName['表现分布']['图表'].series, [{ label: '平均', value: 19 }])

    // ② 真实性分布：null 档位不算系统结论；真 0 照画
    assert.deepEqual(byName['真实性分布']['系统结论原文'], ['Excellent', 'Average'])
    assert.equal(byName['真实性分布']['系统结论'], 'Excellent、Average')
    assert.deepEqual(byName['真实性分布']['图表'].series, [
      { label: 'Excellent', value: 4 },
      { label: 'Average', value: 0 },
    ])

    // ③ 视频类型分布：系统给的类型原文（含缺条数的 shorts，结论照搬、图不补 0）
    assert.deepEqual(byName['视频类型分布']['系统结论原文'], ['review', 'unboxing', 'shorts'])
    assert.equal(byName['视频类型分布']['系统结论'], 'review、unboxing、shorts')
    assert.deepEqual(byName['视频类型分布']['图表'].series, [
      { label: 'review', value: 5 },
      { label: 'unboxing', value: 3 },
    ])

    // ④ 推广建议分布：系统给的 recommendation 原文，不是我们改写的「建议投放」
    assert.deepEqual(byName['推广建议分布']['系统结论原文'], ['likely_organic', 'likely_promoted'])
    assert.equal(byName['推广建议分布']['系统结论'], 'likely_organic、likely_promoted')
    assert.deepEqual(byName['推广建议分布']['图表'].series, [
      { label: 'likely_organic', value: 6 },
      { label: 'likely_promoted', value: 2 },
    ])

    // ⑤ 月度趋势：系统只出数字 → 逐字标「没有结论」，不附任何系统结论原文
    assert.equal(byName['月度趋势']['系统结论'], NO_CONCLUSION_NUMBERS)
    assert.equal('系统结论原文' in byName['月度趋势'], false)
    assert.deepEqual(byName['月度趋势']['图表'].labels, ['2026-01', '2026-02'])
    assert.deepEqual(byName['月度趋势']['图表'].series[0].points, [7, 12])

    // ⑥ 每条系统结论原文都与 mock 的接口字段逐项相等（证明是搬不是编）
    const expected = {
      表现分布: payload['表现分布'].map((r) => r['表现档位']).filter(Boolean),
      真实性分布: payload['真实性分布'].map((r) => r['真实性档位']).filter(Boolean),
      视频类型分布: payload['视频类型分布'].map((r) => r['视频类型']).filter(Boolean),
      推广建议分布: payload['推广建议分布'].map((r) => r['推广建议']).filter(Boolean),
    }
    for (const [name, values] of Object.entries(expected)) {
      assert.deepEqual(byName[name]['系统结论原文'], values, `${name} 的系统结论原文必须与接口逐字一致`)
      assert.equal(byName[name]['系统结论'], values.join('、'), `${name} 的系统结论只能是原文拼接`)
    }

    // ⑦ 只有月度趋势被标成「系统只出数字」；其余四段都有系统档位
    const numericOnly = out['结构']
      .filter((s) => s['系统结论'] === NO_CONCLUSION_NUMBERS)
      .map((s) => s.段名)
    assert.deepEqual(numericOnly, ['月度趋势'])
  } finally {
    restore()
  }
})

test('系统结论是逐字搬运：只有一个档位时等于接口原值，不附加任何自造判断词', async () => {
  const payload = {
    推广建议分布: [{ 推广建议: 'highly_recommended', 条数: 4 }],
  }
  const restore = mock({ ok: true, exitCode: 0, data: payload, error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'mentions', jobId: 'job-9' }, {})
    const seg = out['结构'].find((s) => s.段名 === '推广建议分布')
    assert.equal(seg['系统结论'], 'highly_recommended', '系统结论必须与接口值逐字相等')
    assert.deepEqual(seg['系统结论原文'], ['highly_recommended'])
    // 不许出现「建议投放」「推荐合作」这类我们自己加的判断词
    for (const banned of ['建议投放', '推荐合作', '值得投', '三条结论']) {
      assert.equal(seg['系统结论'].includes(banned), false)
    }
  } finally {
    restore()
  }
})

test('SOV 结构：只一段「声量份额总览」，系统只出数字；没取的品类档案／视频明细写进缺什么', async () => {
  const payload = sovPayload()
  const restore = mock({ ok: true, exitCode: 0, data: payload, error: null })
  try {
    const out = await TOOL.execute({ brand: 'Halliday', kind: 'exposure_sov', '口径': 'exposure_sov', country: 'US' }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.deepEqual(out['结构'].map((s) => s.段名), ['声量份额总览'])

    const seg = out['结构'][0]
    assert.equal(seg['系统结论'], NO_CONCLUSION_NUMBERS, 'SOV 份额是数字，系统没给判断')
    assert.equal('系统结论原文' in seg, false)
    assert.deepEqual(seg['图表'].series.map((s) => s.value), [27.3, 2.7, 12.5])
    // 顶层「图表」与结构里那一段必须是同一张图（同一个接口数字）
    assert.deepEqual(out['图表'], seg['图表'])

    const gaps = out['缺什么'].join('；')
    assert.match(gaps, /2 家品牌没有份额数字/)
    assert.match(gaps, /品类档案/)
    assert.match(gaps, /视频明细/)
    assert.match(gaps, /情感/, 'SOV 口径要求与情感同读；这条读链没有情感字段，必须写进缺什么')
  } finally {
    restore()
  }
})

test('提示词：做声量／提及洞察时按结构逐段讲，系统结论照搬、不许另起框架', () => {
  const text = KOL_ROUTING_SECTION.text
  assert.ok(text.includes('按 daniel_insight_chart 返回的 `结构` 逐段讲'), '提示词要点名按结构逐段讲')
  assert.ok(text.includes('系统结论'), '提示词要点名系统结论')
  assert.ok(text.includes('不要另起分析框架'), '提示词要禁止另起分析框架')
  assert.ok(text.includes('只讲数字，不许替系统下判断'), '提示词要写明只出数字的段落怎么讲')
})

test('入参校验：kind 非法／mention 缺 jobId 都在本地拦住，不发 CLI', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: sovPayload(), error: null })
  try {
    // kind 的取值域由工具 schema 直接拒（枚举校验在 execute 之前）
    await assert.rejects(
      TOOL.execute({ brand: 'Halliday', kind: 'pie' }, {}),
      /kind.*sov.*mentions/,
    )

    const noJob = await TOOL.execute({ brand: 'Halliday', kind: 'mentions' }, {})
    assert.equal(noJob.ok, false)
    assert.match(noJob['说明'], /jobId/)
    assert.equal(CALLS.length, 0, '参数不合法时一次 CLI 都不该调')
  } finally {
    restore()
  }
})

test('工具描述写死：模型只把「图表」原样放进 chart 代码块，不许改数字／造规格', () => {
  const text = String(TOOL.description || '')
  assert.match(text, /chart 代码块/)
  assert.match(text, /不许改数字/)
  assert.match(text, /不许自己造规格/)
  assert.match(text, /数字全部来自 Daniel 接口/)
  // 结构：按系统段名／顺序，系统结论照搬，不许自造框架
  assert.match(text, /`结构`/)
  assert.match(text, /`系统结论`/)
  assert.match(text, /不许另起「三条结论」/)
  assert.match(text, /这项系统只出数字，没有结论/)
  // 参数契约
  assert.deepEqual(Object.keys(PROPS).sort(), ['brand', 'country', 'days', 'jobId', 'kind', 'week', '口径'])
  assert.deepEqual(PROPS.kind.enum, ['exposure_sov', 'seo_sov', 'action_center', 'sov', 'mentions', 'mentions_trend', 'mentions_mix', 'mentions_authenticity'])
  assert.deepEqual(PROPS['口径'].enum, ['seo_sov', 'exposure_sov', 'action_center'])
  assert.equal((TOOL.parameters.required || []).sort().join(','), 'brand,kind')
  // 描述里要说清「还能出哪两张，别一次全塞」
  assert.match(text, /可选的下一张图/)
  assert.match(text, /不要一次全塞/)
})
