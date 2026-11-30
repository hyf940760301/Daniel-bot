/**
 * 候选池（`daniel_pool`）· **本地文件**（按品牌一个文件）＋ 目标条数账本（`_jobs.json`）。
 *
 * 为什么要有这一层（2026-11-22 用户要求）：
 *   · 检索结果是"一次一页"，翻页要人催，二筛时又得重搜 —— 池子把结果**落盘**，
 *     后续二筛三筛直接读池子，不再重新检索；
 *   · 池子按品牌分文件（`<数据落点>/pools/<品牌>.json`），**只写这一个目录**，
 *     不动用户其它位置；同一条检索结果（jobId）二次追加幂等，不重复入库；
 *   · `_jobs.json` 只记"某条任务当时要多少条候选"，供 `research_status／research_results`
 *     算「还差多少」与出补搜建议；它是**账本，不是业务数据**（读写失败不阻断检索链路）。
 *
 * 三条硬纪律：
 *   ① **缺数据不补零**：结果行里没有的字段，池子里就不写；`read` 时统一显示「未取到」。
 *      0 是"有数据且等于 0"，与"没取到"是两件事。
 *   ② **去重只按频道编号**：没有编号的条目不猜、不过度合并（去重时单独报"无法按编号去重"）。
 *   ③ **保留最早一次来源**：同一个频道重复出现时，保留**最早那次**的整条记录与来源 jobId，
 *      不用后来的数据覆盖（覆盖等于把"最早从哪来"洗掉）。
 *
 * 本模块只做文件与纯数据模型，不读插件配置、不联网：数据落点由调用方传入（`root`）。
 */
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { PAGE_DEFAULT, PAGE_MAX } from './pagination.js'

/** 池子目录名（固定：`<数据落点>/pools`）。 */
export const POOL_DIR = 'pools'
/** 池子文件版本（结构变化时加，不在读的时候猜）。 */
export const POOL_VERSION = 1
/** 目标条数账本文件名（放在 pools 目录里，与池子同域，不写用户其它目录）。 */
export const JOBS_FILE = '_jobs.json'
/** 单品牌池子上限（防止一个文件无限长；超出的不静默丢，会在返回里报）。 */
export const POOL_MAX_ENTRIES = 5000
/** 账本最多记多少条任务（老的先丢；只是算目标用）。 */
export const JOBS_MAX = 200

