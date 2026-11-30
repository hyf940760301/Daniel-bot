/**
 * 红人检索的两条任务式通道 · **纯逻辑**（无 I/O、无网络、无子进程，单测直接引用）。
 *
 * 为什么要单独一个模块：
 *   · **阶段映射只能有一处**。上游 `discovery.getSearchJob` 的 `status` 是英文枚举
 *     （`queued／running／enriching／done／failed` 一类），前端左栏与工具返回必须同样五档；
 *     两处各写一份必然漂移，所以统一在这里映射成「排队中／检索中／富化中／完成／失败」。
 *   · **两段式的计划账本要能被单测直接验**（不存在的 planId／过期的 planId 必须被拒），
 *     而它只是内存里的一张表，没有理由绑在工具闭包里。
 *
 * 通道选择口径（语料与工具描述用同一句话）：**有品牌 → deep；无品牌／自由描述 → open**。
 */
import { createHash } from 'node:crypto'

/** 计划有效期：与写操作两段式保持一致（5 分钟）。过期后必须重新出计划。 */
export const PLAN_TTL_MS = 5 * 60 * 1000

/** 五档阶段（顺序固定：前端左栏按这个顺序画进度，不做第二种排序）。 */
export const RESEARCH_STAGES = Object.freeze(['排队中', '检索中', '富化中', '完成', '失败'])

/**
 * 上游 status → 五档阶段。**大小写／首尾空白不敏感**；未知状态按「检索中」显示并保留原文，
 * 不假装认识它（也不擅自判失败：判失败要有服务端的 failed/error 才算数）。
 */
const STAGE_OF_STATUS = new Map([
  ['queued', '排队中'], ['pending', '排队中'], ['created', '排队中'], ['waiting', '排队中'],
  ['scheduled', '排队中'], ['not_started', '排队中'], ['notstarted', '排队中'], ['idle', '排队中'],
  ['running', '检索中'], ['searching', '检索中'], ['processing', '检索中'], ['in_progress', '检索中'],
  ['inprogress', '检索中'], ['executing', '检索中'], ['started', '检索中'], ['started_search', '检索中'],
  ['enriching', '富化中'], ['enrich', '富化中'], ['enrichment', '富化中'],
  ['done', '完成'], ['completed', '完成'], ['completed_with_warnings', '完成'], ['success', '完成'],
  ['succeeded', '完成'], ['finished', '完成'],
  ['failed', '失败'], ['error', '失败'], ['cancelled', '失败'], ['canceled', '失败'],
  ['timeout', '失败'], ['aborted', '失败'], ['rejected', '失败'],
])

/** 终态（不再变化的阶段）：前端据此停止轮询。 */
export const TERMINAL_STAGES = Object.freeze(['完成', '失败'])

/**
 * 上游状态 → 五档阶段。
 * @param {unknown} status 服务端原始状态
 * @param {{percent?: number}} [opts] 已知进度（0–100）；完成态一律补成 100
 * @returns {{阶段: string, 阶段序号: number, 状态原文: string, 已识别: boolean, 终态: boolean, 进度百分比?: number}}
 */
export function mapResearchStage(status, opts = {}) {
  const raw = status === null || status === undefined ? '' : String(status).trim()
  const key = raw.toLowerCase()
  // 空状态＝任务刚建、还没回读到状态 → 排队中；非空但没见过的 → 检索中（并保留原文供排查）
  const stage = raw === '' ? '排队中' : (STAGE_OF_STATUS.get(key) ?? '检索中')
  const out = {
    阶段: stage,
    阶段序号: RESEARCH_STAGES.indexOf(stage) + 1,
    状态原文: raw || '（服务端尚未给出状态）',
    已识别: raw === '' ? true : STAGE_OF_STATUS.has(key),
    终态: TERMINAL_STAGES.includes(stage),
  }
  const pct = Number(opts.percent)
  if (Number.isFinite(pct)) out.进度百分比 = Math.max(0, Math.min(100, Math.round(pct)))
  else if (stage === '完成') out.进度百分比 = 100
  return out
}

/** 计划账本（planId → 计划）。工具闭包里只放一张；单测可以直接 new 一张来验拒绝路径。 */
export function newPlanStore() {
  return new Map()
}

function digestOf(kind, args) {
  return createHash('sha256')
    .update(`${kind}|${JSON.stringify(args ?? {})}`)
    .digest('hex')
    .slice(0, 20)
}

