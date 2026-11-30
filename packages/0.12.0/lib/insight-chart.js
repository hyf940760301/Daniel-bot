/**
 * 图表规格（ChartBlock 契约）· **纯逻辑**（无 I/O、无网络、无子进程，单测直接引用）。
 *
 * 为什么单独一个模块：客户端已有 `ChartBlock`，它只认一种规格（`type`／`title`／`sub`／
 * `unit`／`series`／`labels`）。插件这边要做的事只有一件——把 Daniel 接口返回的**业务数字**
 * 原样塞进这个规格，不做任何再加工；把"怎么拼"收在一处，模型就不会各写一套。
 *
 * 两条硬纪律（由工具层 `daniel_insight_chart` 的说明字段兜底）：
 *   ① 数字只能来自接口返回：这里**不补零、不估算、不四舍五入以外的加工**；
 *   ② 缺数据的品牌／月份**直接不放进 series**，由调用方把"X 家无数据未画"写进说明。
 *
 * 报告结构（0.12.0）**照搬 Daniel 自带解读**，不自造分析框架：
 *   · `结构` 的段名与顺序取自系统字段（`mod_mentions._CHART_BLOCKS`／`sov overview`）；
 *   · `系统结论` 只放系统原文／档位词，系统只给数字的段落逐字标 `NO_CONCLUSION_NUMBERS`；
 *   · 系统没给的（品类档案、视频明细、Top 频道、Rated Score、证据）写进 `缺什么`，不补写。
 */

import { missingOf } from './glossary.js'
import { seoRowsOf, seoHeatmapIsEmpty, seoEmptyText } from './seo-sov.js'

/**
 * 支持的图表类型（口径分开列，避免「sov」一个词同时指两件事）：
 *   · exposure_sov＝曝光声量份额柱状图（份额 %，取 `sov overview`）；
 *   · seo_sov     ＝SEO 关键词排名柱状图（排名 名，取 `sov seo-heatmap`）；
 *   · action_center＝行动中心待办按类型计数柱状图（条，取 `intel actions`）；
 *   · sov         ＝旧调用方的写法，**口径不明**：必须由工具层用 `口径` 参数确认后才落地；
 *   · mentions／mentions_trend＝月度视频数折线图；
 *   · mentions_mix＝视频类型分布柱状图；
 *   · mentions_authenticity＝真实性分布柱状图。
 * 后四个都从同一条 `mentions chart` 取数（不新增取数口径）。
 */
export const CHART_KINDS = Object.freeze([
  'exposure_sov', 'seo_sov', 'action_center', 'sov',
  'mentions', 'mentions_trend', 'mentions_mix', 'mentions_authenticity',
])

/** 走 `mentions chart` 的 kind（四个提及类；sov 家族走各自的口径取数）。 */
export const MENTIONS_KINDS = Object.freeze(['mentions', 'mentions_trend', 'mentions_mix', 'mentions_authenticity'])

/**
 * 系统只出数字、没有结论的段落，`系统结论` **逐字**写这一句。
 * 这不是模型写的判断，也不许模型换成自己的话（见 `daniel_insight_chart` 的说明与提示词）。
 */
export const NO_CONCLUSION_NUMBERS = '这项系统只出数字，没有结论'


/**
 * 提及五块分布里的**判断词**：段名逐字取自 CLI 的系统字段
 * `vendor/data/daniel-cli/daniel_cli/commands/mod_mentions.py::_CHART_BLOCKS`，
 * 顺序也照系统（表现 → 真实性 → 视频类型 → 推广建议 → 月度趋势）。
 *
 * `labelKey` 是 CLI 已翻好的业务字段名（`表现档位` 等），`altLabelKey` 是服务端原始
 * 字段名（`performance` 等）；两者都认，是因为夹具／旧数据可能还没走整形层。
 */
const MENTIONS_DIST_SECTIONS = Object.freeze([
  { name: '表现分布', key: '表现分布', altKey: 'performanceDist', labelKey: '表现档位', altLabelKey: 'performance', kind: 'mentions_performance' },
  { name: '真实性分布', key: '真实性分布', altKey: 'authDist', labelKey: '真实性档位', altLabelKey: 'label', kind: 'mentions_authenticity' },
  { name: '视频类型分布', key: '视频类型分布', altKey: 'videoTypeDist', labelKey: '视频类型', altLabelKey: 'videoType', kind: 'mentions_mix' },
  { name: '推广建议分布', key: '推广建议分布', altKey: 'promotionDist', labelKey: '推广建议', altLabelKey: 'recommendation', kind: 'mentions_promotion' },
])