/** 数字（布尔/空串/NaN/Infinity 都不算数）。 */
function numOf (v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null
  if (typeof v === 'string' && v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 只保留"真的有值"的字段（缺数据不写 0、不写 null）。 */
function putIfPresent (obj, key, value) {
  if (value === null || value === undefined) return
  if (typeof value === 'string' && value.trim() === '') return
  obj[key] = value
}

/**
 * 品牌 → 池子文件名键。
 *
 * 只做**文件名安全化**（去掉路径分隔符与控制字符），不改变业务名：中文品牌名照样落在文件名里。
 * 空品牌、纯点号（`.`／`..`）一律拒绝 —— 避免拼出目录外的路径。
 *
 * @returns {{ok:true, key:string, display:string}|{ok:false, message:string}}
 */
export function poolKeyOf (brand) {
  const display = String(brand === null || brand === undefined ? '' : brand).trim()
  if (!display) {
    return { ok: false, message: 'brand 必填（品牌名或品牌编号）：池子按品牌分文件存。' }
  }
  if (display.length > 120) {
    return { ok: false, message: `品牌名太长（${display.length} 字，上限 120）：请用品牌名或编号。` }
  }
  const key = display
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_')
    .replace(/^\.+/, '_')
    .trim()
  if (!key || key === '_' || key === '.' || key === '..') {
    return { ok: false, message: '品牌名不能只由符号／点号组成：请用品牌名或品牌编号。' }
  }
  return { ok: true, key, display }
}

/** 池子文件绝对路径（不建目录、不写盘）。 */
export function poolPathOf (root, key) {
  return join(String(root || ''), POOL_DIR, `${key}.json`)
}

/**
 * 空池子（新建时用；`brand` 写业务名）。
 *
 * `now: null` → **不写时间戳**：只读一个"还没建"的池子时不能凭空造一个当前时间，
 * 否则同一份空池子每次读出来都不一样（也让回归基线无法逐字节比对）。
 */
export function emptyPool (brand, { brandId, now = new Date().toISOString() } = {}) {
  const pool = {
    版本: POOL_VERSION,
    品牌: String(brand || ''),
    ...(now ? { 创建时间: now, 更新时间: now } : {}),
    已追加任务: [],
    最近追加: null,
    人数: 0,
    人员: [],
  }
  const id = brandId === null || brandId === undefined || brandId === '' ? '' : String(brandId)
  if (id) pool.品牌编号 = id
  return pool
}

/** 从任意读到的对象里取人员数组（兼容 `人员`／`entries`／`people` 三种写法）。 */
export function entriesOf (pool) {
  if (!pool || typeof pool !== 'object') return []
  for (const key of ['人员', 'entries', 'people']) {
    if (Array.isArray(pool[key])) return pool[key].filter((e) => e && typeof e === 'object')
  }
  return []
}

/** 已追加过的 jobId 集合（幂等判据）。 */
export function appendedJobsOf (pool) {
  const list = pool && Array.isArray(pool.已追加任务) ? pool.已追加任务 : []
  return new Set(list.map(String))
}

/** 一行检索结果 → 池子条目（只搬业务字段；缺的不写）。 */
export function entryFromRow (row, { jobId, now = new Date().toISOString() } = {}) {
  const r = row && typeof row === 'object' ? row : {}
  const channelId = r['频道编号'] ?? r.channelId ?? r.channel_id ?? null
  const title = r['红人'] ?? r.channelTitle ?? r.title ?? null
  const entry = {}
  putIfPresent(entry, '红人', title === null || title === undefined ? '' : String(title))
  putIfPresent(entry, '频道编号', channelId === null || channelId === undefined ? '' : String(channelId))
  putIfPresent(entry, '订阅数', numOf(r['订阅数'] ?? r.subscriberCount))
  putIfPresent(entry, '国家', r['国家'] ?? r.country)
  putIfPresent(entry, '均播', numOf(r['均播'] ?? r.avgViews))
  putIfPresent(entry, '互动率', numOf(r['互动率'] ?? r.engagementRate))
  putIfPresent(entry, '品类', r['品类'] ?? r.category)
  putIfPresent(entry, '体量档', r['体量档'] ?? r.tier)
  // 档案标识＝二筛时取档案要用的那个标识（先认结果行自带的，其次由频道编号拼频道地址）。
  // 这是"寻址方式"，不是业务数据：拿不到编号就退回频道名，能否解析由取档案那一步判。
  const handle = r['档案标识'] ?? r.handle ?? r.channelUrl ?? null
  if (handle) putIfPresent(entry, '档案标识', handle)
  else if (entry['频道编号']) entry['档案标识'] = `https://www.youtube.com/channel/${entry['频道编号']}`
  else if (entry['红人']) entry['档案标识'] = entry['红人']
  if (jobId) {
    entry['来源'] = String(jobId)
    entry['入池时间'] = now
  }
  return entry
}

/**
 * 把一次检索的结果行追加进池子（**纯函数**，不写盘）。
 *
 * 幂等：同一 jobId 已经追加过 → 一条都不加，`已追加过=true`，全部计入 `重复跳过`。
 * 去重：按 `频道编号`；同批内重复也只留第一条；没有编号的条目不参与去重（保留，单独计数）。
 *
 * @returns {{pool:object, 已追加过:boolean, 本轮新增:number, 重复跳过:number, 无编号:number, 超出上限:number}}
 */
export function appendRowsToPool (pool, { jobId, rows, now = new Date().toISOString() } = {}) {
  const base = pool && typeof pool === 'object' ? clonePool(pool) : emptyPool('')
  const list = Array.isArray(rows) ? rows : []
  const jid = String(jobId || '')
  const appended = appendedJobsOf(base)
  if (jid && appended.has(jid)) {
    return { pool: base, 已追加过: true, 本轮新增: 0, 重复跳过: list.length, 无编号: 0, 超出上限: 0 }
  }

  const entries = entriesOf(base)
  const seen = new Set(entries.map((e) => String(e['频道编号'] || '')).filter(Boolean))
  let added = 0
  let skipped = 0
  let noId = 0
  let overflow = 0
  for (const row of list) {
    const entry = entryFromRow(row, { jobId: jid, now })
    const cid = String(entry['频道编号'] || '')
    if (cid && seen.has(cid)) { skipped += 1; continue }
    if (!cid) noId += 1
    if (entries.length >= POOL_MAX_ENTRIES) { overflow += 1; continue }
    if (cid) seen.add(cid)
    entries.push(entry)
    added += 1
  }

  const out = {
    ...base,
    版本: POOL_VERSION,
    更新时间: now,
    人数: entries.length,
    人员: entries,
    已追加任务: [...(Array.isArray(base.已追加任务) ? base.已追加任务 : []), ...(jid ? [jid] : [])],
  }
  if (jid) {
    out.最近追加 = { jobId: jid, 新增: added, 重复跳过: skipped, 时间: now }
  }
  if (!out.创建时间) out.创建时间 = now
  return { pool: out, 已追加过: false, 本轮新增: added, 重复跳过: skipped, 无编号: noId, 超出上限: overflow }
}

/** 深拷贝池子对象（纯函数不许改入参）。 */
function clonePool (pool) {
  return JSON.parse(JSON.stringify(pool))
}

/**
 * 按频道编号去重，**保留最早一次来源**（数组顺序＝入池顺序，所以先出现的就是最早的）。
 *
 * @returns {{pool:object, 移除:number, 去重后人数:number, 无编号:number, 移除的频道编号:string[]}}
 */
export function dedupePoolEntries (pool, { now = new Date().toISOString() } = {}) {
  const base = pool && typeof pool === 'object' ? clonePool(pool) : emptyPool('')
  const entries = entriesOf(base)
  const seen = new Set()
  const kept = []
  const removedIds = []
  let noId = 0
  for (const e of entries) {
    const cid = String(e['频道编号'] || '')
    if (!cid) { noId += 1; kept.push(e); continue }
    if (seen.has(cid)) { removedIds.push(cid); continue }
    seen.add(cid)
    kept.push(e)
  }
  const out = { ...base, 版本: POOL_VERSION, 人数: kept.length, 人员: kept }
  if (removedIds.length) out.更新时间 = now
  return { pool: out, 移除: removedIds.length, 去重后人数: kept.length, 无编号: noId, 移除的频道编号: removedIds }
}

/** 排序口径（与 `research_results` 同名）：subscribers｜avgViews｜engagement。 */
const SORT_FIELD = Object.freeze({
  subscribers: '订阅数',
  avgViews: '均播',
  engagement: '互动率',
})

/** 排序键归一（不认识的按 avgViews，与池子默认口径一致）。 */
export function normalizePoolSort (v) {
  const s = String(v === null || v === undefined ? '' : v).trim()
  return SORT_FIELD[s] ? s : 'avgViews'
}

/** 数值降序、缺失排最后（稳定：同值/缺失都保持入池顺序）。 */
function orderEntries (entries, sortBy) {
  const field = SORT_FIELD[normalizePoolSort(sortBy)]
  const ranked = []
  const missing = []
  entries.forEach((e, idx) => {
    const n = numOf(e[field])
    if (n === null) missing.push(e)
    else ranked.push({ n, idx, e })
  })
  ranked.sort((a, b) => (b.n - a.n) || (a.idx - b.idx))
  return [...ranked.map((x) => x.e), ...missing]
}

/**
 * 分页（与 `research_results`／SEO 明细同口径：排序对**全量**生效后再切页，默认 50、上限 200）。
 *
 * @returns {{offset:number, limit:number, sortBy:string, resultCount:number, total:number, hasMore:boolean, page:object[]}}
 */
export function pagePoolEntries (entries, { offset, limit, sortBy } = {}) {
  const list = Array.isArray(entries) ? entries : []
  let off = Number(offset)
  if (!Number.isFinite(off) || off < 0) off = 0
  off = Math.floor(off)
  let lim = Number(limit)
  if (!Number.isFinite(lim) || lim <= 0) lim = PAGE_DEFAULT
  lim = Math.min(PAGE_MAX, Math.floor(lim))
  const sort = normalizePoolSort(sortBy)
  const ordered = orderEntries(list, sort)
  const page = ordered.slice(off, off + lim)
  return {
    offset: off,
    limit: lim,
    sortBy: sort,
    resultCount: page.length,
    total: ordered.length,
    hasMore: off + page.length < ordered.length,
    page,
  }
}

/** 单条池子 → 业务视图（缺数据写「未取到」，不写 0／null）。 */
export function entryViewOf (entry) {
  const e = entry && typeof entry === 'object' ? entry : {}
  const text = (v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
    ? '未取到'
    : String(v))
  const num = (v) => (numOf(v) === null ? '未取到' : numOf(v))
  return {
    红人: text(e['红人']),
    频道编号: text(e['频道编号']),
    订阅数: num(e['订阅数']),
    国家: text(e['国家']),
    均播: num(e['均播']),
    互动率: num(e['互动率']),
    品类: text(e['品类']),
    档案标识: text(e['档案标识']),
    来源: text(e['来源']),
  }
}

/** 池子最近一次追加的业务说法（read 的「本轮新增／重复跳过」用它）。 */
export function lastAppendView (pool) {
  const last = pool && pool.最近追加 && typeof pool.最近追加 === 'object' ? pool.最近追加 : null
  if (!last) return null
  return {
    jobId: String(last.jobId || '未取到'),
    新增: Number(last.新增) || 0,
    重复跳过: Number(last.重复跳过) || 0,
    时间: String(last.时间 || '未取到'),
  }
}

/* ── 文件读写（数据落点由调用方给；这里不读配置） ─────────────────── */

/**
 * 读一个品牌的池子。文件不存在 → `exists:false`（不是错误：池子还没建）。
 * 文件坏了 → `ok:false`（明确报损坏，不当成空池子，否则下一次追加会把它覆盖掉）。
 *
 * @returns {{ok:true, exists:boolean, pool:object, path:string}|{ok:false, message:string, path:string}}
 */
export function readPoolFile (root, brandOrKey) {
  /* 入参一律走同一套安全化：**不能**把字符串当成"已经是安全 key"直接拼路径
   * （`../escape` 会拼出目录外的文件）。同一品牌名算出来的 key 永远一致。 */
  const keyed = poolKeyOf(brandOrKey)
  if (!keyed.ok) return { ok: false, message: keyed.message, path: '' }
  const dir = join(String(root || ''), POOL_DIR)
  let path = join(dir, `${keyed.key}.json`)
  if (existsSync(path)) {
    const parsed = parsePoolFile(path)
    if (!parsed.ok) return { ok: false, message: parsed.message, path }
    return { ok: true, exists: true, pool: parsed.pool, path }
  }
  // 名字/编号对不上时（用户先按品牌名追加、后按编号读）再按内容找一次：
  // 只读、只在本目录内、只认「品牌」或「品牌编号」完全相等，不做模糊匹配。
  const matched = findByBrandInDir(dir, keyed.display)
  if (matched) {
    const parsed = parsePoolFile(matched)
    if (!parsed.ok) return { ok: false, message: parsed.message, path: matched }
    return { ok: true, exists: true, pool: parsed.pool, path: matched }
  }
  return { ok: true, exists: false, pool: emptyPool(keyed.display, { now: null }), path }
}

/** 解析一个池子文件（结构不合法就报错，不硬猜）。 */
function parsePoolFile (path) {
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (e) {
    return { ok: false, message: `池子文件读不出来（${path}）：${String((e && e.message) || e).slice(0, 160)}` }
  }
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, message: '池子文件不是合法 JSON（可能被手工改坏了）。为免覆盖已有内容，这次没有动它；请先修好或挪走这个文件。' }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, message: '池子文件结构不对（顶层不是对象）。为免覆盖已有内容，这次没有动它。' }
  }
  const pool = { ...data, 人员: entriesOf(data) }
  if (!Number.isFinite(Number(pool.人数))) pool.人数 = pool.人员.length
  return { ok: true, pool }
}