/**
 * 登记一份**待确认**的计划（deep 通道第一步）。这一步不提交任何东西。
 * @returns {{planId: string, 过期秒数: number, createdAt: number}}
 */
export function addPlan(store, { kind, brand, query, limit, now = Date.now(), ttlMs = PLAN_TTL_MS, ...extra }) {
  const planId = digestOf(kind, { brand, query, limit, now, salt: Math.random() })
  // `...extra` 只用来让两条通道各自多带自己的字段（open 的 topic／filters），
  // **不参与 planId 摘要**：摘要口径保持不变，deep 的计划账本形状不变。
  store.set(planId, { kind, brand, query, limit, createdAt: now, ttlMs, used: false, ...extra })
  return { planId, 过期秒数: Math.round(ttlMs / 1000), createdAt: now }
}

/**
 * 取用一份计划（两段式第二步）。四条拒绝路径都必须给出**可执行**的错误语义：
 *   usage（没给编号）／unknown_plan（编号不存在）／wrong_channel（拿错通道的计划）／
 *   plan_used（已执行过一次）／plan_expired（超过有效期）。
 * 校验通过即标记 used（一次确认只对一次执行有效），并返回计划本身。
 *
 * `toolName` 与 `expectKind` 都是可选参数：不传时行为与改造前逐字一致（deep 通道不受影响）。
 */
export function claimPlan(store, planId, { now = Date.now(), expectKind = null, toolName = 'daniel_deep_research' } = {}) {
  const id = String(planId ?? '').trim()
  if (!id) {
    return { ok: false, error: { kind: 'usage', message: `planId 必填：先用 ${toolName} 出计划。` } }
  }
  const rec = store.get(id)
  if (!rec) {
    return { ok: false, error: { kind: 'unknown_plan', message: `planId 不存在（可能写错了，或计划从未生成）。请重新 ${toolName}。` } }
  }
  if (expectKind && rec.kind !== expectKind) {
    return {
      ok: false,
      error: {
        kind: 'wrong_channel',
        message: `这份计划属于「${rec.kind === 'deep' ? '品牌深度研究' : 'AI 开放研究'}」，不能在当前通道执行。请重新 ${toolName} 出计划。`,
      },
    }
  }
  if (rec.used) {
    return { ok: false, error: { kind: 'plan_used', message: `这份计划已经提交过一次（一次确认只对一次执行有效）。请重新 ${toolName}。` } }
  }
  if (now - rec.createdAt > (rec.ttlMs ?? PLAN_TTL_MS)) {
    store.delete(id)
    return { ok: false, error: { kind: 'plan_expired', message: `这份计划已过期（有效期 5 分钟）。请重新 ${toolName} 出计划并请用户确认。` } }
  }
  rec.used = true
  return { ok: true, plan: rec }
}

/** 「自动选了哪些默认项」的业务视图：每项都必须是「项／取值／依据」三件套，缺一不编。 */
export function openDefaultsView(defaults) {
  const items = Array.isArray(defaults) ? defaults : []
  return items.map((d) => ({
    项: String((d && d['项']) || '未命名项'),
    取值: String((d && d['取值'] !== undefined && d['取值'] !== null && d['取值'] !== '') ? d['取值'] : '（未取到）'),
    依据: String((d && d['依据']) || '（未说明）'),
  }))
}

/**
 * open 通道计划里的**参数分栏**：已明确的 vs 缺失／推断的。
 *
 * 为什么要分栏（2026-11-08 用户要求）：把"用户明确给了"和"系统准备推断"混在一张表里，
 * 用户就无法判断"我到底确认了什么"。这里只做分栏与文案，**不做任何取数**：
 *   · 已明确：用户原话里给了的（主题／品牌／国家／订阅数下限）；
 *   · 缺失：没给、提交时会采用默认值的（每项都写"怎么补"）；
 *   · 推断：提交时才由服务端扩写决定的（场景／内容风格／受众），**绝不写进已明确**。
 */
