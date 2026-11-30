/**
 * 出口分页：**列表一律显式分页，不再静默截断**。
 *
 * 背景（TICKET：静默截断）：旧出口 `scrub()` / `renameAndScrub()` 会把任意数组
 * `slice(0, 30)`，返回体里既不写总数、也不写还有更多——模型和用户都以为 30 条就是全部。
 * SEO 热力图 320 行只出去 30 行、模型答「无法展示排名明细」就是这条链的实证。
 *
 * 现在的口径：
 *   ① 任何顶层列表都带 `总行数 / 本页行数 / 还有更多 / 下一页 offset / 分页`，
 *      字段名与 `lib/seo-sov.js::pageSeoRows()` **逐字一致**（同一套分页与导出口径）；
 *   ② 默认每页 50、上限 200，调用方可传 `offset` / `limit`；
 *   ③ 截断必须显式声明：`已截断` / `已返回` / `总数` / `取下一批的参数` / `分页说明`；
 *   ④ 没截断也写 `已截断: '否'` 与真实总数——「没有总数」从此不再可能。
 *
 * 纯逻辑：不取数、不联网、不读写文件。
 */

/** 默认每页条数（与 SEO 明细分页一致）。 */
export const PAGE_DEFAULT = 50
/** 单页硬上限（再大就夹到 200；夹紧本身会写进返回，不静默）。 */
export const PAGE_MAX = 200

function intOf (v) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.floor(n) : null
}

/**
 * 入参 → `{ offset, limit }`：负 offset 归 0；非正 limit 回落默认 50；limit 夹到 200。
 * 越界本身不是错误，返回里会写清实际使用的 offset／limit。
 */
export function pageWindow (opts = {}) {
  const offsetRaw = intOf(opts.offset ?? opts['偏移'])
  const limitRaw = intOf(opts.limit ?? opts['每页'])
  const offset = offsetRaw !== null && offsetRaw >= 0 ? offsetRaw : 0
  let limit = limitRaw !== null && limitRaw > 0 ? limitRaw : PAGE_DEFAULT
  limit = Math.min(PAGE_MAX, Math.max(1, limit))
  return { offset, limit }
}

/**
 * 一页列表 → 分页字段（字段名与 `seoSov.pageSeoRows()` 完全一致）。
 *
 * @param {Array} rows 全量行
 * @param {{offset?:number, limit?:number}} [opts]
 * @returns {{
 *   offset:number, limit:number, 总行数:number, 本页行数:number, 还有更多:boolean,
 *   '下一页 offset'?:number, 明细:Array, 分页:object
 * }}
 */
