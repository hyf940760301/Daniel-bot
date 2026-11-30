/**
 * SEO 声量份额（关键词排名口径）的**明细视图**：周次选择、热力图摊平、分页、CSV。
 *
 * 为什么单独一个模块：`seoSov.getHeatmap` 返回的是 `heatmap{keyword:{brand:{bestRank,
 * videoTitle,viewCount}}}`（关键词 × 品牌矩阵），直接塞进会话有两个问题：
 *   ① 40 个关键词 × 8 个品牌 = 320 个格，一次全塞会把真正要看的排名淹没；
 *   ② 模型只能看到 `关键词` 数组，没有「一行一个排名」的明细，于是答成「系统未返回排名」。
 * 所以这里把矩阵**摊平成可排序、可分页、可导出**的行，供工具层原样返回。
 *
 * 纯逻辑（除 `writeSeoExportCsv` 外）：不取数、不联网；数据落点由调用方传入。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 明细列（顺序即 CSV 表头顺序）。 */
export const SEO_DETAIL_COLUMNS = Object.freeze(['关键词', '品牌', '最佳排名', '视频标题', '播放量', '周次'])

/** 分页默认值与上限：一页 50 行；再大也不超过 200，避免一次把会话撑爆。 */
export const SEO_PAGE_DEFAULT = 50
export const SEO_PAGE_MAX = 200