export function openPlanParams({ topic, brand, country, minSubscribers }) {
  const known = [{
    项: '主题／检索式',
    取值: String(topic ?? ''),
    依据: '用户原话（本次计划绑定这个值，提交时不可改）',
  }]
  if (brand) known.push({ 项: '品牌上下文', 取值: String(brand), 依据: '按入参' })
  if (country) known.push({ 项: '国家', 取值: String(country), 依据: '按入参' })
  if (minSubscribers !== undefined && minSubscribers !== null && minSubscribers !== '') {
    known.push({ 项: '订阅数下限', 取值: String(minSubscribers), 依据: '按入参' })
  }

  const missing = []
  if (!brand) {
    missing.push({
      项: '品牌上下文', 状态: '缺失', 取值: '未指定（不会套用任何默认品牌，需要先给品牌）',
      怎么补: '要用别的品牌，在 brand 参数里给品牌名或品牌编号（它只影响竞品/品类上下文，不改主题）。',
    })
  }
  if (!country) {
    missing.push({
      项: '国家', 状态: '缺失', 取值: '不限',
      怎么补: '只想看某个市场，在 country 里给国家代码（如 US；多个用英文逗号分开）。',
    })
  }
  if (minSubscribers === undefined || minSubscribers === null || minSubscribers === '') {
    missing.push({
      项: '订阅数下限', 状态: '缺失', 取值: '不限',
      怎么补: '想排除小号，在 minSubscribers 里给数字（如 10000）；不给则不设下限。',
    })
  }

  // 三项都是**提交时才确定**的推断值：计划阶段不预取（避免"计划里写了一套、提交时又变一套"）
  const inferred = [
    { 项: '场景', 状态: '推断', 取值: '提交时按主题自动扩写（本计划不预取）',
      怎么补: '想固定场景，请直接在 topic 里写清（例如"商务会议场景"）。' },
    { 项: '内容风格', 状态: '推断', 取值: '提交时按主题自动扩写（本计划不预取）',
      怎么补: '想固定风格，请在 topic 里写清（例如"上手评测风格"）。' },
    { 项: '受众', 状态: '推断', 取值: '提交时按主题自动扩写（本计划不预取）',
      怎么补: '想固定受众，请在 topic 里写清（例如"面向商务旅客"）。' },
  ]
  return { 已明确的参数: known, 缺失或推断的参数: [...missing, ...inferred] }
}

/**
 * open 通道的预估三件套。**只给口径与依据，不编数字**：
 * 条数在提交前无法确定（服务端按检索式实算），时长由服务端排队决定，消耗是确定的
 * （建 1 条任务 ＋ 执行 1 次 ＋ 写 1 条检索记录）。三块都带「依据」，方便用户复核。
 */
export function openPlanEstimate() {
  return {
    条数: {
      预估值: '提交前无法确定（不承诺条数）',
      依据: '服务端按检索式实算；提交后可在任务状态里看到命中总数',
    },
    时长: {
      预估值: '分钟级（排队＋检索＋富化，具体由服务端定）',
      依据: '本通道提交后立即返回任务编号、不阻塞等待；进度用 daniel_research_status 查',
    },
    消耗: {
      预估值: '创建 1 条检索任务 ＋ 执行 1 次；写 1 条检索记录；占用每月检索额度 1 次（账号无上限时不消耗）',
      依据: '与本通道的实际提交序列一致（建任务 → 执行）',
    },
  }
}

/** 排序口径 → 业务说法（与 worker 的三个 sortBy 一一对应，不多编）。 */
const SORT_LABEL = Object.freeze(Object.assign(Object.create(null), {
  subscribers: '订阅数（默认，服务端序）',
  avgViews: '均播',
  engagement: '互动率',
}))

/** 只要**自有**键（`d.sortBy` 是外部数据：`constructor`／`__proto__` 不能当真）。 */
const sortLabelOf = (v) => (v !== null && v !== undefined && SORT_LABEL[v] !== undefined ? String(SORT_LABEL[v]) : null)

/**
 * 一条任务状态的业务视图（工具返回与前端左栏共用同一份字段名）。
 *
 * 分页：worker 只回**一页**结果（默认 50 条、上限 200、按 `sortBy` 对全量排序后再切页），
 * 这里把 `offset／limit／resultCount／totalResults／hasMore／sortBy` 原样透传，
 * 并给出中文业务说法。**不要在这里自己截断或重排**：分页与排序只有 worker 一处。
 * 旧字段 `resultsTruncated` 仍保留（值等于 hasMore），老调用方不会因为改名而失效。
 */