/** 提及报告段名（系统顺序；单测直接拿它与 Python 的系统字段逐字比对）。 */
export const MENTIONS_SECTION_NAMES = Object.freeze([
  ...MENTIONS_DIST_SECTIONS.map((s) => s.name),
  '月度趋势',
])

/**
 * SOV 报告段名：逐字取自 CLI schema 对 `sov overview` 的描述「声量份额总览」。
 * SOV 的另两块（品类档案／视频明细）是独立视图，本图表工具不取，写进 `缺什么`。
 */
export const SOV_SECTION_NAMES = Object.freeze(['声量份额总览'])

/** SEO 口径的段名（系统视图是「关键词热力图／关键词明细」，本图表只取排名）。 */
export const SEO_SECTION_NAMES = Object.freeze(['SEO 关键词排名'])

/** 行动中心的段名（系统视图是 Action Center 的待办列表）。 */
export const ACTION_SECTION_NAMES = Object.freeze(['行动中心待办'])

/** 提及图的三张图（kind → 标题／形态），用于 `可选的下一张图`。 */
const MENTIONS_KIND_META = Object.freeze({
  mentions_trend: { title: '月度视频数', chart: '折线图' },
  mentions_mix: { title: '视频类型分布', chart: '柱状图' },
  mentions_authenticity: { title: '真实性分布', chart: '柱状图' },
})

/**
 * 「还能出哪两张图」：只列**另外两张**（不要一次全塞）。
 * @param {string} kind 当前 kind（mentions 视作 mentions_trend）
 * @returns {string[]}
 */
export function nextMentionsCharts (kind) {
  const self = String(kind) === 'mentions' ? 'mentions_trend' : String(kind)
  return Object.entries(MENTIONS_KIND_META)
    .filter(([k]) => k !== self)
    .map(([k, m]) => `${k}（${m.title}，${m.chart}；同样用 jobId）`)
}