export function pageOf (rows, opts = {}) {
  const list = Array.isArray(rows) ? rows : []
  const total = list.length
  const { offset: rawOffset, limit } = pageWindow(opts)
  const offset = Math.min(rawOffset, total)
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
 * 给单条分页结果补「截断声明」字段。
 *
 * `取下一批的参数` 由调用方决定（直通命令要带上命令本身，批处理要指回 daniel_run），
 * 没给就用最朴素的 `{ offset, limit }`。
 */
export function withTruncationNotice (fields, { nextParams } = {}) {
  const out = { ...fields }
  const hasMore = fields['还有更多'] === true
  out['已截断'] = hasMore ? '是' : '否'
  out['已返回'] = fields['本页行数']
  out['总数'] = fields['总行数']
  out['总条数'] = fields['总行数']
  out['本页条数'] = fields['本页行数']
  if (hasMore) {
    out['取下一批的参数'] = nextParams || { offset: fields['下一页 offset'], limit: fields.limit }
    out['分页说明'] = `已截断：是；已返回 ${fields['本页行数']} 条；总数 ${fields['总行数']} 条；`
      + `取下一批：offset=${fields['下一页 offset']}，limit=${fields.limit}`
  } else {
    out['分页说明'] = `未截断：已返回全部 ${fields['本页行数']} 条（总数 ${fields['总行数']} 条）`
  }
  return out
}

/** 一条列表在 `列表分页` 里的账：带字段名，方便多列表时分开翻。 */
function listAccount (field, page, nextParams) {
  const base = {
    列表字段: field,
    offset: page.offset,
    limit: page.limit,
    总行数: page['总行数'],
    本页行数: page['本页行数'],
    还有更多: page['还有更多'],
    ...(page['下一页 offset'] !== undefined ? { '下一页 offset': page['下一页 offset'] } : {}),
  }
  if (page['还有更多']) {
    base['取下一批的参数'] = nextParams
      ? nextParams(field, page)
      : { 列表字段: field, offset: page['下一页 offset'], limit: page.limit }
  }
  return withTruncationNotice(base, {
    nextParams: base['取下一批的参数'],
  })
}

/**
 * 统一出口分页：把对象**顶层**的每个数组按同一 offset/limit 切页，并写清每一条列表的总数。
 *
 * 为什么只切顶层：顶层数组是「列表型返回」的主体（品牌、条目、提及、候选……）；
 * 嵌套数组多是**单条记录的明细**（一条候选的视频列表），按同一 offset 切会切错语义，
 * 因此原样保留（不截断）。`scrub()` 的 `slice(0,30)` 已删除，任何层级都不再静默少数据。
 *
 * 已自带分页字段（`分页` + `总行数`）的返回原样放行：那是工具自己算过的口径，不二次切页。
 *
 * @param {object} data 工具返回的 data 对象
 * @param {{offset?:number, limit?:number, nextParams?:Function}} [opts]
 * @returns {object} 原对象（数组已切页）＋分页/截断字段
 */
export function paginateLists (data, opts = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data
  if (data['分页'] || typeof data['总行数'] === 'number') return data

  const fields = Object.keys(data).filter((k) => Array.isArray(data[k]))
  if (!fields.length) return data

  const { offset, limit } = pageWindow(opts)
  const nextParams = typeof opts.nextParams === 'function' ? opts.nextParams : null
  const out = { ...data }
  const accounts = {}
  let primary = null

  for (const field of fields) {
    const page = pageOf(data[field], { offset, limit })
    out[field] = page['明细']
    const account = listAccount(field, page, nextParams)
    accounts[field] = account
    // 主列表：总数最大者；同数取先出现的字段，保证同一入参结果稳定
    if (!primary || page['总行数'] > primary.page['总行数']) primary = { field, page, account }
  }

  out['列表分页'] = accounts
  if (primary) {
    const { field, page, account } = primary
    const paged = {
      offset: page.offset,
      limit: page.limit,
      总行数: page['总行数'],
      本页行数: page['本页行数'],
      还有更多: page['还有更多'],
      ...(page['下一页 offset'] !== undefined ? { '下一页 offset': page['下一页 offset'] } : {}),
      分页: page['分页'],
    }
    Object.assign(out, withTruncationNotice(paged, {
      nextParams: account['取下一批的参数'],
    }))
    // 多列表时点明顶层字段是哪一条；其余见「列表分页」，避免把 50 条当成所有列表的总数。
    const truncated = Object.keys(accounts).filter((k) => accounts[k]['还有更多'] === true)
    if (fields.length > 1) {
      out['分页说明'] = `主列表「${field}」：${out['分页说明']}`
        + (truncated.length > 1 ? `；另有 ${truncated.length - 1} 个列表也有更多，逐条见「列表分页」` : '')
    }
    // 主列表没截断、但别的列表截断了：顶层不能写「已截断：否」，否则又是一句谎。
    const others = truncated.filter((k) => k !== field)
    if (others.length) {
      out['已截断'] = '是'
      out['分页说明'] = `主列表「${field}」${out['分页说明']}`
        + `；另有 ${others.length} 个列表也有更多（${others.join('、')}），逐条见「列表分页」`
    }
  }
  return out
}

/**
 * 单条字符串过长时截断显示，但**必须带原始字符数**（不静默）。
 *
 * 例：`…（已截断，共 20000 字符）`
 */
export function truncateForDisplay (text, max = 12000) {
  const s = String(text === null || text === undefined ? '' : text)
  const cap = Number.isFinite(Number(max)) && Number(max) > 0 ? Math.floor(Number(max)) : 12000
  if (s.length <= cap) return s
  return `${s.slice(0, cap)}…（已截断，共 ${s.length} 字符）`
}