export function researchStatusView(data) {
  const d = data && typeof data === 'object' ? data : {}
  const total = Number.isFinite(Number(d.progressTotal)) ? Number(d.progressTotal) : undefined
  const done = Number.isFinite(Number(d.progressCompleted)) ? Number(d.progressCompleted) : undefined
  const pct = Number.isFinite(Number(d.progressPercent))
    ? Number(d.progressPercent)
    : (total && total > 0 && done !== undefined ? Math.round((done * 100) / total) : undefined)
  const stage = mapResearchStage(d.status, { percent: pct })
  const rows = Array.isArray(d.results) ? d.results : []

  // 分页字段：worker 没给（老版本）时按"这一页就是全部"兜底，不编造还有更多。
  const offset = Number.isFinite(Number(d.offset)) ? Math.max(0, Number(d.offset)) : 0
  const limit = Number.isFinite(Number(d.limit)) && Number(d.limit) > 0 ? Number(d.limit) : rows.length
  const resultCount = Number.isFinite(Number(d.resultCount)) ? Number(d.resultCount) : rows.length
  const totalResults = Number.isFinite(Number(d.totalResults)) ? Number(d.totalResults) : rows.length
  const hasMore = d.hasMore === true || (d.hasMore === undefined && d.resultsTruncated === true)
  const sortBy = sortLabelOf(d.sortBy) ? String(d.sortBy) : 'subscribers'

  const out = {
    任务编号: d.jobId ? String(d.jobId) : '（未取到）',
    ...stage,
    已完成条数: done ?? rows.length,
    // 候选条数＝本次可用于挑选的候选总数（分页后不再等于本页条数）
    候选条数: totalResults,
    结果摘要: rows.map((r) => ({
      红人: String((r && r['红人']) || '（未命名频道）'),
      订阅数: r && r['订阅数'] !== undefined && r['订阅数'] !== null ? r['订阅数'] : '未取到',
      国家: r && r['国家'] ? String(r['国家']) : '未取到',
      均播: r && r['均播'] !== undefined && r['均播'] !== null ? r['均播'] : '未取到',
      互动率: r && r['互动率'] !== undefined && r['互动率'] !== null ? r['互动率'] : '未取到',
      品类: r && r['品类'] ? String(r['品类']) : '未取到',
    })),
    // 分页元数据：中文业务说法 ＋ 原样透传（调用方要接着翻页时直接用英文键）
    起始位置: offset,
    每页条数: limit,
    本页条数: resultCount,
    结果总数: totalResults,
    还有更多: hasMore,
    // 与 SEO 明细分页同一套字段名，模型不用记两套口径
    总行数: totalResults,
    总条数: totalResults,
    本页行数: resultCount,
    已截断: hasMore ? '是' : '否',
    已返回: resultCount,
    排序方式: sortLabelOf(sortBy),
    offset,
    limit,
    resultCount,
    totalResults,
    hasMore,
    sortBy,
    resultsTruncated: hasMore,
    ...(hasMore ? {
      结果已截断: true,
      '下一页 offset': offset + resultCount,
      取下一批的参数: { offset: offset + resultCount, limit },
    } : {}),
    分页说明: hasMore
      ? `已截断：是；已返回 ${resultCount} 条；结果总数 ${totalResults} 条；取下一批：offset=${offset + resultCount}，limit=${limit}`
      : `未截断：已返回全部 ${resultCount} 条（结果总数 ${totalResults} 条）`,
    分页: {
      offset,
      limit,
      总行数: totalResults,
      本页行数: resultCount,
      还有更多: hasMore,
      ...(hasMore ? { '下一页 offset': offset + resultCount } : {}),
    },
  }
  if (total !== undefined) out.总数 = total
  if (Number.isFinite(Number(d.foundCount))) out.命中总数 = Number(d.foundCount)
  if (d.errorMessage) out.失败原因 = String(d.errorMessage).slice(0, 300)
  // 关键词全量返回（旧版 slice(0,40) 是静默截断；关键词是检索条件，漏一个就等于换了一次检索）
  if (Array.isArray(d.keywords) && d.keywords.length) out.检索关键词 = d.keywords.map(String)
  return out
}

/* ── 目标条数与补搜建议（2026-11-22）─────────────────────────────
 *
 * 为什么要"目标条数"：检索一次只回一页、不够也不会自动补，模型就把第一页当全部。
 * 现在每条任务在提交时记一个目标（默认 100，上限 500），状态／翻页都回
 * 「目标条数 / 已取回 / 还差多少」；**还差 > 0 且任务已完成**时给一条**下一轮**建议
 * （换哪组词、放宽哪条门槛、可直接执行的参数）。
 *
 * 边界：这里只**建议**，绝不自动再提交 —— 一轮补不齐就由模型带着建议再出一轮计划，
 * 仍然走 plan → 人确认 → commit。否则模型会在一次对话里无限重搜、额度与时间都不可控。
 */