function numOf (v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null
  if (typeof v === 'string' && v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function strOf (v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return ''
  return String(v).trim()
}

function arrayOf (v) {
  return Array.isArray(v) ? v : []
}

function clampInt (v, { min, max, fallback }) {
  const n = Math.floor(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** `YYYY-Www` → 可比较的数字（2026-W42 → 202642）；不是这个格式返回 null。 */
function weekKey (label) {
  const m = /^(\d{4})-W(\d{1,2})$/.exec(String(label || ''))
  if (!m) return null
  return Number(m[1]) * 100 + Number(m[2])
}

/**
 * 从 `sov seo-weeks` 的载荷里选**最新一周**。
 *
 * 接口按「新 → 旧」返回（仪器 `cmd_seo_weeks` 的说明与实测一致），默认取第一条；
 * 若周次都是 `YYYY-Www`，再按数字排序取最大，避免上游顺序变化时取错。
 *
 * @param {object} data `sov seo-weeks` 的业务载荷（`{周次数, 周次:[…]}`）
 * @returns {{周次:string, 可选周次:string[], 周次数:number, 有报告:boolean}}
 */
export function latestSeoWeek (data) {
  const d = data && typeof data === 'object' ? data : {}
  const list = arrayOf(d['周次'] ?? d.weeks)
  const labels = list
    .map((w) => (typeof w === 'string' ? strOf(w) : strOf(w && (w['周次'] ?? w.weekOf))))
    .filter(Boolean)
  const count = numOf(d['周次数'] ?? d.weekCount) ?? labels.length
  if (!labels.length) return { 周次: '', 可选周次: [], 周次数: count, 有报告: count > 0 }

  const keys = labels.map(weekKey)
  let latest = labels[0]                       // 接口顺序：新 → 旧
  if (keys.every((k) => k !== null)) {
    latest = labels.reduce((best, cur, i) => (keys[i] > weekKey(best) ? cur : best), labels[0])
  }
  return { 周次: latest, 可选周次: labels, 周次数: count || labels.length, 有报告: true }
}

/**
 * 热力图是否**整周没有任何排名**（不是「本品牌没排名」，是所有品牌都没有）。
 *
 * @param {object} payload `sov seo-heatmap` 的业务载荷
 * @returns {boolean}
 */
export function seoHeatmapIsEmpty (payload) {
  const d = payload && typeof payload === 'object' ? payload : {}
  const heat = d['热力图'] && typeof d['热力图'] === 'object' ? d['热力图'] : (d.heatmap || {})
  for (const cells of Object.values(heat)) {
    if (!cells || typeof cells !== 'object') continue
    for (const cell of Object.values(cells)) {
      if (!cell || typeof cell !== 'object') continue
      if (numOf(cell['排名'] ?? cell.bestRank ?? cell.rank) !== null) return false
    }
  }
  return true
}

/**
 * 把 `heatmap{keyword:{brand:{…}}}` 摊平成「关键词 × 品牌」明细行。
 *
 * 排序：**最佳排名升序，空值排最后**；同一排名按关键词、品牌稳定排序。
 * 空值行也保留（`明细行数 = 关键词数 × 品牌数`），这样分页不会漏格。
 *
 * @param {object} payload `sov seo-heatmap` 的业务载荷
 * @param {{week?:string, brandOnly?:string}} [opts]
 *   `brandOnly` 给「只看本品牌」的图表明细用：即使该品牌不在 `品牌` 数组里也保留一行/关键词。
 * @returns {Array<object>} 明细行
 */
export function seoRowsOf (payload, opts = {}) {
  const d = payload && typeof payload === 'object' ? payload : {}
  const heat = d['热力图'] && typeof d['热力图'] === 'object' ? d['热力图'] : (d.heatmap || {})
  const week = strOf(d['周次'] ?? d.weekOf) || strOf(opts.week)
  const brandOnly = strOf(opts.brandOnly)

  const rawKeywords = arrayOf(d['关键词'] ?? d.keywords).map(strOf).filter(Boolean)
  const keywords = rawKeywords.length ? rawKeywords : Object.keys(heat)
  const rawBrands = arrayOf(d['品牌'] ?? d.brands).map(strOf).filter(Boolean)

  const brands = []
  const seen = new Set()
  const pushBrand = (b) => {
    if (!b || seen.has(b)) return
    seen.add(b)
    brands.push(b)
  }
  if (brandOnly) pushBrand(brandOnly)
  for (const b of rawBrands) pushBrand(b)
  // 接口的 `品牌` 数组有时不含全部格子：以热力图里出现的品牌补齐，避免漏掉竞品。
  for (const cells of Object.values(heat)) {
    if (!cells || typeof cells !== 'object') continue
    for (const b of Object.keys(cells)) pushBrand(strOf(b))
  }
  if (!brands.length && brandOnly) pushBrand(brandOnly)

  const rows = []
  for (const kw of keywords) {
    const cells = heat && typeof heat[kw] === 'object' ? heat[kw] : {}
    for (const brand of brands) {
      if (brandOnly && brand !== brandOnly) continue
      const cell = cells && typeof cells[brand] === 'object' ? cells[brand] : null
      const rank = numOf(cell && (cell['排名'] ?? cell.bestRank ?? cell.rank))
      const row = { 关键词: String(kw), 品牌: brand }
      if (rank !== null) row.最佳排名 = rank
      const title = strOf(cell && (cell['视频标题'] ?? cell.videoTitle))
      const views = numOf(cell && (cell['播放量'] ?? cell.viewCount))
      if (title) row.视频标题 = title
      if (views !== null) row.播放量 = views
      if (week) row.周次 = week
      rows.push(row)
    }
  }

  rows.sort((a, b) => {
    const ra = numOf(a.最佳排名)
    const rb = numOf(b.最佳排名)
    const va = ra === null ? Infinity : ra
    const vb = rb === null ? Infinity : rb
    if (va !== vb) return va - vb
    const k = String(a.关键词).localeCompare(String(b.关键词), 'en')
    return k || String(a.品牌).localeCompare(String(b.品牌), 'en')
  })
  return rows
}

/**
 * 明细分页（纯函数）：`offset` 从 0 起，`limit` 默认 50、上限 200。
 *
 * 返回里同时给**扁平字段**（offset／limit／总行数／还有更多／下一页 offset）和
 * `分页` 对象：模型不用再自己算下一页，也就不会写出「规模较大，建议分批展开」这种空话。
 *
 * @param {Array<object>} rows
 * @param {{offset?:number, limit?:number}} [opts]
 */
export function pageSeoRows (rows, opts = {}) {
  const list = Array.isArray(rows) ? rows : []
  const total = list.length
  const limit = clampInt(opts.limit, { min: 1, max: SEO_PAGE_MAX, fallback: SEO_PAGE_DEFAULT })
  let offset = clampInt(opts.offset, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 })
  if (offset > total) offset = total
  const page = list.slice(offset, offset + limit)
  const hasMore = offset + page.length < total
  const nextOffset = hasMore ? offset + page.length : undefined

  const 分页 = {
    offset,
    limit,
    总行数: total,
    本页行数: page.length,
    还有更多: hasMore,
  }
  if (nextOffset !== undefined) 分页['下一页 offset'] = nextOffset

  return {
    offset,
    limit,
    总行数: total,
    本页行数: page.length,
    还有更多: hasMore,
    ...(nextOffset !== undefined ? { '下一页 offset': nextOffset } : {}),
    明细: page,
    分页,
  }
}

/**
 * 空热力图的业务文案（**不是**「系统未返回」）。
 * @param {number} keywordCount 这一周的关键词数
 */
export function seoEmptyText (keywordCount) {
  const n = Number.isFinite(Number(keywordCount)) ? Number(keywordCount) : 0
  return n > 0
    ? `这一周没有排名数据（本周 ${n} 个关键词都没命中）`
    : '这一周没有排名数据（本周没有关键词命中）'
}

/**
 * `sov seo-heatmap` 的业务摘要（不含 `热力图` 矩阵本身）：
 * 矩阵已经摊平进 `明细`，这里只留能让人看懂「这份数据是什么」的字段。
 *
 * @param {object} payload
 * @param {number} detailCount 明细总行数
 */
export function seoDataView (payload, detailCount = 0) {
  const d = payload && typeof payload === 'object' ? payload : {}
  const keywords = arrayOf(d['关键词'] ?? d.keywords).map(strOf).filter(Boolean)
  const brands = arrayOf(d['品牌'] ?? d.brands).map(strOf).filter(Boolean)
  const out = {}
  const week = strOf(d['周次'] ?? d.weekOf)
  if (week) out['周次'] = week
  const mine = strOf(d['本品牌'])
  if (mine) out['本品牌'] = mine
  const kwCount = numOf(d['关键词数'])
  if (kwCount !== null) out['关键词数'] = kwCount
  else if (keywords.length) out['关键词数'] = keywords.length
  const bCount = numOf(d['品牌数'])
  if (bCount !== null) out['品牌数'] = bCount
  else if (brands.length) out['品牌数'] = brands.length
  const covered = numOf(d['有覆盖的关键词数'])
  if (covered !== null) out['有覆盖的关键词数'] = covered
  if (keywords.length) out['关键词'] = keywords
  if (brands.length) out['品牌'] = brands
  out['数据条数'] = Number.isFinite(Number(detailCount)) ? Number(detailCount) : 0
  return out
}

/** CSV 单元：含逗号／引号／换行就加引号（不改写值本身）。 */
function csvCell (v) {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * 明细 → CSV 文本（带 BOM，Excel 双击不乱码）。
 * @param {Array<object>} rows
 * @returns {string}
 */
export function seoCsvOf (rows) {
  const list = Array.isArray(rows) ? rows : []
  const head = SEO_DETAIL_COLUMNS.map(csvCell).join(',')
  const body = list.map((r) => SEO_DETAIL_COLUMNS.map((c) => csvCell(r && r[c])).join(','))
  return '\uFEFF' + [head, ...body].join('\r\n') + '\r\n'
}

/** 文件名安全化：只留字母数字、下划线、点、横线（中文品牌名会被替换，不影响可读性）。 */
function safePart (v, fallback = 'seo') {
  const s = String(v === null || v === undefined ? '' : v).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '')
  return (s || fallback).slice(0, 60)
}

/**
 * 把整份明细写成 CSV，落到 `<数据落点>/exports/`。
 *
 * @param {string} root 数据落点（`dataRootOf` 的结果）
 * @param {Array<object>} rows 全量明细行
 * @param {{brand?:string, week?:string}} [meta]
 * @returns {{导出路径:string, 行数:number}}
 */
export function writeSeoExportCsv (root, rows, meta = {}) {
  const base = strOf(root)
  if (!base) throw new Error('没有数据落点，无法导出（DANIEL_HOME 未解析出来）')
  const dir = join(base, 'exports')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')
  const name = `seo-heatmap-${safePart(meta.brand, 'brand')}-${safePart(meta.week, 'latest')}-${stamp}.csv`
  const path = join(dir, name)
  const list = Array.isArray(rows) ? rows : []
  writeFileSync(path, seoCsvOf(list), 'utf8')
  return { 导出路径: path, 行数: list.length }
}

/**
 * 从 `daniel_run` 的 argv 里取走**插件级**参数（不传给 CLI）：
 *   `--offset N`／`--offset=N`、`--limit N`／`--limit=N`、`--export`／`--csv`。
 *
 * 为什么放在 argv 而不是工具参数：工具签名进 golden 基线，改签名等于改契约；
 * 这几个只是同一条命令的查看选项，放在 argv 里既能用，也不用动签名。
 *
 * @param {string[]} argv
 * @returns {{argv:string[], offset:number, limit:number, exportCsv:boolean}}
 */
export function takeSeoViewFlags (argv) {
  const out = (Array.isArray(argv) ? argv : []).map(String)
  let offset = 0
  let limit = SEO_PAGE_DEFAULT
  let exportCsv = false
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const a = out[i]
    if (a === '--export' || a === '--csv' || a === '--export-csv') {
      exportCsv = true
      out.splice(i, 1)
      continue
    }
    if (a.startsWith('--offset=')) {
      offset = Number(a.slice('--offset='.length))
      out.splice(i, 1)
      continue
    }
    if (a === '--offset' && i + 1 < out.length) {
      offset = Number(out[i + 1])
      out.splice(i, 2)
      continue
    }
    if (a.startsWith('--limit=')) {
      limit = Number(a.slice('--limit='.length))
      out.splice(i, 1)
      continue
    }
    if (a === '--limit' && i + 1 < out.length) {
      limit = Number(out[i + 1])
      out.splice(i, 2)
    }
  }
  return {
    argv: out,
    offset: clampInt(offset, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 }),
    limit: clampInt(limit, { min: 1, max: SEO_PAGE_MAX, fallback: SEO_PAGE_DEFAULT }),
    exportCsv,
  }
}

/** 取 argv 里某个 flag 的值（支持 `--flag value` 与 `--flag=value`）。 */
export function flagValueOf (argv, flag) {
  const args = Array.isArray(argv) ? argv.map(String) : []
  const prefix = `${flag}=`
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && i + 1 < args.length) return args[i + 1]
    if (args[i].startsWith(prefix)) return args[i].slice(prefix.length)
  }
  return ''
}