/** 在 pools 目录里按业务名/编号找文件（找不到返回 null）。 */
function findByBrandInDir (dir, display) {
  if (!existsSync(dir) || !display) return null
  const want = String(display).trim().toLowerCase()
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return null
  }
  for (const name of names) {
    if (!name.endsWith('.json') || name === JOBS_FILE) continue
    const path = join(dir, name)
    let data
    try {
      data = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      continue
    }
    const brand = String((data && data['品牌']) || '').trim().toLowerCase()
    const id = String((data && data['品牌编号']) || '').trim().toLowerCase()
    if (brand === want || id === want) return path
  }
  return null
}

/**
 * 写池子文件：先写同目录临时文件再 rename（避免写一半留下坏 JSON）。
 * 失败时返回 `{ok:false, message}`，由调用方翻成业务话术。
 */
export function writePoolFile (root, pool) {
  const keyed = poolKeyOf(pool && pool['品牌'])
  if (!keyed.ok) return { ok: false, message: keyed.message }
  const dir = join(String(root || ''), POOL_DIR)
  const path = join(dir, `${keyed.key}.json`)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    return { ok: false, message: `建不了池子目录（${dir}）：${String((e && e.message) || e).slice(0, 160)}` }
  }
  const body = JSON.stringify({ ...pool, 版本: POOL_VERSION }, null, 2) + '\n'
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  try {
    writeFileSync(tmp, body, 'utf8')
    renameSync(tmp, path)
  } catch (e) {
    try { if (existsSync(tmp)) renameSync(tmp, `${tmp}.failed`) } catch { /* 清理失败不影响报错 */ }
    return { ok: false, message: `池子写不进去（${path}）：${String((e && e.message) || e).slice(0, 160)}` }
  }
  return { ok: true, path }
}