/** 目标条数默认值。 */
export const TARGET_DEFAULT = 100
/** 目标条数上限（超过按上限算，并明确告知被夹紧）。 */
export const TARGET_MAX = 500

/**
 * 入参 `targetCount` 归一。不传＝默认 100；非正整数 → usage 错误；超过 500 → 夹到 500 并说明。
 *
 * @returns {{ok:true, targetCount:number, 说明?:string}|{ok:false, message:string}}
 */
export function normalizeTargetCount (raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, targetCount: TARGET_DEFAULT }
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) {
    return { ok: false, message: `targetCount 必须是正整数（默认 ${TARGET_DEFAULT}，上限 ${TARGET_MAX}）；这次没有出计划、也没有提交。` }
  }
  const target = Math.floor(n)
  if (target <= 0) {
    return { ok: false, message: `targetCount 必须是正整数（默认 ${TARGET_DEFAULT}，上限 ${TARGET_MAX}）；这次没有出计划、也没有提交。` }
  }
  if (target > TARGET_MAX) {
    return {
      ok: true,
      targetCount: TARGET_MAX,
      说明: `目标条数按上限 ${TARGET_MAX} 计（你填的是 ${target}；单次最多按 ${TARGET_MAX} 人备货）。`,
    }
  }
  return { ok: true, targetCount: target, ...(n !== target ? { 说明: `目标条数按整数 ${target} 计（你填的是 ${n}）。` } : {}) }
}

/**
 * 「目标条数 / 已取回 / 还差多少」三件套。已取回＝这条任务实际返回的候选数；
 * 不够就是不够，不把"还没取完的页"算成已取回，也不把差多少写成 0。
 */
export function targetProgressView ({ targetCount, retrieved } = {}) {
  const t = Number(targetCount)
  const target = Number.isFinite(t) && t > 0 ? Math.floor(t) : TARGET_DEFAULT
  const r = Number(retrieved)
  const got = Number.isFinite(r) && r > 0 ? Math.floor(r) : 0
  const gap = Math.max(0, target - got)
  return { 目标条数: target, 已取回: got, 还差多少: gap, 是否达标: gap === 0 }
}

/** 检索式里已经有的限定词，就不重复加（避免出现 review review）。 */
const HAS_REVIEW = /(review|hands[- ]?on|评测|测评|上手)/i
const HAS_UNBOX = /(unbox|开箱)/i
const HAS_BEST = /(best|top\s*\d*|推荐|榜单)/i

