/**
 * 批量筛人（`daniel_kol_screen`）· **纯逻辑 ＋ 注入式取数**（单测可完全不联网）。
 *
 * 为什么要有这一层：实测一轮 24 人逐个查档案、整轮 636K token，还开了子代理——
 * 成本不在"判断"而在"逐人往返"。这里把判断收敛成一个纯函数：同一份档案数据
 * （与 `daniel_kol_profile` 完全同源，走 `kolFullView`）进来，逐人逐条规则出结论。
 *
 * 三条硬纪律：
 *   ① **缺数据不许当通过**：规则要用的字段没取到，就判「没过·缺数据」并计入汇总；
 *      输出字段写「未取到」，**绝不补 0**（0 是"有数据且等于 0"，不是"没取到"）。
 *   ② **单个人失败不影响其余**：一个人取数失败只标他自己，其余照常判。
 *   ③ **并发有上限、整体有超时**：上限 6、整体 120s；超时的人标「取数失败」，不拖住整批。
 *
 * 判据只来自入参 `rules`（业务给什么筛什么），这里不额外加门槛、不替用户做取舍。
 */
import { kolFullView } from './normalize.js'

/** 并发上限（固定 6：再高对上游不礼貌，也没有必要）。 */
export const SCREEN_CONCURRENCY = 6
/** 整批超时（120 秒）：超过就收口，已判完的照常出结果。 */
export const SCREEN_TIMEOUT_MS = 120 * 1000
/** 单批最多多少人（超过请分两批，避免一次调用又变成长任务）。 */
export const SCREEN_MAX_HANDLES = 30
/** 缺数据时的统一文字（**不是 0**）。 */
export const MISSING_TEXT = '未取到'

/** 支持哪些规则（键名是契约；顺序即呈现顺序）。 */
export const RULE_KEYS = Object.freeze([
  'minSubscribers', 'maxSubscribers', 'countries',
  'minAvgViewsLong', 'minAvgViewsShort',
  'excludeAudienceTop1', 'minMaleShare',
])

/** 规则键 → 业务叫法（汇总里的「各条淘汰人数」用它当键）。 */
const RULE_LABELS = Object.freeze({
  minSubscribers: '订阅数',
  maxSubscribers: '订阅数',
  countries: '市场',
  minAvgViewsLong: '长均播',
  minAvgViewsShort: '短均播',
  excludeAudienceTop1: '受众Top1',
  minMaleShare: '男性占比',
})

/** 国家中文名 → 代码（与 normalize.js 的 COUNTRY_CN 互为反向）。 */
const CN_TO_CODE = Object.freeze({
  美国: 'US', 加拿大: 'CA', 英国: 'GB', 德国: 'DE', 法国: 'FR', 日本: 'JP',
  澳大利亚: 'AU', 韩国: 'KR', 意大利: 'IT', 西班牙: 'ES', 荷兰: 'NL', 巴西: 'BR', 印度: 'IN',
})