/* ── 目标条数账本（`pools/_jobs.json`）────────────────────────────
 *
 * 只记"某条任务当时要多少条候选 + 检索式/门槛"（补搜建议要用）。
 * 这是账本：**读写失败不阻断检索链路**，读不到就按默认 100 条算。
 * 内存里另有一份（同一进程内即使落点不可写，目标也不会丢）。
 */
const JOBS_MEM = new Map()

function jobsMemKey (root, jobId) {
  return `${String(root || '')}\u0000${String(jobId || '')}`
}

function jobsPathOf (root) {
  return join(String(root || ''), POOL_DIR, JOBS_FILE)
}

/** 读账本文件（不存在/坏了都按空账本；账本不该阻断检索）。 */
function readJobsFile (root) {
  const path = jobsPathOf(root)
  try {
    if (!existsSync(path)) return {}
    const data = JSON.parse(readFileSync(path, 'utf8'))
    const jobs = data && typeof data === 'object' && !Array.isArray(data) ? (data.任务 || data.jobs) : null
    return jobs && typeof jobs === 'object' && !Array.isArray(jobs) ? jobs : {}
  } catch {
    return {}
  }
}

/**
 * 记一条任务的目标（提交时调用）。内存必写；文件**尽力**写（失败不报错、不影响提交）。
 *
 * @returns {{saved:boolean, path:string}}
 */