/** 数字 → 千分位（建议里给人看；不依赖 locale）。 */
function fmt (n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return String(n)
  return String(Math.floor(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** 市场代码归一一组（去空、去重、大写）。 */
function codesOf (country) {
  const list = Array.isArray(country) ? country : String(country === null || country === undefined ? '' : country).split(',')
  const out = []
  for (const item of list) {
    const s = String(item || '').trim().toUpperCase()
    if (s && !out.includes(s)) out.push(s)
  }
  return out
}

/**
 * 下一轮补搜建议（**只给一轮**，可直接拿去出计划）。
 *
 * 给出三样东西，缺一不可：
 *   ① `换词`：原检索式 → 建议检索式（带 1–2 个备选），并说明为什么这么换；
 *   ② `放宽`：逐条列出"哪一项、现在多少、建议多少"，只列**这次真的设了**的门槛；
 *   ③ `参数`：可直接传给出计划工具的完整参数（deep 用 query／min_subscribers，open 用 topic／minSubscribers）。
 *
 * 没有任何可执行信息时（连检索式都没有）返回 null —— 不拿空话凑一条建议。
 */
export function refillSuggestion ({
  channel, brand, query, country, minSubscribers, maxSubscribers, targetCount, retrieved,
} = {}) {
  const q = String(query === null || query === undefined ? '' : query).trim()
  if (!q) return null

  const target = Number(targetCount) > 0 ? Math.floor(Number(targetCount)) : TARGET_DEFAULT
  const got = Number(retrieved) > 0 ? Math.floor(Number(retrieved)) : 0
  const gap = Math.max(0, target - got)
  const brandName = String(brand === null || brand === undefined ? '' : brand).trim()
  const useOpen = String(channel || '') === 'open' || !brandName
  const 工具 = useOpen ? 'daniel_open_research' : 'daniel_deep_research'

  /* ① 换词：按"品牌名 → 内容形式"的顺序补限定词；已有的不重复加。 */
  const variants = []
  if (brandName && !q.toLowerCase().includes(brandName.toLowerCase())) variants.push(`${brandName} ${q}`)
  if (!HAS_REVIEW.test(q)) variants.push(`${q} review`)
  if (!HAS_UNBOX.test(q)) variants.push(`${q} unboxing`)
  if (!HAS_BEST.test(q)) variants.push(`${q} best`)
  // 兜底再补一个内容形式：前面几个都已在检索式里时，至少还有一组能换（避免"建议式＝原式"）
  if (!/(short|shorts|短视频)/i.test(q)) variants.push(`${q} shorts`)
  const picked = variants.slice(0, 2)
  const nextQuery = picked[0] || q
  const 换词 = {
    原检索式: q,
    建议检索式: nextQuery,
    ...(picked.length > 1 ? { 备选检索式: picked.slice(1) } : {}),
    依据: picked.length
      ? (brandName && nextQuery.startsWith(brandName)
          ? '先用品牌名＋主题收窄到本品相关的内容，比只加"review"更容易命中目标人群'
          : '补一个用户真会搜的内容形式词，扩大命中面；不是把原词删掉重来')
      : '原检索式已含常见限定词（review／开箱／榜单），本轮不改词，靠放宽门槛扩量',
  }

  /* ② 放宽门槛：只列设过的；放宽幅度写清楚，方便用户判断要不要接受。 */
  const 放宽 = []
  let nextMin
  let nextMax
  let nextCountry
  const min = Number(minSubscribers)
  const max = Number(maxSubscribers)
  if (Number.isFinite(min) && min > 0) {
    if (min > 1000) {
      nextMin = Math.max(1000, Math.round((min / 2) / 500) * 500)
      放宽.push({ 项: '订阅数下限', 现在: fmt(min), 建议: fmt(nextMin), 理由: '订阅数下限砍半，先把"够得上但粉丝少"的那批放进来' })
    } else {
      nextMin = 0
      放宽.push({ 项: '订阅数下限', 现在: fmt(min), 建议: '不限', 理由: '下限已经很低，再砍没有意义；本轮放开下限' })
    }
  }
  if (Number.isFinite(max) && max > 0) {
    nextMax = Math.round((max * 1.5) / 1000) * 1000
    放宽.push({ 项: '订阅数上限', 现在: fmt(max), 建议: fmt(nextMax), 理由: '上限放宽一半，把头部那一档也纳入候选' })
  }
  const codes = codesOf(country)
  if (codes.length) {
    if (codes.length === 1) {
      const extra = ['CA', 'GB', 'AU'].filter((c) => !codes.includes(c)).slice(0, 2)
      nextCountry = [...codes, ...extra].join(',')
      放宽.push({ 项: '市场', 现在: codes.join('/'), 建议: nextCountry, 理由: '再加 1–2 个同语种市场，候选面立刻变大；不合适再收回来' })
    } else {
      nextCountry = ''
      放宽.push({ 项: '市场', 现在: codes.join('/'), 建议: '不限', 理由: '已经限了多个市场，本轮直接放开市场，先看总量' })
    }
  }

  /* ③ 可直接执行的参数：与出计划工具的入参同名，不用模型再翻译。 */
  const 参数 = {}
  if (useOpen) {
    参数.topic = nextQuery
    if (brandName) 参数.brand = brandName
    if (nextCountry) 参数.country = nextCountry
    if (nextMin !== undefined) 参数.minSubscribers = nextMin
  } else {
    参数.brand = brandName
    参数.query = nextQuery
    if (nextCountry) 参数.country = nextCountry
    if (nextMin !== undefined) 参数.min_subscribers = nextMin
    if (nextMax !== undefined) 参数.max_subscribers = nextMax
  }
  参数.targetCount = target

  return {
    轮次: '下一轮（只建议这一轮；插件不会自动重搜）',
    工具,
    参数,
    为什么: `这次只取回 ${fmt(got)} 人，离目标 ${fmt(target)} 人还差 ${fmt(gap)} 人`,
    换词,
    放宽,
    说明: 放宽.length
      ? '换词＋放宽同时做：先补内容形式词扩面，再松开最窄的那条门槛；两项都会实打实改掉下一轮的检索条件。'
      : '这次没设国家／订阅数门槛，没有可放宽的；下一轮靠换词扩量。若仍不够，把目标条数下调（例如 50）比硬凑更省时间。',
    提醒: '这只是下一轮的参数建议：照样先出计划、等用户确认后再提交；补不齐就再来一轮，不会自己循环。',
  }
}