/** 纯数字才收（布尔、空串、NaN、Infinity 都不算数）。 */
function numOf (v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null
  if (typeof v === 'string' && v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 千分位（固定写法，不依赖本机 locale）。 */
export function fmtNum (n) {
  const x = numOf(n)
  if (x === null) return ''
  const neg = x < 0
  const [i, d] = String(Math.abs(x)).split('.')
  const body = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${neg ? '-' : ''}${body}${d ? '.' + d : ''}`
}

/** 国家/市场 → 代码（认代码、也认中文名；认不出来就返回 null，不猜）。 */
export function countryCodeOf (v) {
  const s = String(v === null || v === undefined ? '' : v).trim()
  if (!s) return null
  if (CN_TO_CODE[s]) return CN_TO_CODE[s]
  const up = s.toUpperCase()
  if (/^[A-Z]{2}$/.test(up)) return up === 'UK' ? 'GB' : up
  return null
}

/** 性别占比 → 0–1 比率（档案里是 `"62.0%"`；也容忍 0–1 或 0–100 的数字）。 */
export function maleShareOf (v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null
    return v > 1 ? v / 100 : v
  }
  const s = String(v === null || v === undefined ? '' : v).trim()
  if (!s) return null
  const m = /^(-?\d+(?:\.\d+)?)\s*%$/.exec(s)
  if (m) return Number(m[1]) / 100
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return n > 1 ? n / 100 : n
}

/** 百分比展示：0.6 → `60%`；0.625 → `62.5%`。 */
function pctText (ratio, digits = 1) {
  const n = numOf(ratio)
  if (n === null) return ''
  const p = Number((n * 100).toFixed(digits))
  return `${p}%`
}

/**
 * 校验并归一入参 `rules`。
 * 只认 7 个键；给了但类型/范围不对 → 明确报错（**不静默忽略**，否则用户以为筛了）。
 *
 * @returns {{ok:true, rules:object}|{ok:false, message:string}}
 */
export function normalizeRules (raw) {
  if (raw === null || raw === undefined) return { ok: true, rules: {} }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'rules 必须是一个对象（例如 {"minSubscribers":10000,"countries":["US"]}）；这次没有取数、也没有筛人。' }
  }
  const out = {}
  for (const key of Object.keys(raw)) {
    const val = raw[key]
    if (val === null || val === undefined) continue
    if (!RULE_KEYS.includes(key)) {
      return { ok: false, message: `不认识的筛选条件「${key}」。可用的只有：订阅数上下限、市场、长/短视频均播下限、排除受众 Top1、男性占比下限。这次没有取数、也没有筛人。` }
    }
    if (key === 'minSubscribers' || key === 'maxSubscribers' || key === 'minAvgViewsLong' || key === 'minAvgViewsShort') {
      const n = numOf(val)
      if (n === null || n < 0) return { ok: false, message: `「${key}」必须是不小于 0 的数字。这次没有取数、也没有筛人。` }
      out[key] = n
      continue
    }
    if (key === 'minMaleShare') {
      const n = numOf(val)
      if (n === null || n < 0 || n > 1) {
        return { ok: false, message: '「minMaleShare」是 0–1 的小数（例如 0.6 表示男性占 60%）。这次没有取数、也没有筛人。' }
      }
      out[key] = n
      continue
    }
    // countries / excludeAudienceTop1：字符串数组
    const list = Array.isArray(val) ? val : [val]
    const codes = []
    for (const item of list) {
      const code = countryCodeOf(item)
      if (!code) {
        return { ok: false, message: `「${key}」里的「${String(item)}」认不出是哪个市场（用 US/CA/GB 这类两位代码，或美国/加拿大/英国这样的名字）。这次没有取数、也没有筛人。` }
      }
      if (!codes.includes(code)) codes.push(code)
    }
    if (!codes.length) continue
    out[key] = codes
  }

  const min = out.minSubscribers
  const max = out.maxSubscribers
  if (min !== undefined && max !== undefined && min > max) {
    return { ok: false, message: `订阅数下限（${fmtNum(min)}）比上限（${fmtNum(max)}）还大，这条规则筛不出人。这次没有取数、也没有筛人。` }
  }
  return { ok: true, rules: out }
}

/**
 * 规则 → 给人看的「规则」块（业务语言；没设的项不出现）。
 */
export function rulesView (rules) {
  const r = rules || {}
  const out = {}
  const lo = numOf(r.minSubscribers)
  const hi = numOf(r.maxSubscribers)
  if (lo !== null && hi !== null) out['订阅数'] = `${fmtNum(lo)}–${fmtNum(hi)}`
  else if (lo !== null) out['订阅数'] = `≥ ${fmtNum(lo)}`
  else if (hi !== null) out['订阅数'] = `≤ ${fmtNum(hi)}`
  if (Array.isArray(r.countries) && r.countries.length) out['市场'] = r.countries.join('/')
  if (numOf(r.minAvgViewsLong) !== null) out['长视频均播下限'] = fmtNum(r.minAvgViewsLong)
  if (numOf(r.minAvgViewsShort) !== null) out['短视频均播下限'] = fmtNum(r.minAvgViewsShort)
  if (Array.isArray(r.excludeAudienceTop1) && r.excludeAudienceTop1.length) {
    out['排除受众Top1'] = r.excludeAudienceTop1.join('/')
  }
  if (numOf(r.minMaleShare) !== null) out['男性占比下限'] = pctText(r.minMaleShare)
  return out
}

/** 档案视图 → 筛人要用的事实（取不到的字段一律 null，**不写 0**）。 */
export function profileFactsOf (payload) {
  const view = kolFullView(payload) || {}
  const ch = view['频道'] || {}
  const perf = Array.isArray(view['表现_近28天']) ? view['表现_近28天'] : []
  const scope = (name) => {
    const row = perf.find((x) => x && x['范围'] === name)
    return row ? numOf(row['平均播放']) : null
  }
  const audience = view['受众'] || {}
  const gender = audience['性别'] || {}
  const regions = Array.isArray(audience['地区Top']) ? audience['地区Top'] : []
  const top1 = regions.length ? regions[0] : null

  return {
    subscribers: numOf(ch['订阅数']),
    countryDisplay: ch['国家'] ? String(ch['国家']) : null,
    countryCode: countryCodeOf(ch['国家']),
    avgViewsLong: scope('长视频'),
    avgViewsShort: scope('短视频'),
    maleShare: maleShareOf(gender['男性']),
    audienceTop1: top1 && top1['地区'] ? String(top1['地区']) : null,
    audienceTop1Code: top1 ? countryCodeOf(top1['地区']) : null,
    // 视图里带「未取到」的分块，说明是本次取数失败（可重试），不是平台没这个数
    missingBlocks: Array.isArray(view['未取到']) ? view['未取到'].map(String) : [],
  }
}

/**
 * 逐人判：过 / 没过 / 没过·缺数据 ＋ 卡在哪几条。
 *
 * @returns {{ok:boolean, 结论:string, 卡住:string[], blockedKeys:string[], missingKeys:string[]}}
 */
export function judgeFacts (facts, rules) {
  const f = facts || {}
  const r = rules || {}
  const 卡住 = []
  const blocked = []
  const missing = []
  const block = (key, text) => {
    if (!blocked.includes(key)) blocked.push(key)
    卡住.push(text)
  }
  const miss = (key, label) => {
    if (!missing.includes(label)) missing.push(label)
    卡住.push(`${label}${MISSING_TEXT}`)
  }

  /* 订阅数 */
  if (numOf(r.minSubscribers) !== null || numOf(r.maxSubscribers) !== null) {
    if (f.subscribers === null || f.subscribers === undefined) miss('minSubscribers', '订阅数')
    else if (numOf(r.minSubscribers) !== null && f.subscribers < numOf(r.minSubscribers)) {
      block('minSubscribers', `订阅数 ${fmtNum(f.subscribers)} < ${fmtNum(r.minSubscribers)}`)
    } else if (numOf(r.maxSubscribers) !== null && f.subscribers > numOf(r.maxSubscribers)) {
      block('maxSubscribers', `订阅数 ${fmtNum(f.subscribers)} > ${fmtNum(r.maxSubscribers)}`)
    }
  }

  /* 市场 */
  if (Array.isArray(r.countries) && r.countries.length) {
    if (!f.countryCode) miss('countries', '国家')
    else if (!r.countries.includes(f.countryCode)) {
      block('countries', `市场 ${f.countryDisplay || f.countryCode} 不在 ${r.countries.join('/')}`)
    }
  }

  /* 长视频均播 */
  if (numOf(r.minAvgViewsLong) !== null) {
    if (f.avgViewsLong === null || f.avgViewsLong === undefined) miss('minAvgViewsLong', '长均播')
    else if (f.avgViewsLong < numOf(r.minAvgViewsLong)) {
      block('minAvgViewsLong', `长均播 ${fmtNum(f.avgViewsLong)} < ${fmtNum(r.minAvgViewsLong)}`)
    }
  }

  /* 短视频均播 */
  if (numOf(r.minAvgViewsShort) !== null) {
    if (f.avgViewsShort === null || f.avgViewsShort === undefined) miss('minAvgViewsShort', '短均播')
    else if (f.avgViewsShort < numOf(r.minAvgViewsShort)) {
      block('minAvgViewsShort', `短均播 ${fmtNum(f.avgViewsShort)} < ${fmtNum(r.minAvgViewsShort)}`)
    }
  }

  /* 受众 Top1 排除 */
  if (Array.isArray(r.excludeAudienceTop1) && r.excludeAudienceTop1.length) {
    if (!f.audienceTop1Code) miss('excludeAudienceTop1', '受众Top1')
    else if (r.excludeAudienceTop1.includes(f.audienceTop1Code)) {
      block('excludeAudienceTop1', `受众 Top1 是 ${f.audienceTop1 || f.audienceTop1Code}（在排除名单里）`)
    }
  }

  /* 男性占比 */
  if (numOf(r.minMaleShare) !== null) {
    if (f.maleShare === null || f.maleShare === undefined) miss('minMaleShare', '男性占比')
    else if (f.maleShare < numOf(r.minMaleShare)) {
      block('minMaleShare', `男性占比 ${pctText(f.maleShare)} < ${pctText(r.minMaleShare)}`)
    }
  }

  /* 只要规则要用的字段没取到，就不许判过：结论统一「没过·缺数据」（即使同时卡了别的规则，
   * 也先归到缺数据——"没验全"与"验完被淘汰"是两件事，分开报才不会被误读成"筛过了"）。 */
  const 结论 = missing.length ? '没过·缺数据' : (blocked.length ? '没过' : '过')
  return { ok: 结论 === '过', 结论, 卡住, blockedKeys: blocked, missingKeys: missing }
}

/** 单个人一行的业务视图（字段缺失写「未取到」，不写 0/null）。 */
export function rowOf (handle, facts, judged) {
  const f = facts || {}
  return {
    红人: String(handle),
    订阅: f.subscribers === null || f.subscribers === undefined ? MISSING_TEXT : f.subscribers,
    国家: f.countryDisplay || MISSING_TEXT,
    长均播: f.avgViewsLong === null || f.avgViewsLong === undefined ? MISSING_TEXT : f.avgViewsLong,
    短均播: f.avgViewsShort === null || f.avgViewsShort === undefined ? MISSING_TEXT : f.avgViewsShort,
    男性占比: f.maleShare === null || f.maleShare === undefined ? MISSING_TEXT : pctText(f.maleShare),
    受众Top1: f.audienceTop1 || MISSING_TEXT,
    结论: judged.结论,
    卡住: judged.卡住,
  }
}

/** 取数失败的一行：只标这个人，不参与筛选、不计入通过。 */
export function failedRow (handle, reason) {
  return {
    红人: String(handle),
    订阅: MISSING_TEXT,
    国家: MISSING_TEXT,
    长均播: MISSING_TEXT,
    短均播: MISSING_TEXT,
    男性占比: MISSING_TEXT,
    受众Top1: MISSING_TEXT,
    结论: '取数失败',
    卡住: [reason ? String(reason) : '取数失败，这次没判这个人'],
  }
}

/** 给 Promise 加超时（超时后 reject；计时器一定清掉，不吊住事件循环）。 */
function withTimeout (promise, ms, message) {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms))
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/**
 * 批量筛人主函数。
 *
 * @param {object} opts
 * @param {string[]} opts.handles 1–30 个 handle（去空、去重）
 * @param {object} [opts.rules] 筛选条件（见 normalizeRules）
 * @param {(handle:string, budgetMs:number)=>Promise<object>} opts.fetchProfile 取一个人档案（返回 kol_profile 原始载荷）
 * @param {number} [opts.concurrency=6] 并发上限（夹在 1–6）
 * @param {number} [opts.timeoutMs=120000] 整批超时
 * @returns {Promise<object>}
 */
export async function screenKols ({
  handles,
  rules,
  fetchProfile,
  concurrency = SCREEN_CONCURRENCY,
  timeoutMs = SCREEN_TIMEOUT_MS,
} = {}) {
  const normalized = normalizeRules(rules)
  if (!normalized.ok) {
    return { ok: false, error: { kind: 'usage', message: normalized.message } }
  }
  const activeRules = normalized.rules

  if (!Array.isArray(handles)) {
    return { ok: false, error: { kind: 'usage', message: 'handles 必须是数组（1–30 个红人 handle）。这次没有取数、也没有筛人。' } }
  }
  const list = []
  for (const h of handles) {
    const s = String(h === null || h === undefined ? '' : h).trim()
    if (!s) continue
    if (!list.includes(s)) list.push(s)
  }
  if (!list.length) {
    return { ok: false, error: { kind: 'usage', message: 'handles 里没有有效 handle（不能为空）。这次没有取数、也没有筛人。' } }
  }
  if (list.length > SCREEN_MAX_HANDLES) {
    return {
      ok: false,
      error: {
        kind: 'usage',
        message: `一次最多筛 ${SCREEN_MAX_HANDLES} 个（这次 ${list.length} 个）：请分两批传，或先按订阅数/市场粗筛一轮。这次没有取数、也没有筛人。`,
      },
    }
  }
  if (typeof fetchProfile !== 'function') {
    return { ok: false, error: { kind: 'internal', message: '取数通道没有准备好，这次没有筛人。' } }
  }

  const started = Date.now()
  const deadline = started + Math.max(1, Number(timeoutMs) || SCREEN_TIMEOUT_MS)
  const limit = Math.max(1, Math.min(SCREEN_CONCURRENCY, Math.floor(Number(concurrency) || SCREEN_CONCURRENCY)))
  const results = new Array(list.length)
  let cursor = 0

  async function workerLoop () {
    for (;;) {
      const i = cursor
      cursor += 1
      if (i >= list.length) return
      const handle = list[i]
      const budget = deadline - Date.now()
      if (budget <= 0) {
        results[i] = { kind: 'failed', row: failedRow(handle, '整批超时，这个人没轮到取数') }
        continue
      }
      try {
        const payload = await withTimeout(
          Promise.resolve().then(() => fetchProfile(handle, budget)),
          budget,
          '整体超时',
        )
        const facts = profileFactsOf(payload)
        const judged = judgeFacts(facts, activeRules)
        results[i] = { kind: 'ok', facts, judged, row: rowOf(handle, facts, judged) }
      } catch {
        // 单个人失败只标他自己（不把技术报错讲给用户，也不影响其余人）
        results[i] = { kind: 'failed', row: failedRow(handle, '取数失败，这个人没参与筛选') }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, () => workerLoop()))

  const 逐个 = results.map((r) => r.row)
  const 各条淘汰人数 = {}
  for (const label of new Set(Object.values(RULE_LABELS))) {
    if (Object.entries(activeRules).some(([k, v]) => RULE_LABELS[k] === label && v !== undefined && !(Array.isArray(v) && !v.length))) {
      各条淘汰人数[label] = 0
    }
  }
  let pass = 0
  let rejected = 0
  let missing = 0
  let failed = 0
  for (const r of results) {
    if (r.kind === 'failed') { failed += 1; continue }
    const c = r.judged.结论
    if (c === '过') pass += 1
    else if (c === '没过') rejected += 1
    else missing += 1
    for (const key of r.judged.blockedKeys) {
      const label = RULE_LABELS[key] || key
      if (label in 各条淘汰人数) 各条淘汰人数[label] += 1
    }
  }

  const notes = ['数字来自 Daniel 红人档案（与详情抽屉同口径），缺数据不判过、也不补 0']
  if (!Object.keys(activeRules).length) notes.push('这次没设筛选规则，只取了数、没筛人')
  else notes.push('被筛＝按规则验完被淘汰；缺数据单独计（也不算通过）；各条淘汰按规则计，同一人可能卡多条')
  if (missing > 0) notes.push(`缺数据 ${missing} 人（结论标「没过·缺数据」，不计入通过、也不计入被筛；即使同时卡了别的规则也先记缺数据）`)
  if (failed > 0) notes.push(`取数失败 ${failed} 人（只影响他自己，其余照常判）`)
  notes.push(`用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`)

  return {
    ok: true,
    规则: rulesView(activeRules),
    逐个,
    汇总: {
      总数: list.length,
      通过: pass,
      被筛: rejected,
      缺数据: missing,
      取数失败: failed,
      各条淘汰人数: Object.keys(各条淘汰人数).length ? 各条淘汰人数 : {},
    },
    说明: notes.join('；'),
  }
}