/** 纯数字才收（布尔、空串、NaN、Infinity 都不算数）。 */
function numOf (v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null
  if (typeof v === 'string' && v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 非空字符串（数字也允许，用于"品牌编号"这类值）。 */
function strOf (v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return ''
  return String(v).trim()
}

function pad2 (n) {
  return String(n).padStart(2, '0')
}

/** 本地日期 → YYYY-MM-DD（按本机时区；只用于副标题的窗口，不参与任何业务判定）。 */
function dateOf (d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/**
 * 统计窗口：近 N 天 → { start, end }（含今天，起止都给日期）。
 * 日期来自**调用参数**（days）而不是接口：接口没返回窗口字段时，这是唯一诚实的画法。
 */
export function windowOf (days, now = new Date()) {
  const n = Math.max(1, Math.floor(Number(days) || 0))
  const end = new Date(now.getTime())
  const start = new Date(now.getTime())
  start.setDate(start.getDate() - n)
  return { start: dateOf(start), end: dateOf(end) }
}

/** 品牌行里的名字：服务端可能给 `name`，也可能给 `brand`。 */
function labelOf (row) {
  return strOf(row && (row.name ?? row.brand ?? row.brandName))
}

/** 目标品牌识别：给名字按名字比、给编号按编号比；认不出来**不猜**（不带 mine 标记）。 */
function isMine (row, ref, mineName, label) {
  const names = [label, strOf(row && row.name), strOf(row && row.brand), strOf(row && row.brandName)]
    .filter(Boolean)
    .map((s) => s.toLowerCase())
  if (mineName && names.includes(mineName.toLowerCase())) return true
  if (!ref) return false
  if (/^\d+$/.test(ref)) {
    const ids = [row && row.brandId, row && row.brand_id, row && row.id]
      .map((x) => strOf(x))
      .filter(Boolean)
    return ids.includes(ref)
  }
  return names.includes(ref.toLowerCase())
}

/**
 * 声量份额 → bar 规格。
 *
 * @param {object} payload `sov overview` 的业务载荷（`{ overview: { brands:[…], totalViews, … }, availableBrands }`）
 * @param {{brand?:string, country?:string, days?:number, now?:Date}} [opts]
 * @returns {{chart: object|null, series: Array, missing: number, brandCount: number, countryText: string, days: number}}
 */
export function buildSovChart (payload, { brand, country, days = 90, now = new Date() } = {}) {
  const root = payload && typeof payload === 'object' ? payload : {}
  const overview = root.overview && typeof root.overview === 'object' ? root.overview : root
  const rows = Array.isArray(overview.brands) ? overview.brands : []
  const ref = strOf(brand)
  const mineName = strOf(overview.brandName) || strOf(overview.brand)
  const series = []
  let missing = 0

  for (const row of rows) {
    const label = labelOf(row)
    const share = numOf(row && row.share)
    if (!label || share === null) {
      missing += 1          // 缺数据：不补零、不写 0，连点都不放
      continue
    }
    const item = { label, value: share }
    if (isMine(row, ref, mineName, label)) item.mine = true
    series.push(item)
  }

  const n = Math.max(1, Math.floor(Number(days) || 90))
  const countryText = (strOf(country) || strOf(overview.country) || '市场未指定').toUpperCase()
  const win = windowOf(n, now)
  const chart = series.length
    ? {
        type: 'bar',
        title: `近 ${n} 天播放份额（曝光口径）`,
        sub: `YouTube · ${countryText} · ${win.start}–${win.end}`,
        unit: '%',
        series,
      }
    : null

  return { chart, series, missing, brandCount: rows.length, countryText, days: n }
}

/**
 * 提及月度趋势 → line 规格。
 *
 * @param {object} payload `mentions chart` 的业务载荷（已翻成业务语言：`月度趋势:[{月份,条数,…}]`）
 * @param {{brand?:string}} [opts]
 * @returns {{chart: object|null, months: number, skipped: number}}
 */
export function buildMentionsChart (payload, { brand } = {}) {
  const d = payload && typeof payload === 'object' ? payload : {}
  const trend = Array.isArray(d['月度趋势'])
    ? d['月度趋势']
    : (Array.isArray(d.monthlyTrend) ? d.monthlyTrend : [])
  const labels = []
  const points = []
  let skipped = 0

  for (const row of trend) {
    const month = strOf(row && (row['月份'] ?? row.month))
    const count = numOf(row && (row['条数'] ?? row.count))
    if (!month || count === null) {
      skipped += 1          // 缺月份或缺口径数：这一格不画，也不补 0
      continue
    }
    labels.push(month)
    points.push(count)
  }

  const name = strOf(brand) || strOf(d['品牌']) || '本品牌'
  const chart = points.length
    ? {
        type: 'line',
        title: `近 ${points.length} 个月视频数`,
        sub: '单位 条',
        labels,
        series: [{ name, points }],
      }
    : null

  return { chart, months: points.length, skipped }
}

/**
 * 分布图配置：kind → 载荷键／行标签键／标题（业务语言）。
 *
 * `mentions_performance`／`mentions_promotion` 只供 `结构` 内部使用，**不扩工具入参**：
 * 工具仍只暴露四个 mentions kind，避免改参数契约（golden 只允许追加字段）。
 */
const DIST_CONF = Object.freeze({
  mentions_performance: { key: '表现分布', altKey: 'performanceDist', labelKey: '表现档位', altLabelKey: 'performance', title: '表现分布' },
  mentions_authenticity: { key: '真实性分布', altKey: 'authDist', labelKey: '真实性档位', altLabelKey: 'label', title: '真实性分布' },
  mentions_mix: { key: '视频类型分布', altKey: 'videoTypeDist', labelKey: '视频类型', altLabelKey: 'videoType', title: '视频类型分布' },
  mentions_promotion: { key: '推广建议分布', altKey: 'promotionDist', labelKey: '推广建议', altLabelKey: 'recommendation', title: '推广建议分布' },
})

/**
 * 提及的**分布块**（视频类型／真实性）→ bar 规格。
 *
 * 口径与月度趋势一致：缺标签或缺口径数的行**不画、不补 0**，只把跳过项数报给调用方。
 *
 * @param {object} payload `mentions chart` 的业务载荷
 * @param {{kind:'mentions_mix'|'mentions_authenticity'}} opts
 * @returns {{chart: object|null, rows: number, skipped: number, title: string}}
 */
export function buildMentionsDistChart (payload, { kind } = {}) {
  const conf = DIST_CONF[String(kind)]
  if (!conf) return { chart: null, rows: 0, skipped: 0, title: '' }

  const d = payload && typeof payload === 'object' ? payload : {}
  const list = Array.isArray(d[conf.key])
    ? d[conf.key]
    : (Array.isArray(d[conf.altKey]) ? d[conf.altKey] : [])
  const series = []
  let skipped = 0

  for (const row of list) {
    const label = strOf(row && (row[conf.labelKey] ?? row[conf.altLabelKey]))
    const count = numOf(row && (row['条数'] ?? row.count))
    if (!label || count === null) {
      skipped += 1          // 缺标签或缺条数：这一项不进图，也不补 0
      continue
    }
    series.push({ label, value: count })
  }

  const chart = series.length
    ? {
        type: 'bar',
        title: conf.title,
        sub: '单位 条',
        unit: '条',
        series,
      }
    : null

  return { chart, rows: series.length, skipped, title: conf.title }
}

/** 取一块分布的原始行（业务字段名优先，服务端原名兜底）；两块都没有 → 空数组。 */
function rowsOfBlock (d, key, altKey) {
  if (Array.isArray(d[key])) return d[key]
  if (Array.isArray(d[altKey])) return d[altKey]
  return []
}

/**
 * 一块分布里系统给出的**档位／类型／建议原文**（去重、保序、跳过 null）。
 *
 * 只搬运标签，不判定、不排序、不翻译：所以 `系统结论原文` 能与接口字段逐字比对。
 */
function labelValuesOf (rows, labelKey, altLabelKey) {
  const out = []
  const seen = new Set()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const raw = row[labelKey] ?? row[altLabelKey]
    if (raw === null || raw === undefined) continue
    const text = strOf(raw)
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(raw)
  }
  return out
}

/**
 * 提及报告 → 按 Daniel 自带结构排的 `结构`。
 *
 * 五段顺序照系统 `_CHART_BLOCKS`：表现 → 真实性 → 视频类型 → 推广建议 → 月度趋势。
 * 每段的 `系统结论` 只放系统自己给的档位／类型／建议原文；月度趋势系统只给数字，
 * 就逐字写 `NO_CONCLUSION_NUMBERS`。**不替系统编结论、不加「三条洞察」这类框架**。
 *
 * @param {object} payload `mentions chart` 的业务载荷（CLI 已整形）
 * @param {{brand?:string}} [opts]
 * @returns {{结构:Array, 缺什么:string[], charts:object}}
 */
export function buildMentionsStructure (payload, { brand } = {}) {
  const d = payload && typeof payload === 'object' ? payload : {}
  const 结构 = []
  const 缺什么 = []
  const charts = {}

  for (const sec of MENTIONS_DIST_SECTIONS) {
    const rows = rowsOfBlock(d, sec.key, sec.altKey)
    const labels = labelValuesOf(rows, sec.labelKey, sec.altLabelKey)
    const built = buildMentionsDistChart(d, { kind: sec.kind })
    charts[sec.kind] = built

    const item = { 段名: sec.name }
    if (labels.length) {
      item.系统结论 = labels.map((v) => String(v)).join('、')
      item.系统结论原文 = labels
    } else {
      // 这一块有返回、但没有任何系统档位：如实说「这次没给」，不拿数字冒充结论。
      item.系统结论 = '这项系统这次没有给结论（这一块没有返回档位）'
    }
    if (built.chart) item.图表 = built.chart
    结构.push(item)

    if (!rows.length) 缺什么.push(`${sec.name}：接口这次没有返回`)
    else if (built.skipped > 0) 缺什么.push(`${sec.name}：${built.skipped} 项缺数据未画`)
  }

  const trendBuilt = buildMentionsChart(d, { brand })
  charts.mentions_trend = trendBuilt
  const trendRows = rowsOfBlock(d, '月度趋势', 'monthlyTrend')
  const trendItem = { 段名: '月度趋势', 系统结论: NO_CONCLUSION_NUMBERS }
  if (trendBuilt.chart) trendItem.图表 = trendBuilt.chart
  结构.push(trendItem)
  if (!trendRows.length) 缺什么.push('月度趋势：接口这次没有返回')
  else if (trendBuilt.skipped > 0) 缺什么.push(`月度趋势：${trendBuilt.skipped} 个月份缺数据未画`)

  // 系统还有三块独立视图，本图表工具不取数 —— 如实写进「缺什么」，不假装已覆盖。
  缺什么.push('Top 频道：本次没取（要看频道层数据，用 daniel mentions top-channels）')
  缺什么.push('视频级结果与 Rated Score：本次没取（要看每条视频的评分与评级，用 daniel mentions results）')
  缺什么.push('视频证据：本次没取（要看证据链与分批进度，用 daniel mentions evidence）')

  return { 结构, 缺什么, charts }
}

/**
 * SOV → 按 Daniel 的 `sov overview` 视图组织的一段结构。
 *
 * 份额、播放量、视频数都是数字：系统在这一视图里**没有给判断**，所以逐字标
 * `NO_CONCLUSION_NUMBERS`。品类档案／视频明细是另两条系统视图，本工具不取，写进 `缺什么`。
 *
 * @param {object} payload `sov overview` 的业务载荷
 * @param {{brand?:string, country?:string, days?:number, now?:Date}} [opts]
 */
export function buildSovStructure (payload, opts = {}) {
  const built = buildSovChart(payload, opts)
  const 缺什么 = []
  if (built.missing > 0) 缺什么.push(`${built.missing} 家品牌没有份额数字（未画）`)
  缺什么.push('品类档案：本次没取（这条命令只取声量份额总览；要看登记竞对与品类词，用 daniel sov categories）')
  缺什么.push('视频明细：本次没取（要看品牌被收录的视频，用 daniel sov brand-videos）')
  // 系统没返回什么：逐项来自词表里核对过的接口字段，不在本文件另写一份判据。
  for (const g of missingOf('exposure_sov')) 缺什么.push(`${g.项}：${g.说明}`)

  const section = { 段名: SOV_SECTION_NAMES[0], 口径: 'exposure_sov', 系统结论: NO_CONCLUSION_NUMBERS }
  if (built.chart) section.图表 = built.chart
  return { ...built, 结构: [section], 缺什么 }
}

/**
 * SEO 声量份额（关键词排名口径）→ bar 规格。
 *
 * 口径与曝光**刻意不同**：SEO 画的是「关键词 → 本品牌最佳排名」，单位是「名」
 * （越小越靠前）；曝光画的是「品牌 → 播放份额」，单位是「%」。两张图不共用 title／unit。
 *
 * @param {object} payload `sov seo-heatmap` 的业务载荷
 * @param {{brand?:string, country?:string, week?:string}} [opts]
 * @returns {{chart:object|null, series:Array, skipped:number, week:string, keywordCount:number, brandCount:number, mine:string}}
 */
export function buildSeoChart (payload, opts = {}) {
  const d = payload && typeof payload === 'object' ? payload : {}
  const heat = d['热力图'] && typeof d['热力图'] === 'object' ? d['热力图'] : (d.heatmap || {})
  const keywords = Array.isArray(d['关键词']) ? d['关键词'] : (Array.isArray(d.keywords) ? d.keywords : [])
  const keywordList = keywords.length ? keywords : Object.keys(heat)
  const brands = Array.isArray(d['品牌']) ? d['品牌'] : (Array.isArray(d.brands) ? d.brands : [])
  const mine = strOf(d['本品牌']) || strOf(d['品牌名']) || strOf(opts.brand)
  const series = []
  let skipped = 0

  for (const kw of keywordList) {
    const cells = heat && typeof heat[kw] === 'object' ? heat[kw] : null
    const cell = cells && mine ? cells[mine] : null
    const rank = numOf(cell && (cell['排名'] ?? cell.bestRank ?? cell.rank))
    if (!kw || rank === null) { skipped += 1; continue }
    series.push({ label: String(kw), value: rank })
  }
  series.sort((a, b) => a.value - b.value)          // 排名越小越靠前
  const top = series.slice(0, 10)

  const week = strOf(d['周次'] ?? d.weekOf) || strOf(opts.week)
  const countryText = (strOf(d['市场'] ?? d.country) || strOf(opts.country)).toUpperCase()
  const chart = top.length
    ? {
        type: 'bar',
        title: '关键词最佳排名（SEO 口径）',
        sub: [week || '周次未给', countryText || '市场未指定', '排名越小越靠前'].join(' · '),
        unit: '名',
        series: top,
      }
    : null

  const kwCount = numOf(d['关键词数'])
  const brandCount = numOf(d['品牌数'])
  return {
    chart,
    series: top,
    skipped,
    week,
    keywordCount: kwCount !== null ? kwCount : keywordList.length,
    brandCount: brandCount !== null ? brandCount : brands.length,
    mine,
  }
}

/**
 * SEO 结构：一段「SEO 关键词排名」；系统只出排名数字，所以逐字标 `NO_CONCLUSION_NUMBERS`。
 *
 * 除了图表，还把热力图摊平成**明细行**（关键词 × 品牌最佳排名，空值排最后）：
 * 只给图不给明细，模型就会把「没看到行」误答成「系统未返回排名」。
 *
 * @param {object} payload `sov seo-heatmap` 的业务载荷
 * @param {{brand?:string, country?:string, week?:string}} [opts]
 * @returns {object} 含 `chart`／`明细`（本品牌，一行一个关键词）／`全部品牌明细`／`数据条数`
 */
export function buildSeoStructure (payload, opts = {}) {
  const built = buildSeoChart(payload, opts)
  const d = payload && typeof payload === 'object' ? payload : {}
  const empty = seoHeatmapIsEmpty(d)
  const week = built.week
  // 图表明细：只画本品牌，一行一个关键词（没有排名的也保留，排最后）。
  const 明细 = seoRowsOf(d, { week, brandOnly: built.mine })
  // 全量矩阵：关键词 × 全部品牌，给「完整数据」导出/翻页用（不直接铺进会话）。
  const 全部品牌明细 = seoRowsOf(d, { week })

  const 缺什么 = []
  if (empty) {
    缺什么.push(seoEmptyText(built.keywordCount))
  } else if (built.skipped > 0) {
    缺什么.push(`${built.skipped} 个关键词没有本品牌的排名（未画、不补 0）`)
  }
  if (!week) 缺什么.push('周次：接口没返回（不知道这份排名是哪一周的，无法与其它周比较）')
  for (const g of missingOf('seo_sov')) 缺什么.push(`${g.项}：${g.说明}`)

  const section = { 段名: SEO_SECTION_NAMES[0], 口径: 'seo_sov', 系统结论: NO_CONCLUSION_NUMBERS }
  if (built.chart) section.图表 = built.chart
  return {
    ...built,
    week,
    空: empty,
    明细,
    全部品牌明细,
    数据条数: 明细.length,
    全部品牌数据条数: 全部品牌明细.length,
    结构: [section],
    缺什么,
  }
}

/** 待办动作的类型（兼容已经整形过的「动作」与接口原样的 `action`）。 */
function actionTypeOf (row) {
  const a = row && (row['动作'] || row.action || row)
  return strOf(a && (a['动作类型'] ?? a.actionType)) || '（类型未给）'
}

/**
 * 行动中心 → 「待办按类型计数」bar 规格。
 *
 * @param {object|Array} payload `intel actions` 的业务载荷（`{待办:[…]}` 或接口原样数组）
 * @returns {{chart:object|null, series:Array, total:number}}
 */
export function buildActionCenterChart (payload) {
  const rows = Array.isArray(payload)
    ? payload
    : (payload && Array.isArray(payload['待办']) ? payload['待办'] : [])
  const counts = new Map()
  for (const row of rows) {
    const type = actionTypeOf(row)
    counts.set(type, (counts.get(type) || 0) + 1)
  }
  const series = Array.from(counts.entries())
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
  const chart = series.length
    ? { type: 'bar', title: '待办动作按类型', sub: '系统字段：actionType', unit: '条', series }
    : null
  return { chart, series, total: rows.length }
}

/**
 * 行动中心结构：一段「行动中心待办」。
 *
 * 与份额不同，行动中心**系统自己给了结论**（每条动作的 title／rationale／guidance），
 * 所以 `系统结论` 逐字搬动作标题，不写 `NO_CONCLUSION_NUMBERS`。
 *
 * @param {object|Array} payload
 */
export function buildActionCenterStructure (payload) {
  const built = buildActionCenterChart(payload)
  const rows = Array.isArray(payload)
    ? payload
    : (payload && Array.isArray(payload['待办']) ? payload['待办'] : [])
  const titles = []
  for (const row of rows) {
    const a = row && (row['动作'] || row.action || row)
    const t = strOf(a && (a['标题'] ?? a.title))
    if (t && !titles.includes(t)) titles.push(t)
  }
  const section = { 段名: ACTION_SECTION_NAMES[0], 口径: 'action_center' }
  if (titles.length) {
    section.系统结论 = titles.join('、')
    section.系统结论原文 = titles
  } else {
    section.系统结论 = '这次系统没有给待办动作（接口返回 0 条）'
  }
  if (built.chart) section.图表 = built.chart

  const 缺什么 = []
  if (!rows.length) 缺什么.push('待办动作：接口这次返回 0 条（不是没跑出来，是这个市场下系统没有建议动作）')
  for (const g of missingOf('action_center')) 缺什么.push(`${g.项}：${g.说明}`)
  return { ...built, 结构: [section], 缺什么 }
}