export function rememberResearchJob (root, jobId, meta) {
  const id = String(jobId || '').trim()
  if (!id) return { saved: false, path: jobsPathOf(root) }
  const record = { ...(meta && typeof meta === 'object' ? meta : {}), 记录时间: new Date().toISOString() }
  JOBS_MEM.set(jobsMemKey(root, id), record)
  const path = jobsPathOf(root)
  try {
    const jobs = readJobsFile(root)
    jobs[id] = record
    const ids = Object.keys(jobs)
    // 只留最近 JOBS_MAX 条（按记录时间倒序，缺时间的当最老）
    if (ids.length > JOBS_MAX) {
      ids.sort((a, b) => String(jobs[b].记录时间 || '').localeCompare(String(jobs[a].记录时间 || '')))
      for (const old of ids.slice(JOBS_MAX)) delete jobs[old]
    }
    mkdirSync(join(String(root || ''), POOL_DIR), { recursive: true })
    writeFileSync(path, JSON.stringify({ 版本: 1, 任务: jobs }, null, 2) + '\n', 'utf8')
    return { saved: true, path }
  } catch {
    // 落点不可写（只读环境／沙箱）：账本留在内存里，本进程内查目标照样准。
    return { saved: false, path }
  }
}

/**
 * 查一条任务的目标记录。内存优先，其次读账本文件；都没有 → 空对象（默认 100 条）。
 */
export function jobMetaOf (root, jobId) {
  const id = String(jobId || '').trim()
  if (!id) return {}
  const cached = JOBS_MEM.get(jobsMemKey(root, id))
  if (cached) return cached
  const jobs = readJobsFile(root)
  const rec = jobs[id]
  if (rec && typeof rec === 'object') {
    JOBS_MEM.set(jobsMemKey(root, id), rec)
    return rec
  }
  return {}
}

/** 单测用：清掉内存里的账本缓存（不透出任何生产行为）。 */
export function __clearJobMetaForTests () {
  JOBS_MEM.clear()
}
