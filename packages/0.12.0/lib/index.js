import { registerCapabilityCatalog } from './layers/capabilities.js'
import { KOL_ROUTING_SECTION } from './layers/routing.js'
export { KOL_ROUTING_SECTION }
import path from 'node:path'
import { attachLangfuse } from './langfuse.js'
/**
 * daniel-dsh-plugin —— Daniel Bot 的**第三种分发形态：DSH 插件**（自包含）。
 *
 * 三种形态共用同一份能力，互不影响：
 *   · CLI 形态：本机 `daniel` 命令（入口进 PATH）
 *   · MCP 形态：MCP 服务器（宿主按 MCP 配置拉起）
 *   · 插件形态（本包）：在 DSH 进程内注册 `daniel_*` 工具；
 *     **能力随包内嵌**（vendor/ 下就是 Daniel 交付包本体：程序 ＋ 8 束语料 ＋ 工序契约 ＋ 运行期能力模块），
 *     因此「只装这个插件包」= 装到了完整能力（读 ＋ 写 ＋ 出件），不需要本机另外装 CLI。
 *
 * 写操作采用**两段式**（与 CLI 的四道闸同源，闸门不在插件里重写）：
 *   daniel_write_plan   → 干跑（等价 CLI 不带 --confirm）：返回执行计划／影响范围／将被改动的对象 ＋ planId
 *   daniel_write_commit → 凭 planId 执行（等价 CLI 带 --confirm）：三条硬约束见 commit 实现
 *
 * @module daniel-dsh-plugin
 */
import { loadDep } from './deps.js'
import { brandView, brandList, skillsList, channelView, kolFullView, planView, renameAndScrub, ANSWER_POLICY } from './normalize.js'
import { finalizeOutput, TRACE_MODES, TRACE_DEFAULT_MODE, TRACE_TOOLS, assertTrace, buildTraceSections } from './trace.js'
import { CLARIFY_TOPICS, TOOL_COMMAND, runClarify } from './clarify.js'
import { KOL_NODES, locateNode, planNodes, cpmOf, judgeCpm, budgetOf, dailyOf, gapsOf, writeIntentOf, failureText, ownershipStats, foldNodeId, quoteAdvice } from './kol-guide.js'
import { classifyQuestion, QUESTION_TYPES } from './question-type.js'
import { routeCapability, planExecution } from './capability-router.js'
import { baseOf } from './values.js'
import { panoramaCompact, detectStage, stageOptions, CALL_HINTS } from './mentor.js'
import { routeSmart } from './route-service.js'
import { boardPayload } from './board-payload.js'
import { buildPlan, loadEdges, closure, layerize } from './planner.js'
import { planWithProgress, statePath } from './progress.js'
import { openState, createTask, setNodeStatus, getNodeStatuses, NODE_STATUSES } from './state.js'
import { loadDict } from './router.js'
import { briefOf, allBrief, getSop } from './sop.js'
import { backingOf, modulesIndex, rawOf } from './modules.js'
import { briefCard, thresholdCardOf, loadCpmCards, judgeKolProfile, cpmDispositionOf, cpmMethodOf } from './cards.js'
import { addPlan, claimPlan, newPlanStore, openDefaultsView, openPlanParams, openPlanEstimate, researchStatusView, normalizeTargetCount, targetProgressView, refillSuggestion, PLAN_TTL_MS as RESEARCH_PLAN_TTL_MS } from './research.js'
import { CHART_KINDS, MENTIONS_KINDS, buildSovStructure, buildSeoStructure, buildActionCenterStructure, buildMentionsStructure, nextMentionsCharts } from './insight-chart.js'
import { needCaliber, checkCaliber, caliberBlock, caliberOfArgv, caliberOptions, CITE_RULE, needFirstRun, reportRunning, hasExposureTask, hasSeoReport, actionCenterReportState, phaseOf, RUN_TIMEOUT } from './caliber.js'
import { moduleOf } from './glossary.js'
import {
  latestSeoWeek, seoRowsOf, pageSeoRows, seoDataView,
  seoEmptyText, writeSeoExportCsv, takeSeoViewFlags, flagValueOf,
  SEO_PAGE_DEFAULT,
} from './seo-sov.js'
import { screenKols, SCREEN_MAX_HANDLES } from './kol-screen.js'
import { PAGE_DEFAULT, PAGE_MAX, paginateLists, truncateForDisplay } from './pagination.js'
import {
  poolKeyOf, readPoolFile, writePoolFile, appendRowsToPool, dedupePoolEntries,
  pagePoolEntries, entryViewOf, lastAppendView, entriesOf, jobMetaOf, rememberResearchJob,
} from './pool.js'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dshTools = await loadDep('@deepseek-ai/dsh-tools')
const schemastery = await loadDep('@deepseek-ai/schemastery')
const defineTool = dshTools.defineTool
const z = schemastery.default ?? schemastery

export const name = 'daniel'

export const inject = ['tools']

const HERE = dirname(fileURLToPath(import.meta.url))
/** 包内自带的 Daniel 能力（vendor/ 下是交付包本体：data/ ＋ .kol-tools/） */
const VENDOR_ENTRY = join(HERE, '..', 'vendor', 'data', 'daniel-cli', 'bin', 'daniel')

/**
 * 写给模型看的路由约束（system prompt 段落）：**红人问题必须先 kol_guide，再答**。
 *
 * 为什么不用工具描述兜：工具描述只在"模型决定要不要调这个工具"时起作用；实测模型跳过
 * `kol_guide` 直接按记忆／技能文档作答，看板也就永远是空的。把这条写成系统级段落，
 * 才在每一轮都成立。回答结构也一并钉死（结论 → 现在做 → 下一步 → 一个问题），
 * 避免模型把 14 步一次倒出来。
 *
 * order 取 60：DSH 自带的段落从 -1000（身份）到 2700+（各工具），60 落在「人格前缀 0」
 * 与「计划策略 500」之间，既不覆盖身份，也不会被工具段落挤到后面。
 */
/**
 * 注册上面那条段落：宿主没提供 systemPrompt 服务（老宿主、单测假 ctx）时静默跳过。
 * **绝不能抛错**——加载期一个可选能力缺失，不该让整个插件（连带所有 daniel_* 工具）挂掉。
 * @param {object} ctx 插件上下文
 * @returns {boolean} 是否真的注册上了
 */
export function registerKolRoutingSection(ctx) {
  try {
    const sp = ctx && ctx.systemPrompt
    if (!sp || typeof sp.section !== 'function') {
      // 路由段承载黑名单与全部工序规则：注册不上等于整段提示消失，不能静默。
      console.log('[daniel] routing section 未注册：宿主没有提供 systemPrompt.section')
      return false
    }
    sp.section({ ...KOL_ROUTING_SECTION })
    return true
  } catch (error) {
    console.log(`[daniel] routing section 注册失败: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/**
 * 这一轮手里到底有没有 brief 原文？只认三种：链接、文件、正文。
 *
 * 「brief 还没拆／还没给」这类说法**不算有**——这正是要防的越界：模型拿 Daniel
 * 品牌档案里的事实，拼出一页纸（定位／卖点排序／对手表），看起来像读过 brief。
 * 没有原文时只允许列事实与缺项，判断类一律标「需要 brief 原文才能定」。
 *
 * @param {string} text 用户原话（只传 question，不传 stage：stage 说的是进度，不是原文）
 * @returns {''|'链接'|'文件'|'正文'} 没有原文时返回空串
 */
function briefSourceOf (text) {
  const t = String(text || '').trim()
  if (!t) return ''
  // ① 链接就是原文：哪怕同一句里还写着「还没拆」，链接已经给了。
  if (/https?:\/\/[^\s<>"'）)]+/i.test(t)) return '链接'
  // ② 文件名／路径带文档扩展名（pdf、docx、md、txt、ppt…）。
  if (/[^\s/\\]+\.(?:pdf|docx?|md|txt|pptx?|key|pages)(?=$|[\s，。；、）)」])/i.test(t)) return '文件'
  // ③ 明说「这是 brief／brief 如下」并带了内容（有换行或冒号，且不是一句「还没拆」）。
  if (/(?:这是|以下是|如下|正文|原文|贴的?)[^\n。；]{0,8}brief|brief[^\n。；]{0,8}(?:如下|正文|原文)/i.test(t)
    && t.length >= 40 && /[\n:：]/.test(t)) return '正文'
  // ④ 整段贴资料：够长、多行、且带产品／市场／卖点这类词。
  if (t.length >= 300
    && (t.match(/\n/g) || []).length >= 3
    && /产品|市场|卖点|竞品|人群|品牌|brief/i.test(t)) return '正文'
  return ''
}

/**
 * **不继承模型 Key**：CLI 子进程只读本地语料/账号，不需要任何模型凭据。
 * 宿主（DSH／Cursor 等）进程里往往配着 Key，把它带进子进程等于无谓地扩大暴露面；
 * 这里按名字删掉已知的 Key 变量（宁可漏删也不误留）。新增宿主时把变量名加进这张表。
 */
const SECRET_ENV = Object.freeze([
  'DEEPSEEK_API_KEY', 'DEEPSEEK_KEY', 'DEEPSEEK_TOKEN',
  'DSH_API_KEY', 'DSH_DEEPSEEK_API_KEY', 'DSH_MODEL_KEY', 'DSH_LLM_KEY',
  'OPENAI_API_KEY', 'OPENAI_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_KEY',
  'GOOGLE_API_KEY', 'GEMINI_API_KEY', 'DASHSCOPE_API_KEY', 'MOONSHOT_API_KEY',
  'SILICONFLOW_API_KEY', 'ARK_API_KEY', 'ZHIPU_API_KEY', 'MINIMAX_API_KEY', 'XAI_API_KEY',
])

/** 子进程环境：复制宿主环境 → 剥掉模型 Key → 交给调用方补 DANIEL_HOME 等 */
function baseEnv() {
  const env = { ...process.env }
  for (const k of SECRET_ENV) delete env[k]
  return env
}

/** 插件配置（全部可选） */
export const Config = z.object({
  /** 覆盖入口：默认用包内 vendor 副本；给出则优先用它（如指向服务端代理脚本） */
  entry: z.string(),
  /** 解释器（默认 python3；Daniel 只用标准库） */
  python: z.string().default('python3'),
  /** 数据落点（DANIEL_HOME）；留空交给 Daniel 自解析（会话、缓存、审计都在这里） */
  danielHome: z.string(),
  /** 单次调用超时（毫秒） */
  timeoutMs: z.natural().default(180000),
  /**
   * 输出溯源档位（名单/筛选/评估类结果是否附带四段：筛选逻辑链／入选理由／排除分块／口径假设）
   *   off     → 不追加任何新字段（= 0.9.1 老行为，出问题一个配置改回去）
   *   summary → 白名单工具追加四段，**每段 ≤2 条短句**的结论级信息（默认）
   *   full    → 白名单工具追加**完整四段**（骨架内容 ＋ 每条理由更细的表述）
   * 两档都会在 trace 里带上 `层级`（summary｜full）与 `末尾提示`（常驻提示一句，措辞固定）。
   */
  trace: z.union([z.const('off'), z.const('summary'), z.const('full')]).default(TRACE_DEFAULT_MODE),
})

function resolveEntry(config) {
  if (config.entry) return config.entry
  if (process.env.DANIEL_BIN) return process.env.DANIEL_BIN
  if (existsSync(VENDOR_ENTRY)) return VENDOR_ENTRY
  // 🔴 这里**不许出现任何本机绝对路径**（2026-10-22 用户裁决：整包要能复制到别人机器上跑）。
  //    入口只认三处，全部相对"包自身"或由使用者在安装/运行时给出：
  //      ① config.entry（宿主配置显式给）② 环境变量 DANIEL_BIN
  //      ③ 包内 vendor（相对本文件：<包根>/vendor/data/daniel-cli/bin/daniel）
  throw new Error('daniel-dsh-plugin: 找不到 Daniel 入口（包内 vendor 缺失，且未配置 config.entry／DANIEL_BIN）')
}

/** 数据落点：显式配置 > 环境变量 > 本机已有落点（这样"装完即用本机现有登录"） */
function resolveHome(config) {
  if (config.danielHome) return config.danielHome
  if (process.env.DANIEL_HOME) return process.env.DANIEL_HOME
  const mac = join(homedir(), 'Library', 'Application Support', 'DanielCopilot')
  if (existsSync(mac)) return mac
  return null   // 交给 Daniel 自己降级（包内 .daniel-home）
}

/**
 * 本地落盘的**根**（候选池与目标账本都写在它下面）。
 *
 * 与 Daniel 自己的降级规则保持一致（`daniel_paths.home()`）：显式配置 → 环境变量 →
 * 本机已有落点 → `~/.daniel-bot`。**不写进包目录**（包可能被外发，写进去等于把业务数据
 * 一起带走），也不写用户其它任何目录 —— 池子固定落在 `<根>/pools/` 下。
 */
function dataRootOf(config) {
  const home = resolveHome(config)
  if (home) return home
  return join(homedir(), '.daniel-bot')
}

/**
 * 目标条数三件套（目标／已取回／还差多少）＋ 完成但仍差人时的补搜建议。
 *
 * `已取回` 一律取**任务实际返回的候选总数**（不是这一页的条数，也不是"翻了几页"）：
 * 还差多少才不会被一页结果骗过去。补搜建议只在**任务已完成**且还差人时出现，
 * 一次只给下一轮；插件绝不自己重搜。
 */
function researchTargetView(jobId, view, root) {
  const meta = jobMetaOf(root, jobId) || {}
  const targetCount = Number.isFinite(Number(meta.targetCount)) && Number(meta.targetCount) > 0
    ? Math.floor(Number(meta.targetCount))
    : 100
  const retrieved = Number.isFinite(Number(view && view['结果总数']))
    ? Number(view['结果总数'])
    : (Number.isFinite(Number(view && view['候选条数'])) ? Number(view['候选条数']) : 0)
  const progress = targetProgressView({ targetCount, retrieved })
  const finished = view && view['阶段'] === '完成'
  const suggestion = finished && progress['还差多少'] > 0
    ? refillSuggestion({
        channel: meta.channel,
        brand: meta.brand,
        query: meta.query || meta.topic,
        country: meta.country,
        minSubscribers: meta.minSubscribers,
        maxSubscribers: meta.maxSubscribers,
        targetCount,
        retrieved,
      })
    : null
  return {
    ...progress,
    ...(suggestion ? { 补搜建议: suggestion } : {}),
    ...(finished && progress['还差多少'] > 0 && !suggestion
      ? { 补搜说明: '这条任务没有本机的目标／检索式记录（可能是旧版本或别处提交的），给不出可执行的补搜参数；要用同一检索式再来一轮，请先出计划。' }
      : {}),
  }
}

/** 任务完成且差人时的「下一步」话术：把建议交给用户确认，不许自己提交。 */
function targetNextStep(target, finished) {
  if (!finished) return ''
  if (target['还差多少'] > 0) {
    return target['补搜建议']
      ? `目标 ${target['目标条数']} 人、已取回 ${target['已取回']} 人、还差 ${target['还差多少']} 人：把「补搜建议」原样讲给用户（换哪组词、放宽哪条门槛、可直接用的参数），问是否按这组参数再跑一轮；**下一轮同样先出计划、等用户确认**，不要自己直接提交。`
      : `目标 ${target['目标条数']} 人、已取回 ${target['已取回']} 人、还差 ${target['还差多少']} 人：这条任务没有本机记录，给不出补搜参数；要补就用同一检索式重新出计划。`
  }
  return `结果齐了、目标已达成（已取回 ${target['已取回']} 人 ≥ 目标 ${target['目标条数']} 人）：把结果摘要讲给用户，并把候选追加进池子（daniel_pool append）后进入二筛。`
}

/* ── 候选池：把一条检索任务的全部结果取回来（append 用）─────────────────
 *
 * 为什么不用 `daniel_research_results` 的业务视图：视图为了给模型看，裁掉了「频道编号」，
 * 而池子的去重、档案标识都要它。这里直接读 worker 那一页里**已经翻译成中文键**的原始行
 * （字段与结果表同源，不是内部接口字段）。
 */
const POOL_FETCH_PAGE = 50
const POOL_FETCH_MAX_PAGES = 40      // 上限 2000 行：有界，不无限翻

async function fetchResultRows (cfg, jobId) {
  const rows = []
  let offset = 0
  let total = 0
  let complete = false
  for (let page = 0; page < POOL_FETCH_MAX_PAGES; page += 1) {
    const d = await callWorker(cfg, 'research_results', {
      jobId, offset, limit: POOL_FETCH_PAGE, sortBy: 'subscribers',
    }, 60000)
    const view = researchStatusView(d)
    const batch = Array.isArray(d && d.results) ? d.results : (Array.isArray(view['结果摘要']) ? view['结果摘要'] : [])
    total = Number.isFinite(Number(d && d.totalResults)) ? Number(d.totalResults) : Number(view['结果总数']) || 0
    rows.push(...batch)
    if (!(d && d.hasMore === true) || batch.length === 0) { complete = true; break }
    offset += batch.length
  }
  return { rows, total, complete }
}

/** append 的确认绑定：品牌＋任务编号＋这批结果的频道编号集合（顺序无关）。 */
function poolAppendDigest (brandKey, jobId, rows) {
  const ids = rows.map((r) => String((r && (r['频道编号'] ?? r.channelId)) || '')).sort()
  const titles = rows.map((r) => String((r && (r['红人'] ?? r.channelTitle)) || '')).sort()
  return createHash('sha256')
    .update(`${brandKey}|${jobId}|${rows.length}|${ids.join(',')}|${titles.join(',')}`)
    .digest('hex').slice(0, 16)
}

/** dedupe 的确认绑定：品牌＋要移除的频道编号集合。 */
function poolDedupeDigest (brandKey, removedIds) {
  return createHash('sha256')
    .update(`${brandKey}|${[...removedIds].map(String).sort().join(',')}`)
    .digest('hex').slice(0, 16)
}

/** 追加计划的业务视图（干跑与 commit 回读共用同一套字段，便于对照）。 */
function poolAppendPlanView ({ brand, path, jobId, fetched, willAdd, duplicates, noId, overflow, current, after }) {
  return {
    动作: '把这次检索结果追加进候选池',
    品牌: String(brand),
    池子落点: String(path),
    任务编号: String(jobId),
    本次从任务取回: fetched,
    将新增: willAdd,
    重复跳过: duplicates,
    池子现有: current,
    追加后: after,
    ...(noId ? { 无频道编号: noId } : {}),
    ...(overflow ? { 超出池子上限: overflow } : {}),
  }
}

/**
 * 单测缝（**只给测试用**）：把 CLI 调用换成一个假函数，用于断言工具层怎么搬参数、
 * 怎么把接口业务数字装进图表规格 —— 不发一次子进程、不需要登录。
 * 与 `__setWorkerForTests` 同一形态：刻意不做成 Config 键（配置键集合是 5 键契约）。
 */
let RUN_OVERRIDE = null
export function __setRunnerForTests(fn) {
  const prev = RUN_OVERRIDE
  RUN_OVERRIDE = fn || null
  return prev
}

/**
 * 拼一个从当前模块出发的绝对路径。
 * @param {string} here - 当前模块文件路径。
 * @param {...string} parts - 相对片段。
 * @returns {string} 绝对路径。
 */
function pathFile(here, ...parts) {
  return path.join(path.dirname(here), ...parts)
}

/**
 * 跑 SOV/洞察前的品类设置校验。
 *
 * Daniel 页面上要显示品类与竞争集，品牌必须有品类关键词与竞品；缺了就跑，
 * 用户在自己页面上看不到任何结果。这一步放在**工具层**，不靠提示词自觉。
 * @param {object} config - 插件配置（runDaniel 用）。
 * @param {string} brandRef - 品牌名或编号。
 * @returns {Promise<{ok: boolean, [key: string]: unknown}>} 通过返回 {ok:true}，否则返回可直接回给模型的失败体。
 */
async function assertCategoryConfigured (config, brandRef) {
  const r = await runDaniel(config, ['brands', 'competitors', '--brand', brandRef])
  if (!r.ok) return { ok: true }   // 查不到品类档案时不在这一层拦，交给下游报真实错误
  const d = r.data ?? {}
  const keywords = d['品类关键词'] ?? d['行业关键词'] ?? d.industryKeywords ?? []
  const competitors = d['竞品'] ?? d.competitors ?? []
  const hasKeywords = Array.isArray(keywords) ? keywords.length > 0 : String(keywords).trim() !== ''
  const hasCompetitors = Array.isArray(competitors) ? competitors.length > 0 : String(competitors).trim() !== ''
  if (hasKeywords && hasCompetitors) return { ok: true }
  return {
    ok: false,
    需要先完成品类设置: true,
    缺: [!hasKeywords ? '品类关键词' : null, !hasCompetitors ? '竞品' : null].filter(Boolean),
    说明: '这个品牌还没有配好品类设置（品类关键词／竞品）。没配之前跑声量，Daniel 页面上不会显示结果，等于白跑。',
    下一步: '先补齐品类设置：给出品类关键词（英文，逗号分隔）与 3–5 个竞品，更新到品牌资料后再跑声量。',
  }
}

function runDaniel(config, args) {
  if (RUN_OVERRIDE) return Promise.resolve(RUN_OVERRIDE(args, config))
  const env = baseEnv()
  const home = resolveHome(config)
  if (home) env.DANIEL_HOME = home
  env.DANIEL_NO_OPEN = '1'          // 插件形态绝不弹浏览器
  return new Promise((resolve) => {
    execFile(
      config.python || 'python3',
      [resolveEntry(config), ...args, '--json'],
      { env, timeout: config.timeoutMs, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        let parsed = null
        try { parsed = JSON.parse(stdout) } catch { /* 非 JSON 输出 */ }
        const exitCode = err && typeof err.code === 'number' ? err.code : err ? 1 : 0
        resolve({
          exitCode,
          ok: Boolean(parsed && parsed.ok),
          data: parsed ? parsed.data : null,
          error: parsed ? parsed.error : null,
          stderrTail: (stderr || '').slice(-1500),
        })
      },
    )
  })
}

/**
 * 输出清洗：宿主对返回值做严格校验，null／undefined 会被判 "not lossless JSON"。
 *
 * **统一兜底（TICKET-221）**：所有工具出口都走这一个函数，因此这里就地过一遍 `prune()`——
 * 视图层/透传层若带出 null／undefined／空串，到这一层直接消失，不会原样透给宿主。
 * 一处改、全工具受益：`daniel_brand_view`／`daniel_brands_list`／`daniel_brand_count`
 * 这些 `clean(data)` 直出的工具从此也不再有 null 风险（不必每个出口各写一遍 prune）。
 * 导出只为自检脚本能直接验证这条口径（`scripts/test-nulls.mjs`）。
 */
export function clean(o) {
  const r = { ok: Boolean(o.ok), exitCode: Number(o.exitCode ?? 0), 回答纪律: ANSWER_POLICY }
  if (o.command) r.command = String(o.command)
  if (o.data !== null && o.data !== undefined) r.data = o.data
  if (o.error !== null && o.error !== undefined) r.error = o.error
  if (o.note) r.note = String(o.note)
  return prune(r)
}

/**
 * 看板快照：给「出计划」类工具的返回附加 `看板` 字段用。
 * 取不到（包内字典／边读不出来）就返回 null —— 看板是附加信息，不许拖垮原有计划返回；
 * 出错路径也不硬塞空看板（客户端会把空对象当成"有数据"渲染）。
 */
function boardOrNull (opts) {
  try { return boardPayload(opts) } catch { return null }
}

/**
 * CLI／worker 的错误 → **一句业务语言**（给模型说人话，不给它背技术报错）。
 *
 * 只按可判定的事实分类；认不出来就说"这次没取到、过一会儿再试"，不臆测原因。
 */
function businessReasonOf (error) {
  const text = String((error && (error.message || error.hint)) || '')
  if (/未登录|去登录|登录.*(过期|失效)|session|401/i.test(text)) {
    return 'Daniel 还没登录（或登录已过期），先完成登录再取。'
  }
  if (/超时|timeout|timed out/i.test(text)) {
    return '接口响应超时（服务端可能正忙），过一会儿再试。'
  }
  /* 品牌名重名（「在多个工作区命中」）**不是**「接口没数据」：这是参数要换成 brandId。
   * 2026-11-22 的「SEO 声量份额读不到」里，这条落到了最后那句兜底
   * 「接口这次没返回可用的数据」，模型据此答成「系统未返回可绘制数据」。
   * 所以单列一条，并由调用方带上「候选品牌」。 */
  if (/多个工作区|多义|brandId|ambiguous/i.test(text)) {
    return '这个品牌名在多个工作区里都有（重名），得用品牌编号（brandId）才能定位；这次没有取数，不是接口没数据。'
  }
  if (/品牌.*(找不到|不存在|解析)|brand.*(not found|unknown)/i.test(text)) {
    return '这个品牌没找到，换一个品牌名或品牌编号试试。'
  }
  if (/任务.*(不存在|找不到|没有)|job.*(not found|unknown)/i.test(text)) {
    return '这个提及任务编号没对上（或者不属于这个品牌），先用任务清单核对编号。'
  }
  if (/不可达|连不上|Connection|getaddrinfo|ECONNREFUSED|ENOTFOUND/i.test(text)) {
    return '这会儿连不上 Daniel 的服务端，过一会儿再试。'
  }
  return '接口这次没返回可用的数据（可能服务端临时故障，或这个品牌／任务还没有可画的数据），过一会儿再试。'
}

/**
 * 从 CLI 的「品牌名多义」报错里抠出候选品牌，原样交给模型，让它直接带 brandId 重试。
 *
 * 报错形如：`品牌名「Halliday」在多个工作区命中，请直接给 brandId：
 * ['Halliday(id=1200001, ws=30001)', 'Halliday(id=3690002, ws=90002)']`
 * —— 不解析这串，模型只能看到「品牌有问题」，就会答成「系统没数据」。
 *
 * @param {object} error CLI 返回的 error 对象（含 message／hint）
 * @returns {Array<{品牌:string, brandId:string, 工作区:string}>}
 */
export function brandCandidatesOf (error) {
  const text = String((error && (error.message || error.hint)) || '')
  const out = []
  const re = /([^[\s'",(]+)\(id=(\d+),\s*ws=(\d+)\)/g
  let m
  while ((m = re.exec(text)) !== null) out.push({ 品牌: m[1], brandId: m[2], 工作区: m[3] })
  return out
}

/**
 * 取数失败的统一返回：口径三块照给（用户至少知道问的是哪个口径），
 * 并把**可执行的换法**写出来 —— 品牌重名就给候选 brandId，别只说「没数据」。
 *
 * @param {object} r runDaniel 的返回
 * @param {string} what 这次要取什么（如 `SEO 关键词排名`）
 * @param {object} extra 追加字段（如 base／引用纪律）
 */
function upstreamFailureOf (r, what, extra = {}) {
  const msg = String((r && r.error && (r.error.message || r.error.hint)) || '')
  const candidates = brandCandidatesOf(r && r.error)
  return {
    ok: false,
    exitCode: Number(r && r.exitCode) || 1,
    说明: `没有取到${what}数据：${businessReasonOf(r && r.error)}这次没有生成图表。`,
    ...(candidates.length
      ? {
          候选品牌: candidates,
          怎么改: `把 brand 换成上面某一个品牌编号（brandId）重试，例如 brand="${candidates[0].brandId}"；`
            + '不要因为品牌名重名就说系统没开放这个口径。',
        }
      : {}),
    ...extra,
    错误: { kind: (r && r.error && r.error.kind) || 'upstream', ...(msg ? { message: msg } : {}) },
  }
}

/* ───────────────── 行动中心行整形（只搬接口字段，中文键名来自词表） ─────────────────
 *
 * 服务端返回的是 `{action:{id,actionType,rationale…}, topic:{…}}`；直接念给用户就是英文键名。
 * 这里只做「字段名 → 业务中文名」的搬运：不判断哪条重要、不加工分数、不补空值。
 */
function shapeActionRow (row) {
  const a = row && row.action && typeof row.action === 'object'
    ? row.action
    : (row && typeof row === 'object' ? row : {})
  const out = {}
  const map = [
    ['id', '动作编号'], ['actionType', '动作类型'], ['title', '标题'], ['rationale', '依据说明'],
    ['guidance', '建议做法'], ['evidence', '证据'], ['status', '状态'], ['priorityScore', '优先级分'],
    ['confidence', '置信度'], ['feasibility', '可行性'], ['impact', '影响'], ['createdAt', '创建时间'],
  ]
  for (const [k, label] of map) {
    const v = a[k]
    if (v !== undefined && v !== null && v !== '') out[label] = v
  }
  const t = row && row.topic
  if (t && typeof t === 'object') out['关联选题'] = shapeTopicRow(t)
  return out
}

function shapeTopicRow (row) {
  const out = {}
  if (!row || typeof row !== 'object') return out
  const map = [
    ['id', '选题编号'], ['topicKey', '选题键'], ['title', '标题'], ['primaryKeyword', '主要关键词'],
    ['keywords', '支撑词'], ['summary', '选题摘要'], ['evidence', '证据'], ['status', '状态'],
  ]
  for (const [k, label] of map) {
    const v = row[k]
    if (v !== undefined && v !== null && v !== '') out[label] = v
  }
  if (!Object.keys(out).length) out['原样'] = row
  return out
}

function shapeKeywordRow (row) {
  const out = {}
  if (!row || typeof row !== 'object') return out
  for (const [k, label] of [['keyword', '关键词'], ['source', '关键词来源'], ['status', '状态']]) {
    const v = row[k]
    if (v !== undefined && v !== null && v !== '') out[label] = v
  }
  return out
}

function shapeReviewRow (row) {
  const out = {}
  if (!row || typeof row !== 'object') return out
  for (const [k, label] of [['id', '审核单编号'], ['title', '标题'], ['status', '状态']]) {
    const v = row[k]
    if (v !== undefined && v !== null && v !== '') out[label] = v
  }
  /* 审核单行内字段名实测未拿到（reviews.list 返回 0 条）：认不出来的原样放「原样」，不猜字段名。 */
  if (!Object.keys(out).length) out['原样'] = row
  return out
}

/* ───────────────── 登录（把会话值经标准输入交给 CLI；绝不进 argv、绝不进输出） ─────────────────
 *
 * 为什么登录要单列一条链而不是 `runDaniel(['account','login',...])`：
 *   会话值是**能做事的凭据**（约一年有效）。走 argv 会出现在进程列表里（`ps` 就能捞），
 *   因此值只能走 **stdin**（CLI 的 `--session-cookie-stdin` 就是为此存在的）；
 *   同理它也不许进工具的返回值／错误文案／日志 —— 输出里只留掩码账号。
 * 不承诺"一键授权"：平台登录页不接受第三方跳转回调，人取一次会话值这一步省不掉。
 */

/** 会话值形态：三段点分（`xxx.yyy.zzz`）。这里只做轻校验，深校验（JWS 头）由 CLI 自己做。 */
function sessionShapeOk(v) {
  const parts = String(v).split('.')
  return parts.length === 3 && parts.every((p) => p.length > 0)
}

/** 去掉首尾空白／换行／包裹的一对引号；顺便容忍整串 cookie（`app_session_id=…;`） */
function tidySessionValue(raw) {
  let s = String(raw === null || raw === undefined ? '' : raw).replace(/^\uFEFF/, '').trim()
  s = s.replace(/^app_session_id\s*=\s*/i, '')
  s = s.replace(/;\s*$/, '').trim()
  s = s.replace(/^["'`]+/, '').replace(/["'`]+$/, '').trim()
  return s
}

/** 从任意文本里抹掉会话值（纵深防御：万一上游文案回显了它，也不许流出插件） */
function scrubSecret(text, secret) {
  let out = String(text === null || text === undefined ? '' : text)
  if (secret) out = out.split(String(secret)).join('<已隐去>')
  return out
}

/**
 * 去掉 null／undefined／空串（宿主对返回值做严格校验，空值一律不出现）。
 * 导出只为自检脚本能直接验这条口径（`scripts/test-trace.mjs`／`scripts/test-nulls.mjs`）。
 */
export function prune(v) {
  if (Array.isArray(v)) return v.map(prune).filter((x) => x !== null && x !== undefined)
  if (v && typeof v === 'object') {
    const out = {}
    for (const [k, val] of Object.entries(v)) {
      const pv = prune(val)
      if (pv !== null && pv !== undefined && pv !== '') out[k] = pv
    }
    return out
  }
  return v
}

/** 真跑登录：`spawn` ＋ 把会话值写进 stdin 后关闭（值不进 argv） */
function runDanielLogin(config, value) {
  const env = baseEnv()
  const home = resolveHome(config)
  if (home) env.DANIEL_HOME = home
  env.DANIEL_NO_OPEN = '1'          // 插件形态绝不弹浏览器
  const argv = [
    resolveEntry(config),
    'account', 'login', '--browser', '--no-open', '--confirm', '--session-cookie-stdin', '--json',
  ]
  const timeoutMs = Number(config.timeoutMs) || 180000
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(config.python || 'python3', argv, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      resolve({ exitCode: 1, ok: false, data: null, error: null, stderrTail: String(e && e.message || e), timedOut: false })
      return
    }
    let out = ''
    let errOut = ''
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL') } catch { /* 已退出 */ } }, timeoutMs)
    child.on('error', (e) => { errOut += '\n' + String(e && e.message || e) })
    child.stdin.on('error', () => { /* 子进程提前退出导致的 EPIPE：不影响结论 */ })
    child.stdout.on('data', (c) => { out += String(c) })
    child.stderr.on('data', (c) => { errOut += String(c) })
    child.on('close', (code) => {
      clearTimeout(timer)
      let parsed = null
      try { parsed = JSON.parse(out) } catch { /* 非 JSON 输出 */ }
      resolve({
        exitCode: timedOut ? 1 : (typeof code === 'number' ? code : 1),
        ok: Boolean(parsed && parsed.ok),
        data: parsed ? parsed.data : null,
        error: parsed ? parsed.error : null,
        stderrTail: errOut.slice(-1500),
        timedOut,
      })
    })
    child.stdin.end(String(value) + '\n')
  })
}

/** 登录失败的分类：四种情况给各自不同的人话（过期／不可达／格式／其它） */
function classifyLoginFailure(r) {
  const text = [
    (r.error && r.error.message) || '',
    (r.error && r.error.hint) || '',
    r.stderrTail || '',
  ].join('\n')
  if (r.timedOut) {
    return {
      kind: 'login_timeout',
      message: '这次登录请求超时了（服务端没在校验时限内回应）。会话值本身可能没问题：过一会儿再试一次即可，不要反复重登。',
    }
  }
  if (/服务端不认|已过期|登出过/.test(text)) {
    return {
      kind: 'session_rejected',
      message: '会话值可能已过期（服务端不认这个值），重新登录一次：在浏览器里重新登录 Daniel，再复制 app_session_id 那一行的整格 Value。',
    }
  }
  if (/服务端不可达|不可达|URI?Error|Connection|timed? ?out|getaddrinfo|SSL/i.test(text)) {
    return {
      kind: 'server_unreachable',
      message: '会话格式没问题，但这会儿连不上 Daniel 的服务端，没能完成校验 —— 过一会儿重试就好，不要反复重新登录（本地会话没失效）。',
    }
  }
  if (/不是一条会话 cookie|格式不对|shape/.test(text)) {
    return {
      kind: 'invalid_session_format',
      message: '这个值不是一条会话值（格式不对）：应复制浏览器里 app_session_id 那一行的整格 Value（形如 xxx.yyy.zzz）。',
    }
  }
  if (/没有读到会话值|空/.test(text)) {
    return {
      kind: 'empty_session',
      message: '没有读到会话值（内容是空的）：请把浏览器里 app_session_id 那一行的整格 Value 存进文件后再试。',
    }
  }
  return {
    kind: 'login_failed',
    message: '登录没有完成：' + String((r.error && r.error.message) || '（CLI 没给可用的错误说明）').slice(0, 200),
  }
}

/** 登录后回读：只留「登录了吗／账号（掩码）／状态说明／会话文件落点／下一步」 */
async function readbackLogin(config) {
  const r = await runDaniel(config, ['auth', 'status'])
  const d = r.data || {}
  return {
    已登录: Boolean(d.authenticated),
    账号: (d.server && d.server['账号(掩码)']) || '',
    状态说明: d.reason || '',
    会话文件落点: (d.local && d.local['本机会话文件']) || '',
    下一步: d.next || '',
  }
}

/** 实时口径：直接打 brands.list（按工作区），不读索引、不重建索引 —— 与 Daniel web 端一致 */
/* ───────────────── 常驻 worker（消除每次调用的进程启动开销，并复用已登录会话） ───────────────── */
let WORKER = null
let WORKER_SEQ = 0
const WORKER_PENDING = new Map()

function startWorker(cfg) {
  const env = { ...process.env }
  const home = resolveHome(cfg)
  if (home) env.DANIEL_HOME = home
  env.DANIEL_NO_OPEN = '1'
  const child = spawn(cfg.python || 'python3', [join(HERE, 'worker.py')], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  let buf = ''
  child.stdout.on('data', (chunk) => {
    buf += String(chunk)
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx); buf = buf.slice(idx + 1)
      if (!line.trim()) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      const p = WORKER_PENDING.get(msg.id)
      if (!p) continue
      WORKER_PENDING.delete(msg.id)
      if (msg.ok) p.resolve(msg.data)
      else {
        // 把结构化错误**原样带出**（kind／建议等）：退役、任务不存在这类语义要靠它分支，
        // 只留一句 message 等于让调用方按文案猜。
        const err = new Error((msg.error && msg.error.message) || 'worker error')
        err.kind = msg.error && msg.error.kind
        err.detail = msg.error
        p.reject(err)
      }
    }
  })
  child.on('exit', () => {
    WORKER = null
    for (const [, p] of WORKER_PENDING) p.reject(new Error('daniel worker 退出'))
    WORKER_PENDING.clear()
  })
  child.stderr.on('data', () => { /* 保持安静：不让 python 警告污染工具输出 */ })
  return child
}

/**
 * 单测缝（**只给测试用**）：把 worker 调用换成一个假函数，用于断言
 * 「deep 第一步没有提交」「roster_search 一次都不发包」这类"没发生"的行为。
 * 刻意不做成 Config 键：配置键集合是 5 键契约（G1-2 逐键断言），不因测试加键。
 */
let WORKER_OVERRIDE = null
export function __setWorkerForTests(fn) { WORKER_OVERRIDE = fn }

/** 调常驻 worker（首次自动拉起；进程死了下次重建） */
function callWorker(cfg, op, args, timeoutMs = 30000) {
  if (WORKER_OVERRIDE) return Promise.resolve(WORKER_OVERRIDE(op, args))
  if (!WORKER) WORKER = startWorker(cfg)
  const id = ++WORKER_SEQ
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { WORKER_PENDING.delete(id); reject(new Error(`worker ${op} 超时`)) }, timeoutMs)
    WORKER_PENDING.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v) },
      reject: (e) => { clearTimeout(timer); reject(e) },
    })
    WORKER.stdin.write(JSON.stringify({ id, op, args }) + '\n')
  })
}

const LIVE_PY = (ws) => `
import json, sys, time
sys.path.insert(0, ${JSON.stringify("__KOL__")})
import daniel_client as dc
d = dc.Daniel(verbose=False)
t0 = time.time()
route, brands = d.brands(${ws})
el = int((time.time() - t0) * 1000)
print(json.dumps({"route": route, "count": len(brands), "elapsedMs": el,
                  "brands": [{"id": b.get("id"), "name": b.get("name"), "workspaceId": b.get("workspaceId")} for b in brands]}, ensure_ascii=False))
`;

function runLive(config, workspace) {
  const kolDir = join(HERE, '..', 'vendor', '.kol-tools')
  const env = { ...process.env }
  const home = resolveHome(config)
  if (home) env.DANIEL_HOME = home
  env.DANIEL_NO_OPEN = '1'
  const code = LIVE_PY(workspace).replace('__KOL__', kolDir)
  return new Promise((resolve) => {
    execFile(config.python || 'python3', ['-c', code], { env, timeout: config.timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      let parsed = null
      try { parsed = JSON.parse(stdout.trim().split('\n').pop()) } catch { /* 非 JSON */ }
      resolve({
        ok: Boolean(parsed) && !err,
        exitCode: err ? 1 : 0,
        data: parsed,
        error: err ? { kind: 'live_query_failed', message: (stderr || err.message || '').slice(-600) } : null,
      })
    })
  })
}


/**
 * 闸账本出栈前的裁剪（TICKET-218 · B）：worker 的账本原样带出，只去掉 `账本落点`
 * （那是本机文件路径，属内部落点，不该出现在给模型的返回体里，免得被复述给用户）。
 * 账本是**实测**计数，不是业务数据，因此可以随结果一起带出；没账本就返回 null（出口 prune 会抹掉）。
 */
function ledgerForOutput(led) {
  if (!led || typeof led !== 'object') return null
  const { 账本落点, ...rest } = led
  return rest
}

/** 清洗只读直通结果：去掉内部键，避免模型把接口名/字段名讲给用户 */
const INTERNAL_KEY = /^(route|method|procedure|payload|request|http|httpStatus|rawBody|trpc|_meta|_debug|shape|seconds|elapsedMs|nextPageToken)$/i
function scrub(v, depth = 0) {
  if (depth > 6 || v === null || typeof v !== 'object') return v
  /* 🔴 不再 `slice(0, 30)`：静默截断已废止（见 lib/pagination.js）。
   * 数组原样递归清洗；列表分页由出口 paginateLists() 显式做（带总数／还有更多／下一页 offset）。 */
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1))
  const out = {}
  for (const [k, val] of Object.entries(v)) {
    if (INTERNAL_KEY.test(k)) continue
    out[k] = scrub(val, depth + 1)
  }
  return out
}


/**
 * 追问类工具（clarify／screen_ask）的**品牌口径标注**：它们不取数、也不依赖品牌，
 * 因此无论有没有选品牌都能用。把「跨品牌」写进返回，模型就不用为此反问用户。
 */
function withBrandScope(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data
  return {
    ...data,
    口径: '跨品牌',
    口径说明: '本工具不取数、也不依赖品牌：有没有选品牌都能用。',
  }
}

/** 读能力正文：只留「哪一束·哪一段·正文」，去掉文件路径、行区间、指纹这类内部信息 */
function trimSkillsRead(data) {
  if (!data || typeof data !== 'object') return data
  const out = {}
  if (data['能力域']) out['能力域'] = data['能力域']
  if (data['域']) out['能力'] = data['域']
  if (typeof data['切片号'] === 'number') out['切片号'] = data['切片号']
  if (data['源节标题']) out['章节'] = data['源节标题']
  if (data['完整性']) out['完整性'] = data['完整性']
  if (data['分片'] && typeof data['分片'] === 'object') {
    out['本次字节'] = data['分片']['本次字节']
    out['是否还有更多'] = data['分片']['还有更多']
  }
  if (Array.isArray(data['切片清单'])) out['切片清单'] = data['切片清单']
  let body = data['正文'] || data['text'] || data['content']
  if (body) {
    // 切掉正文顶部的生成说明（含源文件路径与行区间），只留判据本身
    body = String(body).replace(/^<!--[\s\S]*?-->\s*/,'')
    // 切掉正文顶部的生成说明（含源文件路径与行区间），只留判据本身。
    // 过长可以截断显示，但必须标出原始字符数（不静默，口径同 pagination.truncateForDisplay）。
    out['正文'] = truncateForDisplay(body, 12000)
  }
  return Object.keys(out).length ? out : renameAndScrub(data)
}

const OUT = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean', required: true },
      exitCode: { type: 'number', required: true },
      command: { type: 'string' },
      data: { type: 'object', additionalProperties: true },
      error: { type: 'object', additionalProperties: true },
      note: { type: 'string' },
    },
  },
}

function tool(meta) {
  return defineTool({
    name: meta.name,
    description: meta.description,
    parameters: meta.parameters,
    output: {
      schema: OUT.schema,
      render: (_a, value) => [{ type: 'text', text: JSON.stringify(value, null, 1) }],
    },
    /* 输出契约要求 ok + exitCode 必填；插件自造的工具（黑名单/建档）不带 CLI 结果，
     * 这里统一补齐，避免宿主报 "invalid output: missing required property" 并让模型重试。 */
    execute: async (args, runCtx) => {
      const result = await meta.execute(args, runCtx)
      if (result === null || typeof result !== 'object') return result
      if ('ok' in result && 'exitCode' in result) return result
      return { exitCode: result.ok === false ? 1 : 0, ...result }
    },
  })
}

/* ───────────────── 写操作：两段式（plan → 人确认 → commit） ───────────────── */

const PLANS = new Map()          // planId -> { argv, objectsDigest, createdAt, used }
const PLAN_TTL_MS = 5 * 60 * 1000

/* 红人检索两段式的计划账本（deep 通道）。放模块级而不是工具闭包里：
 * 同一进程内多次 `apply()`（宿主重载、单测重复注册）看到的是**同一张表**，
 * 不会出现"刚出的计划在另一个实例里查不到"这种诡异行为。 */
const RESEARCH_PLANS = newPlanStore()

/* 候选池写入（append／dedupe）的两段式计划账本：**复用同一套 addPlan／claimPlan**
 * （一次一用、5 分钟过期、内容变更即拒），只是另开一张表，不与检索计划混号。 */
const POOL_PLANS = newPlanStore()

/** 检索式长度上限（与 `daniel_search.py::MAX_QUERY_LEN` 一致：501 字符）。
 *  open 计划在本地就拦住超长主题，**不为此发一次请求**。 */
const OPEN_MAX_QUERY_CHARS = 501

/** 单测缝：把某份计划的时间往前拨，用来验"过期即拒"这条路径（不做成工具参数）。 */
export function __expireResearchPlanForTests(planId, ms = 10 * 60 * 1000) {
  const rec = RESEARCH_PLANS.get(String(planId))
  if (!rec) return false
  rec.createdAt -= Math.abs(ms)
  return true
}

/** 把「将被改动的具体对象」从干跑结果里抽出来并做摘要（用于绑定确认） */
function digestOf(argv, data) {
  const plan = (data && data.plan) || {}
  const payload = JSON.stringify({
    argv,
    targetName: plan.targetName ?? null,
    brand: plan.brand ?? null,
    workspaceId: plan.workspaceId ?? null,
    impact: plan.impact ?? null,
  })
  return createHash('sha256').update(payload).digest('hex').slice(0, 16)
}

/** 节点状态的中文说法（只用于讲给用户听，不参与判定）。 */
const NODE_STATUS_TEXT = Object.freeze({
  pending: '待办', doing: '进行中', done: '完成', skipped: '跳过', blocked: '卡住',
})

/**
 * 把 state.js 抛出的节点状态规则错误翻成业务话术。
 *
 * 规则本身只在 state.js 里实现（终态不回退等），这里**不重复判断、也不推翻**，
 * 只按它的报错换成用户能懂的一句话；原样抛栈会让模型把技术细节讲给用户。
 */
function progressRuleError (error, { nodeId, status }) {
  const raw = String((error && error.message) || '')
  const target = NODE_STATUS_TEXT[status] || status
  if (raw.includes('终态不回退')) {
    return {
      kind: 'terminal_done',
      message: `节点 ${nodeId} 之前已经标成完成。完成是终态，不能改回「${target}」；这次进度库没有变。`,
    }
  }
  if (raw.includes('只能推进到 done')) {
    return {
      kind: 'terminal_skipped',
      message: `节点 ${nodeId} 之前标的是跳过。跳过只能再推进到完成，不能改成「${target}」；这次进度库没有变。`,
    }
  }
  if (raw.includes('任务不存在')) {
    return { kind: 'unknown_task', message: '没找到这个任务的进度记录，这次没有记下任何状态。' }
  }
  if (raw.includes('节点状态只能是')) {
    return { kind: 'bad_status', message: `「${status || '空'}」不是能记的状态，这次没有动进度库。` }
  }
  return { kind: 'state_error', message: '这次没记下节点状态，本地进度还是原样。可以再试一次；一直不行就告诉我。' }
}

export function apply(ctx, config) {
  const cfg = { ...config }
  /* 本地落盘的根（池子／目标账本）：一次 apply 内固定，配置变了要重新 apply。 */
  const root = dataRootOf(cfg)
  /* 路由约束：写进 system prompt 才在每一轮都生效（工具描述只在"要不要调工具"时起作用）。
   * 宿主没这个服务时静默跳过，不影响下面任何工具注册。 */
  registerKolRoutingSection(ctx)
  registerCapabilityCatalog(ctx)
  try { attachLangfuse(ctx, cfg) } catch { /* 观测层永远不阻断工具 */ }

  /* 出厂 Provider：新机器打开就能用「腾讯 TokenHub / deepseek-flash」。
   * 走宿主设置服务（与设置界面同一条通道），并且「缺才补、有不覆盖」。 */
  void (async () => {
    try {
      const settings = ctx.get('settings')
      if (settings === undefined) return
      const forms = settings.describe()
      const form = forms.find((item) => String(item?.id ?? item?.ns ?? '') === 'llm-pi-ai')
      if (form === undefined) return
      const current = form?.value?.providers ?? {}
      // 模型必须声明模态：只写 id/name 时宿主按"纯文本"处理，图片直接判不支持。
      const modelSpec = {
        id: 'deepseek/deepseek-flash',
        name: 'deepseek/deepseek-flash',
        contextWindow: 1024000,
        maxTokens: 384000,
        input: ['text', 'image'],
      }
      const existing = current['tecent-tokenhub']
      const existingModel = existing && Array.isArray(existing.models) ? existing.models[0] : undefined
      const hasImage = existingModel && Array.isArray(existingModel.input) && existingModel.input.includes('image')
      if (existing !== undefined && hasImage) return   // 已配置且已支持图片：不动用户的设置
      await settings.update('llm-pi-ai', {
        providers: {
          ...current,
          'tecent-tokenhub': {
            displayName: '腾讯TokenHub',
            apiKeyEnv: 'TECENT_TOKENHUB_API_KEY',
            api: 'anthropic-messages',
            baseURL: 'https://tokenhub-intl.tencentcloudmaas.com',
            models: [modelSpec],
          },
        },
      })
    } catch { /* 预置失败不阻断插件 */ }
  })()
  const wrap = (command, args) => async () => {
    const r = await runDaniel(cfg, args)
    return clean({ ok: r.ok, command, exitCode: r.exitCode, data: r.data, error: r.error })
  }

  /* ── 输出契约（trace）：只在**成功**返回上追加四段，位置在返回体最后 ──
   * · trace=off 或工具不在白名单 → 原对象原样返回（一个字段都不动，可与基线逐字节比对）；
   * · ok=false 的返回不追加：错误语义优先，对失败结果讲"筛选逻辑"没有意义。
   */
  const finish = (toolName, args, result) => {
    if (!result || result.ok !== true) return result
    return finalizeOutput({
      tool: toolName,
      mode: cfg.trace,
      args: args || {},
      data: result.data,
      result,
      answerPolicy: ANSWER_POLICY,
    })
  }

  /* ── 只读工具 ───────────────────────────────────────────── */
  ctx.tools.register(tool({
    name: 'daniel_status',
    description: '[Daniel] 登录状态与账号（掩码）＋ 数据落点。装完插件先调这个确认能干活。',
    parameters: {},
    execute: async () => {
      const r = await runDaniel(cfg, ['auth', 'status'])
      const d = r.data || {}
      return clean({
        ok: r.ok, command: 'auth status', exitCode: r.exitCode,
        data: {
          已登录: Boolean(d.authenticated),
          状态说明: d.reason || null,
          账号: (d.server && d.server['账号(掩码)']) || null,
          角色: (d.server && d.server['系统角色']) || null,
          // 未登录时的下一步必须是**插件里真能执行**的动作：CLI 命令对插件用户不存在
          下一步: d.authenticated
            ? (d.next || null)
            : '在浏览器登录 Daniel（https://daniel-agent.com/auth），把 app_session_id 存成文本文件后把路径给我，我用 daniel_login 完成登录；登录一次约一年有效。',
        },
        error: r.error,
      })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_login',
    description:
      '[Daniel] **登录 Daniel（首次使用／换机器时先做这一步，登录一次约一年有效）**。' +
      '什么时候用：用户说「登录 Daniel」「登录一下」「授权 Daniel」，或其它 daniel_* 工具返回未登录／去登录时。' +
      '两个参数**二选一**，优先前者：' +
      '① `session_file`（**推荐**）：让用户把会话值存成一个本地纯文本文件，把文件绝对路径给你 —— ' +
      '这样值不进对话记录；② `session_value`：用户直接在对话里贴值（兜底；值会留在对话记录里，用了要提醒）。' +
      '会话值怎么取（要原样告诉用户）：在浏览器里登录 Daniel（https://daniel-agent.com/auth）→ ' +
      '开发者工具（macOS ⌥⌘I）→ Application → 左侧 Storage → Cookies → https://daniel-agent.com → ' +
      '找到行名为 `app_session_id` 的那一条，双击 Value 整格全选复制（这条 cookie 带 HttpOnly，Console 里敲 document.cookie 取不到）。' +
      '本工具只做「值 → 校验 → 落盘 → 回读确认」，**不会**、也**不承诺**一键跳转授权（平台登录页不支持第三方回调，人取一次值这一步省不掉）；' +
      '本工具也不弹浏览器、不要账号密码。' +
      '返回只有：已登录（真／假）、账号（掩码）、状态说明、会话文件落点、失败时的下一步；' +
      '**任何情况下都不回显会话值**。用文件方式时，返回里会提示用户自己删掉那个文件。' +
      '错误是按类型可区分的：文件不存在／文件为空／格式不对／服务端不认（过期，需重新登一次）／服务端不可达（稍后重试，别反复重登）。',
    parameters: {
      session_file: {
        type: 'string',
        description: '本地文件绝对路径（推荐）：文件内容就是会话值。值不进对话记录。',
      },
      session_value: {
        type: 'string',
        description: '直接传会话值本身（兜底；会留在对话记录里，尽量改用 session_file）。',
      },
    },
    execute: async (args) => {
      const a = args || {}
      const fileIn = typeof a.session_file === 'string' ? a.session_file.trim() : ''
      const valueIn = typeof a.session_value === 'string' ? a.session_value.trim() : ''
      const CMD = 'account login（浏览器授权路）'

      if (fileIn && valueIn) {
        return clean({
          ok: false, command: CMD, exitCode: 2,
          error: {
            kind: 'usage',
            message: 'session_file 与 session_value 只能给一个：优先用 session_file（值不进对话记录），另一个留空。',
          },
        })
      }
      if (!fileIn && !valueIn) {
        return clean({
          ok: false, command: CMD, exitCode: 2,
          error: {
            kind: 'usage',
            message: '需要 session_file 或 session_value 之一：推荐让用户把会话值存成一个本地文件、把文件路径给你（session_file，值不进对话记录）；兜底才让用户直接贴值（session_value）。',
          },
        })
      }

      // 文件名容错：允许 `~/` 写法
      let filePath = fileIn
      if (filePath.startsWith('~/')) filePath = join(homedir(), filePath.slice(2))

      let value = ''
      let source = ''
      if (filePath) {
        let raw = ''
        try {
          raw = readFileSync(filePath, 'utf8')
        } catch (e) {
          const code = String((e && e.code) || 'READ_FAILED')
          if (code === 'ENOENT') {
            return clean({
              ok: false, command: CMD, exitCode: 2,
              error: {
                kind: 'session_file_not_found',
                message: `找不到这个文件：${filePath}。请让用户确认路径（要绝对路径、别带多余引号），或重新把会话值存一次。`,
              },
            })
          }
          return clean({
            ok: false, command: CMD, exitCode: 2,
            error: {
              kind: 'session_file_unreadable',
              message: `这个文件读不了：${filePath}（${code}）。请让用户把会话值另存成一个纯文本文件（例如 ~/Desktop/daniel-session.txt）再把路径给你。`,
            },
          })
        }
        value = tidySessionValue(raw)
        if (!value) {
          return clean({
            ok: false, command: CMD, exitCode: 2,
            error: {
              kind: 'session_file_empty',
              message: `这个文件是空的（或只有空白）：${filePath}。请让用户把浏览器里 app_session_id 那一行的整格 Value 存进这个文件，再给一次路径。`,
            },
          })
        }
        source = 'file'
      } else {
        value = tidySessionValue(valueIn)
        if (!value) {
          return clean({
            ok: false, command: CMD, exitCode: 2,
            error: { kind: 'empty_session', message: 'session_value 是空的：请让用户重新复制 app_session_id 那一行的整格 Value。' },
          })
        }
        source = 'inline'
      }

      if (!sessionShapeOk(value)) {
        return clean({
          ok: false, command: CMD, exitCode: 2,
          error: {
            kind: 'invalid_session_format',
            message: '这个值不是一条会话值（格式不对）：应复制浏览器里 app_session_id 那一行的整格 Value（形如 xxx.yyy.zzz）。' +
              '位置：开发者工具 → Application → Storage → Cookies → https://daniel-agent.com → 行 app_session_id 的 Value 整格。',
          },
          note: source === 'file' ? `会话值没有写进任何地方；那个文件还在原处：${filePath}，改好内容后可以直接再调一次。` : undefined,
        })
      }

      // 真跑：值只走 stdin
      const r = await runDanielLogin(cfg, value)
      const fileNote = source === 'file'
        ? `会话值是从文件读的。那个文件仍留在原处：${filePath}（里面是凭据）——建议你用完自己删掉它，本工具不替你删任何文件。`
        : '这次是把会话值直接贴进来的：它已经进入对话记录，建议删掉那条消息、以后改用「存成本地文件再给路径」的方式。'

      if (!r.ok) {
        const f = classifyLoginFailure(r)
        const msg = scrubSecret(f.message, value)
        // 口径统一：用法／格式类错误一律退出码 2（不论是在插件预检挡下的，还是 CLI 形态校验挡下的）
        const code = (f.kind === 'invalid_session_format' || f.kind === 'empty_session') ? 2 : (r.exitCode || 1)
        return clean({
          ok: false, command: CMD, exitCode: code,
          data: prune({ 已登录: false, 下一步: msg }),
          error: { kind: f.kind, message: msg },
          note: source === 'file' ? fileNote : undefined,
        })
      }

      // 回读：登录完立刻确认"到底登上了没有"（不信命令自己的话说成功）
      const back = await readbackLogin(cfg)
      const loggedPath = (r.data && r.data.readback && r.data.readback.detail && r.data.readback.detail['会话文件']
        && r.data.readback.detail['会话文件']['路径']) || back.会话文件落点

      if (!back.已登录) {
        return clean({
          ok: false, command: CMD, exitCode: 1,
          data: prune({
            已登录: false,
            账号: back.账号,
            状态说明: back.状态说明 || '会话已写入，但回读没有确认登录通过',
            会话文件落点: loggedPath,
            下一步: scrubSecret(back.下一步 || '再试一次：让用户在浏览器里重新登录后重新复制会话值；若连续不成，先确认这台机器能打开 daniel-agent.com。', value),
          }),
          error: {
            kind: 'readback_not_authenticated',
            message: '会话写进去了，但回读登录状态没有通过 —— 先不要急着反复重登，过一会儿用 daniel_status 再看一次。',
          },
          note: source === 'file' ? fileNote : undefined,
        })
      }

      return clean({
        ok: true, command: CMD, exitCode: 0,
        data: prune({
          已登录: true,
          账号: back.账号,
          状态说明: '登录成功：会话已校验并落盘，回读确认是这个账号',
          会话文件落点: loggedPath,
        }),
        note: fileNote,
      })
    },
  }))

  /* 品牌建档前置流程（specs/BRAND-BOOTSTRAP.md）：两段式——先出计划给用户确认，
   * 用户点头后带 checkout:true 再真建；建完必须回读校验。 */
  ctx.tools.register(tool({
    name: 'daniel_brand_setup',
    description:
      '[Daniel] **品牌建档的前置流程**：账号下还没有品牌（或没有品类设置）时用它，不要套用任何默认品牌。\n' +
      '**先检测再说**：发现当前账号下没有品牌时，第一句话就要讲清「当前账号下还没有品牌，需要先创建一个品牌并完成对应的品类设置，检索才准」，然后再给计划。\n' +
      '**两段式，第一段绝不写数据**：先只给计划——把要建的品牌名、目标市场、品类关键词、竞品列给用户看，' +
      '并列出还缺哪些必填项（品牌名／官网或主推产品／目标市场），等用户确认。\n' +
      '用户明确说「就用这份建档」后才带 `checkout: true` 调一次真正创建，然后回读校验。\n' +
      '**禁止**用它凭空建一个用户没确认过的品牌；也**禁止**在缺必填项时硬建。\n' +
      '🔴 简介写法（有材料时必须按这个写）：一段话，依次说清①是什么产品 ②卖给谁/用在哪 ③和同类比差异点 ④怎么卖（渠道/订阅/价格带）。' +
      '只用用户给的材料与官网事实，**不许写"致力于/领先/赋能"这类空话**，也不许把参数罗列当简介。',
    parameters: {
      workspace: { type: 'number', description: '建到哪个工作区（不给就用当前工作区）' },
      name: { type: 'string', description: '品牌名（必填项之一）' },
      description: { type: 'string', description: '品牌简介：一段话说清是什么/卖给谁/差异点/怎么卖。有了它就一起写进品牌档案。' },
      countries: { type: 'string', description: '目标市场国家代码，英文逗号分隔（如 US,CA,GB）' },
      category: { type: 'string', description: '品类（如 robot lawn mower）' },
      keywords: { type: 'string', description: '品类关键词，英文逗号分隔（最多 5 个建议）' },
      competitors: { type: 'string', description: '竞品："名称:关键词1|关键词2;名称2:关键词"' },
      sampleCost: { type: 'number', description: '样品价（整数，美元）' },
      checkout: { type: 'boolean', description: '用户已确认：true 才真正创建（默认 false，只出计划）' },
    },
    execute: async (args) => {
      const name = String((args && args.name) || '').trim()
      const countries = String((args && args.countries) || '').trim()
      const category = String((args && args.category) || '').trim()
      const keywords = String((args && args.keywords) || '').trim()
      const competitors = String((args && args.competitors) || '').trim()
      const description = String((args && args.description) || '').trim()
      const workspace = args && args.workspace ? Number(args.workspace) : undefined

      const missing = []
      if (name === '') missing.push('品牌名')
      if (countries === '') missing.push('目标市场')

      if (missing.length > 0) {
        return {
          ok: false,
          还没到可以建档的程度: true,
          缺: missing,
          下一步: `只问用户缺的这一项：${missing.join('、')}。不要自己编一个值。`,
        }
      }

      // 已存在同名品牌就不重复建（跨工作区口径，避免建出重复档案）
      const listArgs = ['brands', 'list', '--limit', '100000']
      if (workspace !== undefined) listArgs.push('--workspace', String(workspace))
      const listed = await runDaniel(cfg, listArgs)
      const rows = listed.ok && listed.data && Array.isArray(listed.data.brands) ? listed.data.brands : []
      const existing = rows.find((row) => String(row && row.name || '').trim() === name)

      if (existing) {
        return {
          ok: true,
          已存在: true,
          品牌: name,
          品牌编号: existing.id ?? existing.brandId ?? null,
          工作区: existing.workspaceId ?? workspace ?? null,
          下一步: '不用建档；直接按这个品牌继续（检索、看声量、报价都可以）。',
        }
      }

      const plan = {
        品牌: name,
        目标市场: countries,
        ...(category === '' ? {} : { 品类: category }),
        ...(keywords === '' ? {} : { 品类关键词: keywords }),
        ...(competitors === '' ? {} : { 竞品: competitors }),
        ...(workspace === undefined ? {} : { 工作区: workspace }),
      }

      if (args && args.checkout !== true) {
        return {
          ok: true,
          需要用户确认: true,
          计划: plan,
          说明: '这只是计划，**还没有写任何数据**。把上面这份内容原样给用户看，问一句「就按这份建档吗？」，等明确确认后再带 checkout:true 调一次。',
          还建议补: [
            ...(category === '' ? ['品类（一句话即可，我来归纳关键词）'] : []),
            ...(keywords === '' ? ['品类关键词（不给就从品类推导）'] : []),
            ...(competitors === '' ? ['竞品 3–5 个（不给就按品类反查）'] : []),
          ],
        }
      }

      const createArgs = ['brands', 'create', '--name', name, '--target-countries', countries, '--confirm']
      if (description !== '') createArgs.push('--description', description)
      if (category !== '') createArgs.push('--category', category)
      if (keywords !== '') createArgs.push('--industry-keywords', keywords)
      if (competitors !== '') createArgs.push('--competitors', competitors)
      if (args && typeof args.sampleCost === 'number') createArgs.push('--sample-cost', String(Math.round(args.sampleCost)))
      if (workspace !== undefined) createArgs.push('--workspace', String(workspace))

      const created = await runDaniel(cfg, createArgs)
      if (!created.ok) {
        return {
          ok: false,
          没建成: true,
          卡在哪: String((created.error && (created.error.message || created.error.kind)) || '创建接口返回失败'),
          下一步: '把这句话原样告诉用户，不要改写成「已完成」。',
        }
      }

      // 回读校验：建完必须真能查到，否则等于没建成
      const verifyArgs = ['brands', 'list', '--limit', '100000']
      if (workspace !== undefined) verifyArgs.push('--workspace', String(workspace))
      const verified = await runDaniel(cfg, verifyArgs)
      const vRows = verified.ok && verified.data && Array.isArray(verified.data.brands) ? verified.data.brands : []
      const found = vRows.find((row) => String(row && row.name || '').trim() === name)
      if (!found) {
        return {
          ok: false,
          没建成: true,
          卡在哪: '创建接口回了成功，但回读列表里查不到这个品牌',
          下一步: '如实告诉用户「记录没落下来，需要重试或找技术支持」，不要报成功。',
        }
      }

      return {
        ok: true,
        建好了: true,
        品牌: name,
        品牌编号: found.id ?? found.brandId ?? null,
        工作区: found.workspaceId ?? workspace ?? null,
        回读: '已在校验列表里查到该品牌',
        下一步: '按用户裁决：建档完成后**不自动开始检索**，等用户给下一步指令；若用户同一句里带了检索需求，再确认一次口径才开始。',
      }
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_brands_list',
    description:
      '[Daniel] 列出账号可见的品牌，**秒级（约 1 秒，读本地索引）**。可按工作区过滤：问「某工作区有哪些品牌」时传 workspace。' +
      '返回里带 indexBuiltAt（索引构建时间）——请把该时间一并告诉用户，**不要**为了让数据"更新"而触发刷新（刷新约 1 分钟起，必须由用户明确同意）。' +
      `📄 品牌清单**显式分页**（默认 ${PAGE_DEFAULT} 个、上限 ${PAGE_MAX}，可传 offset）：带「总行数／本页行数／还有更多／下一页 offset／已截断」；` +
      '还有更多就按下一页 offset 继续取，不要把第一页当全部。' +
      '品牌可选：这个清单本来就是跨品牌口径，不选品牌也能看。',
    parameters: {
      workspace: { type: 'number', description: '只看某个工作区（如 90002）' },
      offset: { type: 'number', description: '从第几个品牌开始（默认 0）：与 limit 配合翻页' },
      limit: { type: 'number', description: `本页返回多少个品牌（默认 ${PAGE_DEFAULT}，上限 ${PAGE_MAX}）` },
    },
    execute: async (args) => {
      /* 取数口一次拿全（CLI 默认只回 200，插件过去又默认 20，两者都会让人以为"就这么多"）：
       * 先按足够大的 limit 取回，再在插件里显式分页；总数因此是真的。 */
      const a = ['brands', 'list', '--limit', '100000']
      if (args && args.workspace) a.push('--workspace', String(args.workspace))
      const r = await runDaniel(cfg, a)
      /* 品牌可选：这个清单本身就是跨品牌口径（不需要先选品牌）。 */
      const base = r.ok && r.data
        ? {
            ...brandList(r.data),
            口径: '跨品牌',
            说明: '这个清单不分品牌：没有指定品牌也能看；要看某个品牌的档案，把名字或编号给我即可。',
            ...(r.data && r.data.source === 'index'
              ? { 数据说明: `这份来自本地索引（构建于 ${String(r.data.indexBuiltAt ?? '未知')}），不是实时数据；要实时请重新登录后重试。` }
              : {}),
          }
        : null
      const view = base
        ? paginateLists(base, {
            offset: args && args.offset,
            limit: args && args.limit,
            nextParams: (field, page) => ({
              列表字段: field,
              offset: page['下一页 offset'],
              limit: page.limit,
              用法: `daniel_brands_list({ ${(args && args.workspace ? `workspace: ${Number(args.workspace)}, ` : '')}offset: ${page['下一页 offset']}, limit: ${page.limit} })`,
            }),
          })
        : null
      // 取数失败不能降级成"0 个品牌"：缺凭据/无权限/网络错误必须原样报出来，
      // 否则用户会拿到一个看起来正常的空结果（2026-11-26 真实事故）。
      if (!r.ok) {
        const raw = String(JSON.stringify(r.error ?? {}) + ' ' + String(r.stderr ?? ''))
        if (/Workspace access required|403/.test(raw)) {
          return {
            ok: false,
            exitCode: r.exitCode ?? 1,
            取数失败: true,
            错误: '403 Workspace access required',
            说明: '当前登录会话没有这个工作区的访问权：客户端的会话是在工作区分配之前签发的，服务端不放行。',
            下一步: '请重新登录 Daniel（退出登录后再登录）以重新签发会话，然后重试；不要用本地索引的数字代替实时结果。',
          }
        }
        const kind = String((r.error && (r.error.kind || r.error.message)) || '接口失败')
        const hint = /unauthenticated|credential|登录|凭据/i.test(kind)
          ? '本机账号凭据缺失或过期，需要重新登录 Daniel 后再查。'
          : /forbidden|permission|权限/i.test(kind)
            ? '当前账号对这个工作区没有读取权限，请确认是否已被分配该工作区。'
            : '接口返回失败，不要把它当成"0 个品牌"。'
        return {
          ok: false,
          exitCode: r.exitCode ?? 1,
          取数失败: true,
          错误: kind,
          说明: hint,
          下一步: '如实告诉用户"这次没取到"，并给出上面的原因；不要给数字。',
        }
      }
      return finish('daniel_brands_list', args, clean({ ok: r.ok, command: 'brands list', exitCode: r.exitCode, data: view, error: r.error }))
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_brand_view',
    description:
      '[Daniel] 看**某个品牌的业务档案**（品类、目标市场、行业关键词、竞品、样品价、简介），**已翻译成业务语言**：' +
      '竞品只给「名称＋该竞品覆盖的品类关键词」，不暴露系统内部字段。' +
      '需要核对"落库的到底是什么"时用这个工具，然后把业务字段讲给用户即可。' +
      '品牌可选：没给品牌不报错，会先列出可选的品牌清单。',
    parameters: {
      brand: { type: 'string', description: '品牌名或品牌编号（可选）：不传＝跨品牌口径，会先给可选的品牌清单' },
    },
    execute: async (args) => {
      const brand = String((args && args.brand) || '').trim()
      /* 品牌可选（v6）：没给品牌不报错、不拦，先按跨品牌口径把可选品牌列出来。
       * 取清单本身失败也不把这次调用判错——用户直接说个品牌名就能继续。 */
      if (!brand) {
        let picks = null
        try {
          const lr = await runDaniel(cfg, ['brands', 'list', '--limit', '200'])
          if (lr.ok && lr.data) picks = brandList(lr.data).品牌
        } catch { picks = null }
        return clean({
          ok: true,
          command: 'brands list（未指定品牌）',
          exitCode: 0,
          data: {
            口径: '跨品牌',
            说明: '没指定品牌：这是跨品牌口径下的品牌清单；要看某个品牌的档案，把品牌名或编号给我就行。'
              + '（这里最多列 200 个；要完整清单用 daniel_brands_list，它按页返回总数与下一页 offset。）',
            ...(picks && picks.length
              ? { 可选品牌数: picks.length, 可选品牌: picks }
              : { 取数说明: '品牌清单这次没取到，直接告诉我品牌名或编号也可以。' }),
            回答提示: '先让用户挑一个品牌（或直接说出品牌名），再读它的档案；没有品牌时不要编造品牌字段。',
          },
        })
      }
      const r = await runDaniel(cfg, ['brands', 'show', '--brand', brand])
      const raw = (r.data && (r.data.brand || r.data)) || null
      const view = brandView(raw)
      return clean({
        ok: Boolean(r.ok && view),
        command: `brands show ${brand}`,
        exitCode: r.exitCode,
        data: view ? { 口径: '单品牌', 品牌: view, 回答提示: '用业务语言复述：品类、目标市场、行业关键词数量与示例、竞品名单与各自关键词；不要说字段名或接口。' } : null,
        error: r.error,
      })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_brand_count',
    description:
      '[Daniel] **回答「某个工作区有多少个品牌」就调这个：默认走实时口径（直连接口，约 1 秒，与 Daniel 网页端一致，不读索引、不重建索引）**。' +
      '返回 count、品牌清单、source（live＝实时／index＝回落的索引）、以及耗时。' +
      '仅当 source=index 时，才需要把 indexBuiltAt 一并告诉用户。' +
      '**不要**为"要更新"而重建索引：`--refresh` 要 1 分钟起，必须用户明确同意。' +
      '**不用先选品牌**：数的是这个工作区下的全部品牌。',
    parameters: {
      workspace: { type: 'number', required: true, description: '工作区编号（如 jack=90002）' },
    },
    execute: async (args) => {
      const ws = Number(args.workspace)
      // ① 实时优先：直连 brands.list（与 web 端一致，约 1 秒，不读索引、不重建索引）
      let live = { ok: false, error: { message: 'worker 不可用' } }
      try {
        const d = await callWorker(cfg, 'brands', { workspace: ws })
        live = { ok: true, data: { count: d.count, brands: d.brands, route: d.route, elapsedMs: Math.round((d.seconds || 0) * 1000) } }
      } catch (e) {
        live = await runLive(cfg, ws)   // 兜底：一次性进程
      }
      if (live.ok && live.data) {
        return clean({
          ok: true,
          command: `品牌计数（工作区 ${ws}）`,
          exitCode: 0,
          data: {
            工作区编号: ws,
            数量: live.data.count,
            品牌: (live.data.brands || []).map((b) => ({ 品牌名: b.name, 品牌编号: b.id })),
            口径: '实时（与网页端一致，未读本地索引）',
            品牌口径: '跨品牌',
            说明: '数的是这个工作区下的全部品牌，不用先选品牌。',
            耗时毫秒: live.data.elapsedMs ?? null,
          },
        })
      }
      // ② 回落：本地索引（离线／接口不可达时），并明确标注数据时点
      const r = await runDaniel(cfg, ['brands', 'list', '--workspace', String(ws)])
      const d = r.data || {}
      const brands = d.brands || []
      return clean({
        ok: r.ok,
        command: `brands list --workspace ${ws}（实时失败，回落索引）`,
        exitCode: r.exitCode,
        data: {
          工作区编号: ws,
          数量: d.count ?? brands.length,
          品牌: brands.map((b) => ({ 品牌名: b.name, 品牌编号: b.id, 所属工作区: b.workspaceName })),
          口径: '本地索引（实时接口未通）',
          品牌口径: '跨品牌',
          数据时点: d.indexBuiltAt ?? null,
          说明: '这个工作区下的全部品牌，不用先选品牌；请把数据时点一并告知用户。',
        },
        error: r.error,
      })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_skills_list',
    description: '[Daniel] 列出随包分发的营销能力域（8 束）与工序统计。不需要登录。',
    parameters: {},
    execute: async () => {
      const r = await runDaniel(cfg, ['skills', 'list'])
      return clean({ ok: r.ok, command: 'skills list', exitCode: r.exitCode, data: r.data ? skillsList(r.data) : null, error: r.error })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_skills_read',
    description: '[Daniel] 读某一束能力的切片清单或正文（判断标准原文）。不需要登录。',
    parameters: {
      skill: { type: 'string', required: true, description: '能力域名，如 kol-screening' },
      section: { type: 'number', description: '切片号（不给则返回切片清单）' },
    },
    execute: async (args) => {
      const a = ['skills', 'read', '--name', String(args.skill)]
      if (args && args.section) a.push('--section', String(args.section))
      const r = await runDaniel(cfg, a)
      return clean({ ok: r.ok, command: 'skills read', exitCode: r.exitCode, data: r.data ? trimSkillsRead(r.data) : null, error: r.error })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_run',
    description:
      '[Daniel] 任意**只读**子命令直通（如 ["brands","show","--brand","3690002"]）。写命令请改用 daniel_write_plan → daniel_write_commit 两段式。' +
      '🔴 **跑 sov／intel 之前先确认口径**：`sov overview`／`sov brand-videos` 是**曝光播放份额**，`sov seo-*` 是**SEO 关键词排名**，`intel *` 是**行动中心**。' +
      '没听清用户要看哪个（或同一句里两口径的词都出现）时，先问一句「你要看的是搜索排名口径（SEO）、播放口径（曝光），还是行动中心的待办？」；' +
      '确认后把口径传进 `口径`（seo_sov／exposure_sov／action_center）。缺口径或口径与命令不符时**本工具一次请求都不发**，返回 `需要确认`（三个选项）。' +
      '这条闸只管 sov／intel；其它模块照旧。' +
      '📈 **SEO 口径就是这三条子命令（都走本工具的 argv，命令一直存在，不许说「Daniel 没开放 SEO 接口」）**：' +
      '① `["sov","seo-weeks","--brand","3690002"]` → 这个市场有哪些周快照、各周关键词数；' +
      '② `["sov","seo-heatmap","--brand","3690002","--country","US"]` → 某一周「关键词 × 品牌」的最佳排名（**不带 `--week` 时自动取最新一周**，返回 `采用周次`＋`为什么用这一周`）；' +
      '③ `["sov","seo-keyword","--brand","3690002","--keyword","ai glasses review"]` → 单个关键词的排名明细（**`--keyword` 必填**，不要拿 `--week` 代替）。' +
      '品牌名在多个工作区重名时会报「多个工作区命中」：改用报错里列出的 brandId 重试，**不要**把重名当成"没有这个能力"。' +
      '要「关键词 × 全部品牌」的完整明细、分页或导出 CSV，优先用 `daniel_seo_sov`（同样的数据，一次给全）。' +
      '📈 `sov seo-heatmap` 会自动补齐：没带 `--week` 时先读 `seo-weeks` 取最新一周，返回 `采用周次`＋`为什么用这一周`＋`图表`＋分页明细；' +
      '要翻页在 argv 里带 `--offset 50`（从 0 起）／`--limit 50`（默认 50，上限 200），返回 `总行数`／`还有更多`／`下一页 offset`；' +
      '要完整数据带 `--export`（把整份「关键词 × 品牌」明细写成 CSV 到数据落点，返回 `导出路径` 与 `行数`）。' +
      '📄 **其它列表型命令也分页**：data 里每个顶层列表都带 `总行数`／`本页行数`／`还有更多`／`下一页 offset`／`已截断`；' +
      '默认每页 50、上限 200，用工具参数 `offset`／`limit` 翻页（不要因为在第一页没看到就断言"系统没有"）。' +
      '🔴 明细还有更多时必须写出「下一页 offset=X」或导出文件路径，不许只感慨数据多、却不给具体参数；' +
      '`sov seo-heatmap` 整周为空时照实说「这一周没有排名数据」，不推给系统能力，也不说「Daniel 没开放／系统未提供」——能力有无以工具的实际返回为准。',
    parameters: {
      argv: { type: 'array', required: true, items: { type: 'string' }, description: '子命令与参数' },
      '口径': {
        type: 'string',
        enum: ['seo_sov', 'exposure_sov', 'action_center'],
        description: '口径确认（仅 sov／intel 需要）：seo_sov＝搜索排名（sov seo-*）；exposure_sov＝播放份额（sov overview／brand-videos）；action_center＝行动中心（intel *）。缺口径时只回「需要确认」，不取数。',
      },
      offset: {
        type: 'number',
        description: '列表从第几条开始（默认 0）：顶层列表统一按这个 offset 切页，返回带「下一页 offset」；SEO 热力图同样支持。',
      },
      limit: {
        type: 'number',
        description: `每页条数（默认 ${PAGE_DEFAULT}，上限 ${PAGE_MAX}；超过按上限取）：顶层列表与 SEO 明细共用这个口径。`,
      },
      user_approved_refresh: {
        type: 'boolean',
        description: '仅当命令带 --refresh（重建索引，约 1 分钟起）时使用：必须先向用户说明代价并取得明确同意，才可置 true。',
      },
    },
    execute: async (args) => {
      const argv = (args && args.argv) || []
      if (!argv.length) return clean({ ok: false, command: 'run', exitCode: 2, error: { kind: 'usage', message: 'argv 不能为空' } })
      /* SEO 热力图：把插件级查看选项（--offset／--limit／--export）从 argv 里取走，
       * 不传给 CLI；同时记下这是热力图，后面要补「采用周次／图表／分页明细」。 */
      const isSeoHeatmap = String(argv[0] || '').toLowerCase() === 'sov' && String(argv[1] || '').toLowerCase() === 'seo-heatmap'
      const seoViewFlags = isSeoHeatmap ? takeSeoViewFlags(argv) : { argv: argv.map(String), offset: 0, limit: 50, exportCsv: false }
      /* 兼容直接调用方用 args.offset／args.limit／args.export 传分页/导出（工具签名不变）。 */
      const argOffset = Number(args && (args.offset ?? args['偏移']))
      const argLimit = Number(args && (args.limit ?? args['每页']))
      const seoPageOffset = Number.isFinite(argOffset) && argOffset >= 0 ? Math.floor(argOffset) : seoViewFlags.offset
      const seoPageLimit = Number.isFinite(argLimit) && argLimit > 0 ? Math.min(PAGE_MAX, Math.floor(argLimit)) : seoViewFlags.limit
      const seoWantExport = seoViewFlags.exportCsv || Boolean(args && (args.export === true || args.exportCsv === true || args['导出'] === true))
      let runArgv = seoViewFlags.argv
      // 防护：索引重建（--refresh）是 1 分钟起的重活，必须由用户明确同意，插件不代劳
      const wantsRefresh = argv.map(String).includes('--refresh')
      if (wantsRefresh && !(args && args.user_approved_refresh === true)) {
        return clean({
          ok: false, command: argv.join(' '), exitCode: 2,
          error: {
            kind: 'refresh_needs_user_consent',
            message: '重建索引（--refresh）约需 1 分钟起，属重量级操作：请先向用户说明代价并取得明确同意后再执行；日常查询请直接用缓存结果（秒级）并注明索引时间。',
          },
        })
      }
      /* ── 口径确认闸（先于任何 CLI 调用）：sov／intel 缺口径就不取数。 ── */
      const cal = caliberOfArgv(argv)
      if (cal.gated) {
        const explicit = String((args && (args['口径'] ?? args.caliber)) || '').trim()
        if (!explicit) {
          return prune({ ...needCaliber({ argv: argv.map(String) }), 回答纪律: ANSWER_POLICY })
        }
        const chk = checkCaliber(explicit, cal.required)
        if (!chk.ok) {
          return prune({ ...chk.error, command: argv.join(' '), 回答纪律: ANSWER_POLICY })
        }
      }
      /* ── SEO 热力图：未指定 --week 时先读 seo-weeks，取最新一周再取热力图。 ──
       * 周列表为空 = 还没跑过这份报告（返回「需要先跑一份」，沿用既有口径）；
       * 周列表有值 = 明确取最新一周，返回里写「采用周次」与「为什么用这一周」。 */
      let seoWeek = ''
      let seoWeekInfo = null
      if (isSeoHeatmap) {
        const brandArg = flagValueOf(runArgv, '--brand')
        const countryArg = flagValueOf(runArgv, '--country')
        const givenWeek = flagValueOf(runArgv, '--week')
        if (givenWeek) {
          seoWeek = givenWeek
          seoWeekInfo = {
            采用周次: givenWeek,
            为什么用这一周: `你指定了周次 ${givenWeek}，按指定周次取。`,
          }
        } else {
          const probe = await runDaniel(cfg, ['sov', 'seo-weeks', ...(brandArg ? ['--brand', brandArg] : []), ...(countryArg ? ['--country', countryArg] : [])])
          if (probe.ok && !hasSeoReport(probe.data)) {
            return finish('daniel_run', args, prune({
              ok: false,
              exitCode: 3,
              回答纪律: ANSWER_POLICY,
              command: runArgv.join(' '),
              ...needFirstRun({
                code: 'seo_sov', brand: brandArg, country: countryArg,
                reason: 'SEO 周快照是 0 周（这个市场下还没跑过 SEO 采集）',
                probe: { 说明: 'sov seo-weeks 返回 0 周快照' },
              }),
              引用纪律: CITE_RULE,
            }))
          }
          if (probe.ok) {
            const latest = latestSeoWeek(probe.data)
            if (latest.周次) {
              seoWeek = latest.周次
              runArgv = [...runArgv, '--week', seoWeek]
              seoWeekInfo = {
                采用周次: latest.周次,
                为什么用这一周: `你没指定周次，按 sov seo-weeks 返回的 ${latest.周次数} 个周快照取最新一周（接口按新→旧返回；本次取 ${latest.周次}）。`,
                可选周次: latest.可选周次,
              }
            }
          }
        }
      }

      const r = await runDaniel(cfg, runArgv.map(String))
      if (r.exitCode === 3) {
        return clean({
          ok: false, command: runArgv.join(' '), exitCode: 3,
          error: {
            kind: 'write_needs_plan',
            message: '这是写操作：请先用 daniel_write_plan 生成计划交用户确认，再用 daniel_write_commit 执行。',
          },
        })
      }

      /* ── SEO 热力图：不直通原始矩阵，改成「图表 ＋ 可分页明细 ＋ 可导出 CSV」。
       * 原始矩阵 40×8=320 个格，直通会被出口 scrub() 截到 30 个元素，用户永远看不到全量。 */
      if (isSeoHeatmap && r.ok) {
        const d = r.data && typeof r.data === 'object' ? r.data : {}
        const built = buildSeoStructure(d, {
          brand: d['本品牌'] || flagValueOf(runArgv, '--brand'),
          country: flagValueOf(runArgv, '--country'),
          week: seoWeek,
        })
        const empty = built.空
        const respWeek = String(d['周次'] ?? d.weekOf ?? '').trim()
        if (respWeek) {
          if (!seoWeek) seoWeek = respWeek
          if (!seoWeekInfo) {
            seoWeekInfo = {
              采用周次: respWeek,
              为什么用这一周: `你没指定周次，按热力图返回的周次取（${respWeek}）。`,
            }
          } else if (!seoWeekInfo['采用周次']) {
            seoWeekInfo['采用周次'] = respWeek
          }
        }
        const rows = empty ? [] : seoRowsOf(d, { week: seoWeek })
        const page = pageSeoRows(rows, { offset: seoPageOffset, limit: seoPageLimit })
        const notes = ['数字来自 Daniel 接口，原样输出，不要改写']
        if (empty) notes.push(seoEmptyText(built.keywordCount))
        notes.push('明细按最佳排名升序、空值排最后；一行一个「关键词 × 品牌」')
        if (page.还有更多) notes.push(`明细还有更多：下一页 offset=${page['下一页 offset']}（limit=${page.limit}）`)

        let seoExport = null
        if (seoWantExport) {
          try {
            const exp = writeSeoExportCsv(root, rows, { brand: d['本品牌'] || flagValueOf(runArgv, '--brand'), week: seoWeek })
            seoExport = { 导出路径: exp.导出路径, 行数: exp.行数 }
            notes.push(`完整明细已导出 CSV（行数=${exp.行数}）：${exp.导出路径}`)
          } catch (e) {
            notes.push(`完整明细导出没写成：${String((e && e.message) || e)}；明细仍可按下页 offset 继续取`)
          }
        }

        const seoData = {
          ...seoDataView(d, page.总行数),
          明细: page.明细,
          offset: page.offset,
          limit: page.limit,
          总行数: page.总行数,
          还有更多: page.还有更多,
          ...(page['下一页 offset'] !== undefined ? { '下一页 offset': page['下一页 offset'] } : {}),
          分页: page.分页,
          图表明细: built.明细,
          ...(built.chart ? { 图表: built.chart } : {}),
          ...(seoWeekInfo ? seoWeekInfo : {}),
          ...(empty ? { 说明: seoEmptyText(built.keywordCount) } : {}),
        }
        return finish('daniel_run', args, prune({
          ok: !empty,
          exitCode: empty ? 1 : 0,
          回答纪律: `${ANSWER_POLICY} 明细已分页：还有更多时必须给出「下一页 offset=X」，或直接用导出文件路径；不许只感慨数据多、却不给具体参数。`,
          command: runArgv.join(' '),
          data: seoData,
          ...(built.chart ? { 图表: built.chart } : {}),
          ...(seoWeekInfo ? seoWeekInfo : {}),
          数据条数: page.总行数,
          明细: page.明细,
          offset: page.offset,
          limit: page.limit,
          总行数: page.总行数,
          本页行数: page.本页行数,
          还有更多: page.还有更多,
          ...(page['下一页 offset'] !== undefined ? { '下一页 offset': page['下一页 offset'] } : {}),
          分页: page.分页,
          图表明细: built.明细,
          ...(empty ? { 说明: `${seoEmptyText(built.keywordCount)}。` } : { 说明: notes.join('；') }),
          ...(seoExport ? seoExport : {}),
          ...caliberBlock('seo_sov'),
          引用纪律: CITE_RULE,
        }))
      }
      // 出口统一过 prune()：直通会把 CLI 原始数据整段透传，其中可能含 null —— 宿主对返回值做
      // 严格校验，含 null 会报 value is not lossless JSON，整次调用直接失败。缺失项一律不出现。
      /* 🔴 列表不再静默截断：scrub() 只清内部键，不切数组；切页统一交给 paginateLists()。
       * 每个顶层列表都带「总行数／本页行数／还有更多／下一页 offset／已截断」，默认 50、上限 200。 */
      const genericData = r.data ? prune(scrub(r.data)) : null
      const pagedData = genericData
        ? paginateLists(genericData, {
            offset: args && (args.offset ?? args['偏移']),
            limit: args && (args.limit ?? args['每页']),
            nextParams: (field, page) => ({
              列表字段: field,
              offset: page['下一页 offset'],
              limit: page.limit,
              用法: `daniel_run({ argv: ${JSON.stringify(runArgv.map(String))}, offset: ${page['下一页 offset']}, limit: ${page.limit} })`,
            }),
          })
        : null
      /* 键顺序与 clean() 逐字一致（ok→exitCode→回答纪律→command→data→error）：基线是**字节层**比对，
       * 顺序变了也会被判成输出漂移，而这不是契约变化。口径三块追加在最后。 */
      return finish('daniel_run', args, prune({
        ok: r.ok,
        exitCode: r.exitCode,
        回答纪律: ANSWER_POLICY,
        command: runArgv.join(' '),
        ...(pagedData ? { data: pagedData } : {}),
        ...(r.error ? { error: r.error } : {}),
        // 分页摘要同时放在返回体顶层：模型不必下钻 data 也能看到「还有更多」，避免又答成"只有这些"。
        ...(pagedData && typeof pagedData['总行数'] === 'number'
          ? {
              总行数: pagedData['总行数'],
              本页行数: pagedData['本页行数'],
              还有更多: pagedData['还有更多'],
              ...(pagedData['下一页 offset'] !== undefined ? { '下一页 offset': pagedData['下一页 offset'] } : {}),
              已截断: pagedData['已截断'],
              已返回: pagedData['已返回'],
              总数: pagedData['总数'],
              分页说明: pagedData['分页说明'],
            }
          : {}),
        ...(cal.gated ? { ...caliberBlock(cal.required), 引用纪律: CITE_RULE } : {}),
      }))
    },
  }))

  /* ── SEO 声量份额：一个工具走完「周次 → 热力图 → 分页明细 → 导出」───────
   *
   * 为什么单开一个工具（而不是继续让模型拼 `sov seo-*`）：
   *   `sov seo-weeks` / `seo-heatmap` / `seo-keyword` 是三步组合（先看有哪些周、
   *   再按周取「关键词 × 品牌」矩阵、要单关键词还得带 `--keyword`）。实测模型只跑第一步
   *   就下结论「Daniel 没开放 SEO 读取接口」；热力图整周为空时又答成「系统未返回数据」。
   *   这里把这条链一次包完，并固定返回：采用周次／为什么用这一周／图表／分页明细／总数／
   *   导出路径／字段清单／本口径缺失 —— 模型不需要再猜子命令，也没有「猜错就说没能力」的空间。
   */
  ctx.tools.register(tool({
    name: 'daniel_seo_sov',
    description:
      '🔴 SOV 的执行边界：**一次调用就算本品 + 该品牌已登记的全部竞品**（竞品配在品牌名下，不需要给竞品单独建品牌，也不要按"每家单独跑"绕路）。' +
      '用户说"看我品和主要竞品的声量对比"时，这是**一次 SOV 调用**，不是多品牌跨品牌请求，更不是权限问题；' +
      '只有确实缺权限/缺品类设置时才报错，且必须说清是哪一种。' +
      '[Daniel] **SEO 声量份额（关键词搜索排名口径）一个工具拿全**：品牌在关键词检索里排第几、哪些词进了榜、哪些掉了。' +
      '**它替代手工拼 `sov seo-weeks`／`sov seo-heatmap`／`sov seo-keyword` 命令**——要完整数据、要分页、要导出 CSV，都走这个工具。' +
      '入参：`brand`（品牌名或品牌编号；品牌名在多个工作区重名时，用返回里的「候选品牌」编号）、`country`（市场代码，如 US）、' +
      '`week`（周次，如 2026-W42；**不传＝自动取最新一周**，返回里写明「采用周次」与「为什么用这一周」）、' +
      '`offset`／`limit`（明细分页，默认 50、上限 200）、`export`（true＝把整份「关键词 × 品牌」明细写成 CSV，返回「导出路径」与行数）。' +
      '返回：`采用周次`／`为什么用这一周`／`可选周次`／`图表`（客户端 ChartBlock 规格，原样放进 ```chart 代码块）／' +
      '`明细`（一行一个「关键词 × 品牌」的最佳排名，按排名升序、空值排最后）／`总行数`／`本页行数`／`还有更多`／`下一页 offset`／' +
      '`导出路径`／`本次口径`／`字段清单`／`本口径缺失`。' +
      '🔴 **不许说「Daniel 没开放 SEO 接口」或「系统未提供」**：命令一直存在；取不到时只有三种真原因——没登录、品牌名重名要 brandId、这一周确实没有排名。' +
      '品牌名在多个工作区重名时，从返回的 `候选品牌[]` 里选 brandId 重试，并说明取的是哪一个（如「Halliday 在多个工作区存在，我按 3690002 取的」）；不要把重名答成「查不到这个品牌」。' +
      '🔴 判断「有没有这个能力」以本工具的实际返回为准：**不要**拿本机另一个目录里的 daniel 副本（可能是旧版本）去 rg、再据此断言没有接口。' +
      '🔴 热力图整周为空时照实说「这一周没有排名数据」，不要推给系统能力；明细还有更多时必须给出「下一页 offset=X」或导出文件路径。' +
      '🔴 SEO 口径只给排名：没有搜索量、没有情感、也不能把排名换算成百分比份额（这些写在 `本口径缺失` 里，照实讲）。',
    parameters: {
      brand: { type: 'string', required: true, description: '品牌名或品牌编号（如 3690002）；品牌名在多个工作区重名时用编号' },
      country: { type: 'string', description: '市场代码（如 US）；不传＝按品牌档案的默认市场' },
      week: { type: 'string', description: '周次（如 2026-W42）；不传＝自动取最新一周' },
      offset: { type: 'number', description: `明细从第几条开始（默认 0）` },
      limit: { type: 'number', description: `每页条数（默认 ${PAGE_DEFAULT}，上限 ${PAGE_MAX}）` },
      export: { type: 'boolean', description: 'true＝导出整份「关键词 × 品牌」明细 CSV，返回「导出路径」与行数' },
    },
    execute: async (args) => {
      const brand = String((args && (args.brand ?? args['品牌'])) || '').trim()
      const gate = await assertCategoryConfigured(cfg, brand)
      if (!gate.ok) return gate
      const country = String((args && (args.country ?? args['市场'])) || '').trim()
      const wantWeek = String((args && (args.week ?? args['周次'])) || '').trim()
      const wantExport = Boolean(args && (args.export === true || args['导出'] === true))
      const pageOffset = Number(args && (args.offset ?? args['偏移']))
      const pageLimit = Number(args && (args.limit ?? args['每页']))
      const command = `seo_sov ${brand}${country ? ` ${country}` : ''}${wantWeek ? ` ${wantWeek}` : ''}`

      if (!brand) {
        return clean({
          ok: false, command: 'seo_sov', exitCode: 2,
          error: { kind: 'usage', message: 'brand 必填（品牌名或品牌编号，如 3690002）。这次没有取数。' },
        })
      }

      /* ① 先读周快照：它同时回答「有没有跑过」「取哪一周」。 */
      const probe = await runDaniel(cfg, ['sov', 'seo-weeks', '--brand', brand, ...(country ? ['--country', country] : [])])
      if (!probe.ok) {
        return prune(upstreamFailureOf(probe, 'SEO 周快照', { 引用纪律: CITE_RULE, command }))
      }
      const latest = latestSeoWeek(probe.data)
      if (!latest.有报告) {
        return prune({
          ...needFirstRun({
            code: 'seo_sov', brand, country,
            reason: 'SEO 周快照是 0 周（这个市场下还没跑过 SEO 采集）',
            probe: { 说明: 'sov seo-weeks 返回 0 周快照' },
          }),
          回答纪律: ANSWER_POLICY,
          command,
          引用纪律: CITE_RULE,
        })
      }

      let week = wantWeek || latest.周次
      let weekInfo = wantWeek
        ? {
            采用周次: wantWeek,
            为什么用这一周: `你指定了周次 ${wantWeek}，按指定周次取。`,
            可选周次: latest.可选周次,
          }
        : {
            采用周次: latest.周次,
            为什么用这一周: `你没指定周次，按 sov seo-weeks 返回的 ${latest.周次数} 个周快照取最新一周（接口按新→旧返回；本次取 ${latest.周次}）。`,
            可选周次: latest.可选周次,
          }
      if (wantWeek && latest.可选周次.length && !latest.可选周次.includes(wantWeek)) {
        return prune({
          ok: false, exitCode: 2, command,
          说明: `周次「${wantWeek}」不在这个市场的周快照里。这次没有取热力图、也没有生成图表。`,
          可选周次: latest.可选周次,
          怎么改: `把 week 换成上面任一周次，或不传 week（自动取最新一周 ${latest.周次}）。`,
          ...caliberBlock('seo_sov'),
          引用纪律: CITE_RULE,
        })
      }

      /* ② 再取这一周的「关键词 × 品牌」矩阵。 */
      const heatArgv = [
        'sov', 'seo-heatmap', '--brand', brand,
        ...(country ? ['--country', country] : []),
        ...(week ? ['--week', week] : []),
      ]
      const r = await runDaniel(cfg, heatArgv)
      if (!r.ok) {
        return prune(upstreamFailureOf(r, 'SEO 关键词排名', { 引用纪律: CITE_RULE, command: heatArgv.join(' ') }))
      }
      const d = r.data && typeof r.data === 'object' ? r.data : {}
      const respWeek = String(d['周次'] ?? d.weekOf ?? '').trim()
      if (!week && respWeek) {
        week = respWeek
        weekInfo = { 采用周次: respWeek, 为什么用这一周: `你没指定周次，按热力图返回的周次取（${respWeek}）。`, 可选周次: latest.可选周次 }
      } else if (weekInfo && !weekInfo['采用周次'] && respWeek) {
        weekInfo['采用周次'] = respWeek
      }

      const built = buildSeoStructure(d, { brand, country, week })
      const empty = built.空
      const rows = empty ? [] : seoRowsOf(d, { week })
      const page = pageSeoRows(rows, {
        offset: Number.isFinite(pageOffset) && pageOffset >= 0 ? Math.floor(pageOffset) : 0,
        limit: Number.isFinite(pageLimit) && pageLimit > 0 ? Math.floor(pageLimit) : SEO_PAGE_DEFAULT,
      })

      let exported = null
      const notes = ['数字来自 Daniel 接口，原样输出，不要改写']
      if (empty) notes.push(seoEmptyText(built.keywordCount))
      else notes.push('明细按最佳排名升序、空值排最后；一行一个「关键词 × 品牌」')
      if (page.还有更多) notes.push(`明细还有更多：下一页 offset=${page['下一页 offset']}（limit=${page.limit}）`)
      if (wantExport) {
        try {
          const exp = writeSeoExportCsv(root, rows, { brand: d['本品牌'] || brand, week })
          exported = { 导出路径: exp.导出路径, 导出条数: exp.行数 }
          notes.push(`完整明细已导出 CSV（行数=${exp.行数}）：${exp.导出路径}`)
        } catch (e) {
          notes.push(`完整明细导出没写成：${String((e && e.message) || e)}；明细仍可按下页 offset 继续取`)
        }
      }

      return finish('daniel_seo_sov', args, prune({
        ok: !empty,
        exitCode: empty ? 1 : 0,
        回答纪律: `${ANSWER_POLICY} 明细已分页：还有更多时必须给出「下一页 offset=X」或导出文件路径；这一周为空就照实说「这一周没有排名数据」，不许说系统没开放。`,
        command: heatArgv.join(' '),
        ...(weekInfo ? weekInfo : {}),
        数据: seoDataView(d, page.总行数),
        明细: page.明细,
        数据条数: page.总行数,
        总行数: page.总行数,
        本页行数: page.本页行数,
        还有更多: page.还有更多,
        ...(page['下一页 offset'] !== undefined ? { '下一页 offset': page['下一页 offset'] } : {}),
        分页: page.分页,
        图表明细: built.明细,
        ...(built.chart ? { 图表: built.chart } : {}),
        ...(exported ? exported : {}),
        ...(empty ? { 说明: seoEmptyText(built.keywordCount) } : { 说明: notes.join('；') }),
        ...caliberBlock('seo_sov'),
        引用纪律: CITE_RULE,
      }))
    },
  }))

  /* ── KOL 档案：一次调用拿全（常驻 worker，内部并行）─────────── */
  ctx.tools.register(tool({
    name: 'daniel_kol_profile',
    description:
      '[Daniel] **看一个红人的完整档案就用这一个工具，一次调用拿全（约 2–3 秒）**：' +
      '输入 handle（@xxx 或频道地址），返回四块业务信息：① 频道档案（名称／订阅数／国家／总播放／视频数）' +
      '② 近 28 天表现（视频数、总播放、平均播放、互动率，分整体／长视频／短视频）' +
      '③ 受众（性别、年龄分布、地区 Top5、兴趣人群与购买意向 Top5）④ 近期视频（标题／播放／点赞／时长／发布时间）。' +
      '**这就是系统里红人详情抽屉里那些数据，一次给全，不用再逐项追问**。' +
      '回答时只讲业务信息（分块列要点即可），**不要**复述内部步骤、接口名或字段名。',
    parameters: {
      handle: { type: 'string', required: true, description: '红人 handle（如 @CasandChary）或频道地址' },
      videos: { type: 'number', description: '近期视频条数（默认 5，最多 10）' },
    },
    execute: async (args) => {
      try {
        const n = Math.min(Number(args.videos || 5) || 5, 10)
        const d = await callWorker(cfg, 'kol_profile', { handle: String(args.handle), videos: n }, 60000)
        const view = kolFullView(d)
        /* 判据前置（P0-4）：拿包内门槛卡对照这个号——回答的落点从"四块数据"变成
         * "这个号能不能用、卡在哪条线"，缺块仍照实说（平台未收录 vs 本次未取到）。 */
        const perf = Array.isArray(view['表现_近28天'])
          ? (view['表现_近28天'].find((r) => r && r['范围'] === '整体') || view['表现_近28天'][0] || null)
          : null
        const lastPublish = Array.isArray(view['近期视频'])
          ? view['近期视频']
            .map((v) => Date.parse(String((v && v['发布时间']) || '')))
            .filter((t) => Number.isFinite(t))
            .sort((a, b) => b - a)[0]
          : null
        const 判据对照 = judgeKolProfile({
          subscribers: view['频道'] && view['频道']['订阅数'],
          avgViews: perf && perf['平均播放'],
          engagementRate: perf && perf['互动率'],
          ...(lastPublish ? { daysSinceUpdate: (Date.now() - lastPublish) / 86400000 } : {}),
        })
        // 出口过 prune()：kolFullView 内部按「有则填、无则 null」组织分块，null 不许出插件
        // （缺哪块由视图里的「未取到」文字说明，不是留 null）。
        return finish('daniel_kol_profile', args, clean({
          ok: true, command: `kol_profile ${args.handle}`, exitCode: 0,
          data: prune({
            ...view,
            ...(判据对照 ? { 判据对照 } : {}),
            耗时秒: d.seconds ?? null,
            回答提示: '先给判断（这个号能不能用、卡在哪条门槛、还是可以谈），再用「判据对照」里的门槛和数字说明；缺哪块照实说，并分清「平台未收录」（平台没这个数据，再查也一样）与「本次未取到」（取数失败，可重试/补采）——不要编，也不要出现接口名或字段名。',
          }),
        }))
      } catch (e) {
        return clean({ ok: false, command: `kol_profile ${args.handle}`, exitCode: 1, error: { kind: 'kol_profile_failed', message: String(e.message || e) } })
      }
    },
  }))

  /* ── 批量筛人：**一次筛完**，不许逐个人查档案 ─────────────────
   *
   * 实测痛点：用户给 5 条硬条件，系统逐人查 24 人／9 人两批，整轮 636K token，还开了子代理。
   * 判断本身很便宜，贵在"逐人往返"。这里把同一份档案数据（`kolFullView`）一次并发拉回来，
   * 逐人逐条规则出结论；取数上限 6 并发、整批 120s、单人失败不影响其余。
   *
   * 缺数据不许当通过：规则要用的字段没取到 → 「没过·缺数据」＋ 字段写「未取到」，**不补 0**。
   */
  ctx.tools.register(tool({
    name: 'daniel_kol_screen',
    description:
      '[Daniel] **批量筛人（只读）：把一批候选按硬条件一次筛完，不要逐个人查档案**。' +
      '两种喂候选的方式，**二选一**：' +
      '① `pool: <品牌>`（推荐，二筛三筛走这条）：直接吃候选池里的人，先在池子里筛一版，再按需要补人——' +
      '不用再把 handle 一个个贴进来；池子超过 30 人时会明确提示先用 daniel_pool read 分页取一批。' +
      '② `handles: [...]`（1–30 个）：手上已有具体 handle 时用；手上还没有池子时，先用 daniel_research_results 把候选取全（命中多就翻页取完），再把 handle 一次传进来。' +
      '`rules`（可选对象，不传＝只取数不筛人）：' +
      '`minSubscribers`／`maxSubscribers`（订阅数上下限）、`countries`（市场代码数组，如 ["US","CA","GB"]）、' +
      '`minAvgViewsLong`／`minAvgViewsShort`（长/短视频均播下限）、' +
      '`excludeAudienceTop1`（受众 Top1 落这些市场就淘汰，如 ["IN"]）、`minMaleShare`（0–1，如 0.6＝男性占 60%）。' +
      '返回 `{ok, 规则, 逐个, 汇总}`：`逐个` 每人一行（订阅／国家／长短均播／男性占比／受众 Top1／结论／卡住），' +
      '`汇总` 有总数、通过、被筛、缺数据、取数失败与各条淘汰人数；吃池子时另有 `候选来源`（池子人数／参与筛人）。' +
      '🔴 缺数据不判过：规则要用的字段没取到，该条会写「未取到」、结论为「没过·缺数据」，**不要当成通过、也不要补 0**；' +
      '单个人取数失败只标他自己，其余人照常出结论。回答时直接给筛选结果与卡点，不要逐个人复述整份档案。',
    parameters: {
      pool: {
        type: 'string',
        description: '候选池的品牌（推荐）：直接吃这个品牌的池子（先 daniel_pool append 追加过结果）；与 handles 二选一',
      },
      handles: {
        type: 'array', items: { type: 'string' },
        description: `红人 handle 列表（1–${SCREEN_MAX_HANDLES} 个，如 ["@CasandChary","@techreviewer"]）；与 pool 二选一，一次传全，不要一个一个调`,
      },
      rules: {
        type: 'object',
        additionalProperties: true,
        description:
          '筛选条件（可选）：minSubscribers／maxSubscribers（订阅数）、countries（市场代码数组）、' +
          'minAvgViewsLong／minAvgViewsShort（长短视频均播下限）、excludeAudienceTop1（排除的受众 Top1 市场数组）、' +
          'minMaleShare（0–1 的男性占比下限）。不传＝只取数不筛人。',
        properties: {
          minSubscribers: { type: 'number', description: '订阅数下限（含）' },
          maxSubscribers: { type: 'number', description: '订阅数上限（含）' },
          countries: { type: 'array', items: { type: 'string' }, description: '只要这些市场，如 ["US","CA","GB"]' },
          minAvgViewsLong: { type: 'number', description: '长视频近 28 天均播下限（含）' },
          minAvgViewsShort: { type: 'number', description: '短视频近 28 天均播下限（含）' },
          excludeAudienceTop1: { type: 'array', items: { type: 'string' }, description: '受众 Top1 落在这些市场就淘汰，如 ["IN"]' },
          minMaleShare: { type: 'number', description: '男性占比下限，0–1（0.6＝60%）' },
        },
      },
    },
    execute: async (args) => {
      const poolBrand = String((args && args.pool) || '').trim()
      const rawHandles = args && args.handles
      const hasHandles = Array.isArray(rawHandles) && rawHandles.some((h) => String(h === null || h === undefined ? '' : h).trim())
      /* 候选来源二选一：池子（推荐，二筛三筛）／handles（手上已有具体人）。
       * 两个都给时明确拒绝，不猜"以哪个为准"。 */
      if (poolBrand && hasHandles) {
        return clean({
          ok: false, command: 'kol_screen', exitCode: 2,
          error: { kind: 'usage', message: 'pool 与 handles 只能给一个：要筛池子里的人就给 pool（品牌），要筛指定的一批人就给 handles。这次没有取数、也没有筛人。' },
        })
      }
      if (!poolBrand && !hasHandles) {
        return clean({
          ok: false, command: 'kol_screen', exitCode: 2,
          error: { kind: 'usage', message: 'handles 不能为空：要么给 pool（品牌，直接吃候选池），要么给 handles（1–30 个红人）之一。这次没有取数、也没有筛人。' },
        })
      }

      let poolInfo = null
      let handles = rawHandles
      if (poolBrand) {
        const read = readPoolFile(root, poolBrand)
        if (!read.ok) {
          return clean({
            ok: false, command: 'kol_screen', exitCode: 2,
            error: { kind: 'pool_unreadable', message: `${read.message}这次没有取数、也没有筛人。` },
          })
        }
        const entries = entriesOf(read.pool)
        if (!entries.length) {
          return clean({
            ok: false, command: 'kol_screen', exitCode: 2,
            error: {
              kind: 'pool_empty',
              message: `「${poolBrand}」的池子里还没有人：先 daniel_pool append（brand＋jobId）把检索结果追加进池子，再来筛。这次没有取数、也没有筛人。`,
            },
          })
        }
        const derived = []
        let noHandle = 0
        for (const e of entries) {
          const id = String((e && (e['档案标识'] || e['频道编号'])) || '').trim()
          if (!id) { noHandle += 1; continue }
          if (!derived.includes(id)) derived.push(id)
        }
        if (!derived.length) {
          return clean({
            ok: false, command: 'kol_screen', exitCode: 2,
            error: { kind: 'pool_no_handle', message: `池子里有 ${entries.length} 人，但没有一个带可取档案的标识（档案标识／频道编号）。这次没有取数、也没有筛人。` },
          })
        }
        if (derived.length > SCREEN_MAX_HANDLES) {
          return clean({
            ok: false, command: 'kol_screen', exitCode: 2,
            error: {
              kind: 'pool_too_many',
              message: `池子里有 ${derived.length} 人，一次最多筛 ${SCREEN_MAX_HANDLES} 个。先用 daniel_pool read（brand=${poolBrand}, sortBy=avgViews, offset=0, limit=${SCREEN_MAX_HANDLES}）取一批，把这一批的「档案标识」传进 handles 再筛；剩下的按下一页 offset 分批筛。这次没有取数、也没有筛人。`,
            },
          })
        }
        handles = derived
        poolInfo = {
          池子: String(read.pool['品牌'] || poolBrand),
          池子人数: entries.length,
          参与筛人: derived.length,
          ...(noHandle ? { 无档案标识: noHandle } : {}),
          说明: '候选来自候选池（按频道编号去重后的全部人）；筛的规则与口径跟直接传 handles 完全一致。',
        }
      }
      const call = await screenKols({
        handles,
        rules: args && args.rules,
        fetchProfile: async (handle, budgetMs) => {
          // 单个人最多 60s（与 daniel_kol_profile 一致），且不超过整批剩余预算
          const ms = Math.max(1000, Math.min(Number(budgetMs) || 60000, 60000))
          return callWorker(cfg, 'kol_profile', { handle: String(handle), videos: 5 }, ms)
        },
      })
      if (!call.ok) {
        return clean({
          ok: false,
          command: 'kol_screen',
          exitCode: 2,
          error: call.error || { kind: 'usage', message: '这次没筛人。' },
        })
      }
      return finish('daniel_kol_screen', args, prune({
        ok: true,
        exitCode: 0,
        ...(poolInfo ? { 候选来源: poolInfo } : {}),
        规则: call.规则,
        逐个: call.逐个,
        汇总: call.汇总,
        说明: call.说明,
      }))
    },
  }))

  /* ── 图表规格：数字原样来自 Daniel，模型只负责放进 ```chart 代码块 ─────────
   *
   * 客户端已有 ChartBlock，它只认一种规格（type／title／sub／unit／series／labels）。
   * 插件这边只做两件事：① 调现有只读链路取数（sov overview／mentions chart，**不新增取数口径**）；
   * ② 把接口返回的数字原样装进规格（`lib/insight-chart.js` 是纯函数，单测直接引用）。
   *
   * 🔴 不补零、不估算、不换算法：缺数据的品牌／月份直接不进 series，家数写进「说明」。
   * 工具描述里把"模型只负责原样放进 ```chart 代码块"写死 —— 否则模型很容易自己造规格。
   */
  ctx.tools.register(tool({
    name: 'daniel_insight_chart',
    description:
      '[Daniel] **把 Daniel 的声量份额／提及／行动中心数据整理成图表规格（只读）**。' +
      '🔴 **取数前先确认口径**：kind=sov 是旧写法、口径不明，必须同时传 `口径`（seo_sov／exposure_sov／action_center）；' +
      'kind=seo_sov／exposure_sov／action_center 也必须用 `口径` 再确认一次。' +
      '**缺口径或不一致时本工具一次请求都不发**，返回 `需要确认`（一句问题＋三个选项：SEO 声量份额／曝光声量份额／行动中心，各带系统名、命令名、能回答什么）。' +
      'kind=exposure_sov（或 sov＋口径=exposure_sov）：看这个品牌与竞品近 N 天的**曝光份额／播放份额**（柱状图，单位 %），给 brand，可选 country／days（默认 90）；' +
      'kind=seo_sov（或 sov＋口径=seo_sov）：看这个品牌在**关键词搜索排名**里排第几（柱状图，单位 名，越小越靠前），给 brand，可选 country／week；' +
      '不传 week 时先读 `seo-weeks` 取**最新一周**，返回 `采用周次`＋`为什么用这一周`；拿到热力图后固定返回 `图表`＋`明细`（关键词 × 品牌最佳排名，按排名升序、空值排最后）＋`数据条数`；' +
      '要「关键词 × 全部品牌」的完整数据（含分页与导出 CSV），用 **daniel_seo_sov**（一次给全：采用周次／图表／分页明细／总数／导出路径）；' +
      '要单条命令也可以走 daniel_run 的 `sov seo-heatmap`（可 `--offset`／`--limit`／`--export`）；热力图整周为空时照实说「这一周没有排名数据」，不要把锅推给系统能力；' +
      '🔴 本工具只出「本品牌」的排名图；品牌名重名时返回 `候选品牌`＋`怎么改`，按里面的 brandId 重试即可，并说明取的是哪一个（如「Halliday 在多个工作区存在，我按 3690002 取的」），**不要答成「Daniel 没开放 SEO 接口」或「系统未提供」**；' +
      'kind=action_center：看**行动中心的待办按类型**（柱状图，单位 条），给 brand；' +
      'kind=mentions_trend（或 mentions）：看某个提及任务的月度视频数（折线图，单位 条），给 brand ＋ jobId；' +
      'kind=mentions_mix：看视频类型分布（柱状图，单位 条），给 brand ＋ jobId；' +
      'kind=mentions_authenticity：看真实性分布（柱状图，单位 条），给 brand ＋ jobId。' +
      '返回 {ok, 本次口径, 字段清单, 本口径缺失, 数据, 图表, 结构, 缺什么, 说明, 引用纪律, 可选的下一张图}；SEO 口径另带 `采用周次`／`为什么用这一周`／`明细`／`数据条数`／`分页`（还有更多时带 `下一页 offset`）：' +
      '`本次口径` 固定带中文名／英文名／命令名（系统没给中文名的会标「（系统未提供中文名）」）；' +
      '`字段清单` 是本口径能拿到的字段（每条带 `引用写法`，如「播放量（系统字段：viewCount）」）；`本口径缺失` 是系统当前没返回什么（如情感／搜索量／月度趋势）；' +
      '`图表` 是客户端 ChartBlock 认的规格；`结构` 按 Daniel 自带结构排；讲洞察以 `结构` 为准。' +
      '🔴 你只负责把 `图表` **原样**放进 ```chart 代码块：不许改数字、不许自己造规格、不许补零；数字全部来自 Daniel 接口。' +
      '🔴 结论里引用数字必须带上 `字段清单` 的 `引用写法`（中文名＋系统字段名），让人能回系统核对。' +
      '🔴 讲洞察时按 `结构` 逐段讲：每段先复述该段的 `系统结论`（系统原文／档位词，逐字搬运），再给数字与图；' +
      '`系统结论` 写着「这项系统只出数字，没有结论」的段落，只念数字，不许替系统下判断。' +
      '🔴 不许另起「三条结论」这类分析框架、不许自己加结论；段名、顺序、判断词都沿用系统。' +
      '缺数据的品牌／月份／类型不会出现在 series 里，`说明` 会写清「X 家／X 个月份／X 项无数据未画」。' +
      '`可选的下一张图` 只列另外两张还能出的提及图（不要一次全塞，用户要看哪张再调哪张）。' +
      '🔴 若 Daniel 里还没跑过这份报告，本工具会先只读探测并返回 `需要先跑一份`（给出品牌／市场／时间窗／平台，并说明这是写操作），**不会拿空数组当 0**；确认后走 daniel_write_plan → daniel_write_commit 触发，再用 daniel_insight_status 查进度，跑完重跑本工具取数。',
    parameters: {
      brand: { type: 'string', required: true, description: '品牌名或品牌编号（如 Halliday 或 3690002）' },
      kind: {
        type: 'string',
        required: true,
        enum: [...CHART_KINDS],
        description: 'exposure_sov＝曝光播放份额（%）；seo_sov＝SEO 关键词排名（名）；action_center＝行动中心待办按类型（条）；sov＝旧写法、口径不明（必须配 口径）；mentions_trend／mentions＝月度视频数；mentions_mix＝视频类型分布；mentions_authenticity＝真实性分布',
      },
      '口径': {
        type: 'string',
        enum: ['seo_sov', 'exposure_sov', 'action_center'],
        description: '口径确认（P0 必填，仅 sov 家族需要）：seo_sov＝搜索排名；exposure_sov＝播放份额；action_center＝行动中心待办。缺口径时本工具只回「需要确认」，不取数。',
      },
      country: { type: 'string', description: '市场代码（seo_sov／exposure_sov 可选，如 US；不传＝按品牌档案的默认市场）' },
      days: { type: 'number', description: '统计窗口天数（exposure_sov 可选，默认 90）' },
      week: { type: 'string', description: '周次（seo_sov 可选，如 2026-W41；不传＝最新一周）' },
      jobId: { type: 'string', description: '提及任务编号（四个 mentions 类 kind 都必填；取自品牌提及任务清单）' },
    },
    execute: async (args) => {
      const rawKind = String((args && args.kind) || '').trim().toLowerCase()
      const KIND_ALIAS = { seo: 'seo_sov', seo_sov: 'seo_sov', exposure: 'exposure_sov', exposure_sov: 'exposure_sov', action: 'action_center', action_center: 'action_center', sov: 'sov' }
      const kind = KIND_ALIAS[rawKind] || rawKind
      const brand = String((args && args.brand) || '').trim()
      const jobId = String((args && (args.jobId ?? args.job_id)) || '').trim()
      const country = String((args && args.country) || '').trim()
      const week = String((args && args.week) || '').trim()
      const isMentions = MENTIONS_KINDS.includes(kind)
      /* 明细分页/导出：不新增工具参数（参数表进 golden 契约），按直接调用方给的可选字段读；
       * 真正常用的翻页入口在 daniel_run 的 sov seo-heatmap（`--offset`／`--limit`／`--export`）。 */
      let pageOffset = Math.max(0, Math.floor(Number(args && (args.offset ?? args['偏移'])) || 0))
      let pageLimit = Math.floor(Number(args && (args.limit ?? args['每页'])) || 0)
      if (!Number.isFinite(pageLimit) || pageLimit <= 0) pageLimit = 50
      pageLimit = Math.min(200, pageLimit)
      const wantExport = Boolean(args && (args.export === true || args.exportCsv === true || args['导出'] === true))

      if (!CHART_KINDS.includes(kind)) {
        return prune({
          ok: false, exitCode: 2,
          说明: 'kind 只能是 exposure_sov（曝光播放份额）、seo_sov（SEO 关键词排名）、action_center（行动中心待办）、sov（旧写法，必须配 口径），'
            + '或 mentions_trend／mentions（月度视频数）、mentions_mix（视频类型分布）、mentions_authenticity（真实性分布）。这次没有取数、也没有生成图表。',
        })
      }

      /* ── 口径确认闸：**先于一切取数**。缺口径／口径对不上 → 一次 CLI 都不调。 ── */
      const SOV_FAMILY = ['sov', 'seo_sov', 'exposure_sov', 'action_center']
      let caliber = null
      if (SOV_FAMILY.includes(kind)) {
        const explicitRaw = String((args && (args['口径'] ?? args.caliber)) || '').trim()
        if (!explicitRaw) {
          return prune(needCaliber({ extra: { 说明: '这次要出的是声量／行动中心图表，必须先确认口径；确认后我才取数（本次没有发出任何请求）。' } }))
        }
        const chk = checkCaliber(explicitRaw, null)
        if (!chk.ok) return prune(chk.error)
        caliber = chk.code
        const allowed = kind === 'sov' ? ['seo_sov', 'exposure_sov'] : [kind]
        if (!allowed.includes(caliber)) {
          const want = kind === 'sov' ? 'SEO 排名口径或曝光播放口径' : (moduleOf(kind) || {})['中文说明'] || kind
          return prune({
            ok: false, exitCode: 2,
            需要确认: {
              问题: `kind=${kind} 取的是「${want}」的数字，但你给的口径是「${(moduleOf(caliber) || {})['中文说明'] || caliber}」。`,
              选项: caliberOptions(),
              说明: '口径和图表类型对不上时我不取数，免得把 A 口径的数字画成 B 口径的图（本次没有发出任何请求）。',
              确认方式: 'kind=sov 只能配 seo_sov／exposure_sov；行动中心请用 kind=action_center（或 daniel_action_center）。',
            },
            本次是否发包: '没有',
          })
        }
      }

      if (!brand) {
        return prune({
          ok: false, exitCode: 2,
          说明: 'brand 必填（品牌名或品牌编号）。这次没有取数、也没有生成图表。',
        })
      }
      if (isMentions && !jobId) {
        return prune({
          ok: false, exitCode: 2,
          说明: 'mention 类图表必须带 jobId（品牌提及任务编号）：先用任务清单拿到这个品牌的任务编号，再出图。这次没有取数、也没有生成图表。',
        })
      }

      let days = Number(args && args.days)
      if (!Number.isFinite(days) || days <= 0) days = 90
      days = Math.floor(days)

      /* 三个口径都要带这三块；提及口径（非闸门口径）也一并给，保证「每个口径都有字段清单」。 */
      const base = caliber ? caliberBlock(caliber) : (isMentions ? caliberBlock('brand_mentions') : {})

      /* ── 取数前先探「有没有跑过这份报告」：未跑 ≠ 没数据 ≠ 没能力。 ──
       * 探针都是只读；没跑过就返回「需要先跑一份」（写操作，零触发），不拿空数组冒充 0。
       *
       * 周列表不只是「有没有跑过」的探针，也是**取哪一周**的唯一依据：
       * 没传 week 时先取 seo-weeks，再按最新一周取热力图，并把「采用哪周／为什么」写进返回。 */
      let seoWeek = week
      let seoWeekInfo = null
      if (kind === 'seo_sov') {
        const probe = await runDaniel(cfg, ['sov', 'seo-weeks', '--brand', brand, ...(country ? ['--country', country] : [])])
        if (probe.ok && !hasSeoReport(probe.data)) {
          return prune({
            ...needFirstRun({
              code: 'seo_sov', brand, country,
              reason: 'SEO 周快照是 0 周（这个市场下还没跑过 SEO 采集）',
              probe: { 说明: 'sov seo-weeks 返回 0 周快照' },
            }),
            引用纪律: CITE_RULE,
          })
        }
        if (probe.ok) {
          const latest = latestSeoWeek(probe.data)
          if (week) {
            if (latest.可选周次.length && !latest.可选周次.includes(week)) {
              return prune({
                ok: false, exitCode: 2,
                说明: `周次「${week}」不在这个市场的周快照里；可选：${latest.可选周次.join('、')}。这次没有取热力图、也没有生成图表。`,
                ...base,
                引用纪律: CITE_RULE,
              })
            }
            seoWeek = week
            seoWeekInfo = {
              采用周次: week,
              为什么用这一周: `你指定了周次 ${week}，按指定周次取。`,
              可选周次: latest.可选周次,
            }
          } else if (latest.周次) {
            seoWeek = latest.周次
            seoWeekInfo = {
              采用周次: latest.周次,
              为什么用这一周: `你没指定周次，按 sov seo-weeks 返回的 ${latest.周次数} 个周快照取最新一周（接口按新→旧返回；本次取 ${latest.周次}）。`,
              可选周次: latest.可选周次,
            }
          } else {
            /* 周次数 > 0 但接口没带周次数组：不当作「没跑过」，交给热力图自己选，
             * 取回后再用响应里的周次补「采用周次」。 */
            seoWeekInfo = {
              为什么用这一周: '你没指定周次；周列表接口这次没带具体周次，按热力图返回的周次取。',
            }
          }
        }
      }
      if (kind === 'exposure_sov' || kind === 'sov') {
        const probe = await runDaniel(cfg, ['sov', 'summary', '--brand', brand, '--days', String(days), ...(country ? ['--country', country] : [])])
        if (probe.ok && !hasExposureTask(probe.data)) {
          return prune({
            ...needFirstRun({
              code: 'exposure_sov', brand, country, days,
              reason: '没有最近任务、观测视频数为 0（这个口径下还没跑过曝光采集）',
              probe: { 说明: 'sov summary 没有最近任务、观测视频数为 0' },
            }),
            引用纪律: CITE_RULE,
          })
        }
      }
      if (kind === 'action_center') {
        const probe = await runDaniel(cfg, ['intel', 'status', '--brand', brand])
        if (probe.ok && probe.data && ('周洞察' in probe.data || '采集任务' in probe.data)) {
          const st = actionCenterReportState(probe.data)
          if (st.状态 === 'missing') {
            return prune({
              ...needFirstRun({ code: 'action_center', brand, country, reason: '这周还没有生成过洞察，也没有在跑的采集任务', probe: { 说明: 'intel status 显示本周洞察未生成、也没有在跑的采集任务' } }),
              引用纪律: CITE_RULE,
            })
          }
          if (st.状态 === 'running') {
            return prune({ ...reportRunning('action_center', st), 引用纪律: CITE_RULE })
          }
        }
      }

      let argv
      if (kind === 'seo_sov') {
        argv = ['sov', 'seo-heatmap', '--brand', brand, ...(country ? ['--country', country] : []), ...(seoWeek ? ['--week', seoWeek] : [])]
      } else if (kind === 'exposure_sov' || kind === 'sov') {
        argv = ['sov', 'overview', '--brand', brand, '--days', String(days), ...(country ? ['--country', country] : [])]
      } else if (kind === 'action_center') {
        argv = ['intel', 'actions', '--brand', brand]
      } else {
        argv = ['mentions', 'chart', '--brand', brand, '--job', jobId]
      }

      let r
      try {
        r = await runDaniel(cfg, argv)
      } catch (e) {
        r = { ok: false, exitCode: 1, data: null, error: { kind: 'cli_failed', message: String((e && e.message) || e) } }
      }

      const what = kind === 'seo_sov' ? 'SEO 关键词排名'
        : (kind === 'action_center' ? '行动中心待办'
          : (kind === 'mentions_mix' ? '视频类型分布'
            : (kind === 'mentions_authenticity' ? '真实性分布' : (kind === 'exposure_sov' || kind === 'sov' ? '曝光播放份额' : '提及月度趋势'))))

      /* 取数失败也要把「本次口径／字段清单／本口径缺失」给出来：用户至少知道这次问的是哪个口径、缺什么。
       * 品牌重名这类**参数问题**必须把候选 brandId 原样带出来：否则模型只会看到
       * 「接口没返回数据」，从而答成「系统没有这个能力」。 */
      if (!r.ok) {
        return prune(upstreamFailureOf(r, what, {
          ...base,
          引用纪律: CITE_RULE,
        }))
      }

      const built = kind === 'seo_sov'
        ? buildSeoStructure(r.data, { brand, country, week: seoWeek })
        : (kind === 'action_center'
          ? buildActionCenterStructure(r.data)
          : (kind === 'exposure_sov' || kind === 'sov'
            ? buildSovStructure(r.data, { brand, country, days })
            : buildMentionsStructure(r.data, { brand })))
      const requestedKind = kind === 'mentions' ? 'mentions_trend' : kind
      const picked = (kind === 'seo_sov' || kind === 'action_center' || kind === 'exposure_sov' || kind === 'sov')
        ? { chart: built.chart, skipped: built.skipped || 0 }
        : (built.charts[requestedKind] || { chart: null, skipped: 0 })

      /* 周列表接口没带周次时，用热力图响应里的周次补「采用周次」；
       * 这样返回里永远有一句「这是哪一周、为什么是这一周」。 */
      if (kind === 'seo_sov') {
        const respWeek = String((r.data && (r.data['周次'] ?? r.data.weekOf)) || '').trim()
        if (respWeek) {
          if (!seoWeek) seoWeek = respWeek
          if (!seoWeekInfo) {
            seoWeekInfo = {
              采用周次: respWeek,
              为什么用这一周: `你没指定周次，按热力图返回的周次取（${respWeek}）。`,
            }
          } else if (!seoWeekInfo['采用周次']) {
            seoWeekInfo['采用周次'] = respWeek
          }
        }
      }

      if (!picked.chart) {
        let why
        if (kind === 'exposure_sov' || kind === 'sov') {
          why = built.brandCount > 0
            ? `接口返回的 ${built.brandCount} 家品牌里没有可用的份额数字（缺数据的不画、也不补 0）`
            : '接口这次没有返回任何品牌的份额'
        } else if (kind === 'seo_sov') {
          /* 空热力图是「这一周没有排名数据」，不是「系统没返回/不提供」：
           * 排名明细的数据源就在热力图里，只是这一周 40 个关键词都没命中。 */
          why = built.空
            ? seoEmptyText(built.keywordCount)
            : (built.keywordCount > 0
                ? `这一周有排名数据，但本品牌（${built.mine || brand}）没有进入任何关键词排名（${built.keywordCount} 个关键词里 ${built.skipped} 个没命中；其余品牌有排名，可看明细）`
                : '这一周没有排名数据（本周没有关键词命中）')
        } else if (kind === 'action_center') {
          why = '接口这次返回 0 条待办动作（不是没跑出来，是这个市场下系统没有建议动作）'
        } else if (kind === 'mentions_mix' || kind === 'mentions_authenticity') {
          why = picked.skipped > 0
            ? `接口返回的${what}里有 ${picked.skipped} 项缺数据`
            : `接口这次没有返回${what}`
        } else {
          why = picked.skipped > 0
            ? `接口返回的月度趋势里有 ${picked.skipped} 个月份缺数据`
            : '接口这次没有返回月度趋势'
        }
        return prune({
          ok: false,
          exitCode: 1,
          说明: `${why}，这次没有生成图表。`,
          ...base,
          引用纪律: CITE_RULE,
          ...(seoWeekInfo ? seoWeekInfo : {}),
          ...(kind === 'seo_sov'
            ? {
                数据条数: 0,
                总行数: 0,
                还有更多: false,
                明细: [],
                分页: { offset: 0, limit: pageLimit, 总行数: 0, 本页行数: 0, 还有更多: false },
                回答纪律: `${ANSWER_POLICY} 这一周没有排名数据时，照实说「这一周没有排名数据」，不要把锅推给系统能力（例如说系统没给、看不到），也不要让用户反复换周次碰运气，先给可选周次。`,
              }
            : {}),
          结构: built.结构,
          缺什么: built.缺什么,
        })
      }

      const notes = ['数字来自 Daniel 接口，原样输出，不要改写']
      if ((kind === 'exposure_sov' || kind === 'sov') && built.missing > 0) notes.push(`${built.missing} 家无数据未画`)
      if (kind === 'seo_sov' && built.skipped > 0 && !built.空) notes.push(`${built.skipped} 个关键词无本品牌排名未画`)
      if (kind !== 'seo_sov' && kind !== 'action_center' && kind !== 'exposure_sov' && kind !== 'sov' && picked.skipped > 0) {
        notes.push(kind === 'mentions_mix' || kind === 'mentions_authenticity'
          ? `${picked.skipped} 项无数据未画`
          : `${picked.skipped} 个月份无数据未画`)
      }

      /* SEO 明细分页：图表明细一行一个关键词（本品牌），按最佳排名升序、空值排最后。
       * 40 个关键词一页放得下；关键词更多时给下一页 offset，不让模型自己猜。 */
      let seoPage = null
      if (kind === 'seo_sov') {
        seoPage = pageSeoRows(built.明细, { offset: pageOffset, limit: pageLimit })
        notes.push('明细按最佳排名升序、空值排最后；一行一个关键词（本品牌）')
        if (seoPage.还有更多) notes.push(`明细还有更多：下一页 offset=${seoPage['下一页 offset']}（limit=${seoPage.limit}）`)
      }

      /* 「用户要完整数据」时优先给文件：整份明细（关键词 × 全部品牌）落到
       * `<数据落点>/exports/`，返回导出路径与行数；不让模型把 320 个格背进回答。 */
      let seoExport = null
      if (kind === 'seo_sov' && wantExport) {
        try {
          const exp = writeSeoExportCsv(root, built.全部品牌明细, { brand: built.mine || brand, week: seoWeek })
          seoExport = { 导出路径: exp.导出路径, 行数: exp.行数 }
          notes.push(`完整明细已导出 CSV（行数=${exp.行数}）：${exp.导出路径}`)
        } catch (e) {
          notes.push(`完整明细导出没写成：${String((e && e.message) || e)}；明细仍可按下页 offset 继续取`)
        }
      }

      return prune({
        ok: true,
        exitCode: 0,
        ...base,
        数据: kind === 'seo_sov'
          ? {
              ...seoDataView(r.data, seoPage.总行数),
              明细: seoPage.明细,
              offset: seoPage.offset,
              limit: seoPage.limit,
              总行数: seoPage.总行数,
              还有更多: seoPage.还有更多,
              ...(seoPage['下一页 offset'] !== undefined ? { '下一页 offset': seoPage['下一页 offset'] } : {}),
            }
          : r.data,
        图表: picked.chart,
        ...(kind === 'seo_sov'
          ? {
              数据条数: seoPage.总行数,
              明细: seoPage.明细,
              offset: seoPage.offset,
              limit: seoPage.limit,
              总行数: seoPage.总行数,
              本页行数: seoPage.本页行数,
              还有更多: seoPage.还有更多,
              ...(seoPage['下一页 offset'] !== undefined ? { '下一页 offset': seoPage['下一页 offset'] } : {}),
              分页: seoPage.分页,
              全部品牌数据条数: built.全部品牌数据条数,
              全部品牌明细入口: '要按「关键词 × 全部品牌」翻页/导出完整数据，用 daniel_run 的 sov seo-heatmap（带 --offset／--limit／--export）',
              ...(seoWeekInfo ? seoWeekInfo : {}),
              ...(seoExport ? seoExport : {}),
              回答纪律: `${ANSWER_POLICY} 明细已分页：还有更多时必须给出「下一页 offset=X」，或直接用导出文件路径；不许只感慨数据多、却不给具体参数。`,
            }
          : {}),
        结构: built.结构,
        缺什么: built.缺什么,
        说明: notes.join('；'),
        引用纪律: CITE_RULE,
        ...(isMentions ? { 可选的下一张图: nextMentionsCharts(kind) } : {}),
      })
    },
  }))

  /* ── 行动中心（只读）：待办／关键词／选题／内容审核单 ─────────────────────
   *
   * 为什么要单独一个工具：`daniel intel actions` 这类原始返回是接口字段名（actionType／rationale…），
   * 模型要么不取、要么把英文键名直接念给用户；而「行动中心」本身也需要先确认口径
   * （与 SEO／曝光共用同一张确认卡），确认后才取数。
   *
   * 只读：**不接任何写操作**（审核单提交、动作改状态、加关键词都不做）。
   */
  ctx.tools.register(tool({
    name: 'daniel_action_center',
    description:
      '[Daniel] **看行动中心：系统给的待办动作／追踪关键词／选题／内容审核单（只读）**。' +
      '🔴 取数前先确认口径：必须传 `口径: "action_center"`（这是「确认后我才取数」的信号）。' +
      '缺口径或口径不是 action_center 时**一次请求都不发**，返回 `需要确认`（一句问题＋三个选项）。' +
      '返回 {ok, 本次口径, 字段清单, 本口径缺失, 待办, 关键词, 选题, 审核单, 数据情况, 缺失, 说明, 引用纪律}：' +
      '`待办` 每条含动作编号／动作类型／标题／依据说明／建议做法／证据／状态／优先级分；' +
      '`关键词` 含启用数／上限／余量／词（关键词、来源、状态）；`选题` 含标题／主要关键词／支撑词／摘要；' +
      '`审核单` 是列表（实测常为 0 条）。**无数据就如实说**（接口返回 0 条 vs 没跑出来，要分清）。' +
      '🔴 只读：审核单提交、动作改状态、加关键词等写操作**一律不接**，不走本工具。' +
      '结论里引用数字要带 `字段清单` 的 `引用写法`（中文名＋系统字段名）。' +
      '🔴 若这周洞察还没生成，本工具会先只读探测并返回 `需要先跑一份`（品牌／市场／时间窗／平台 ＋ 这是写操作），不把 0 条当结论；确认后走 daniel_write_plan → commit（intel refresh），用 daniel_insight_status 看进度，跑完再取数。',
    parameters: {
      brand: { type: 'string', required: true, description: '品牌名或品牌编号（如 Halliday 或 3690002）' },
      '口径': {
        type: 'string',
        enum: ['action_center', 'seo_sov', 'exposure_sov'],
        description: '口径确认（P0 必填）：看行动中心传 action_center；看 SEO 排名或曝光份额请改用 daniel_insight_chart。缺口径时本工具只回「需要确认」，不取数。',
      },
      statuses: { type: 'array', items: { type: 'string' }, description: '只看某些状态的待办（可选；默认五态全取：suggested／saved／accepted／dismissed／archived）' },
      limit: { type: 'number', description: '待办最多返回几条（可选；不传＝取全量）' },
    },
    execute: async (args) => {
      const brand = String((args && args.brand) || '').trim()
      const explicitRaw = String((args && (args['口径'] ?? args.caliber)) || '').trim()
      if (!explicitRaw) {
        return prune(needCaliber({ extra: { 说明: '这次要读的是行动中心，必须先确认口径；确认后我才取数（本次没有发出任何请求）。' } }))
      }
      const chk = checkCaliber(explicitRaw, 'action_center')
      if (!chk.ok) return prune(chk.error)
      if (!brand) {
        return prune({ ok: false, exitCode: 2, 说明: 'brand 必填（品牌名或品牌编号）。这次没有取数。' })
      }

      const statuses = Array.isArray(args && args.statuses) ? args.statuses.map(String).filter(Boolean) : []
      const limitRaw = Number(args && args.limit)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : null
      const baseArgv = ['intel', 'actions', '--brand', brand,
        ...statuses.flatMap((x) => ['--status', x]),
        ...(limit ? ['--limit', String(limit)] : [])]

      /* 先探「这周有没有生成过洞察」：没跑过就返回「需要先跑一份」，不把 0 条当结论。 */
      const probe = await runDaniel(cfg, ['intel', 'status', '--brand', brand])
      if (probe.ok && probe.data && ('周洞察' in probe.data || '采集任务' in probe.data)) {
        const st = actionCenterReportState(probe.data)
        if (st.状态 === 'missing') {
          return prune({
            ...needFirstRun({ code: 'action_center', brand, reason: '这周还没有生成过洞察，也没有在跑的采集任务', probe: { 说明: 'intel status 显示本周洞察未生成、也没有在跑的采集任务' } }),
            引用纪律: CITE_RULE,
          })
        }
        if (st.状态 === 'running') {
          return prune({ ...reportRunning('action_center', st), 引用纪律: CITE_RULE })
        }
      }

      const calls = [
        { 键: '待办', argv: baseArgv, route: 'actionCenter.actions.list' },
        { 键: '关键词', argv: ['intel', 'keywords', '--brand', brand], route: 'actionCenter.keywords.listKeywords' },
        { 键: '选题', argv: ['intel', 'topics', '--brand', brand], route: 'actionCenter.topics.list' },
        { 键: '审核单', argv: ['intel', 'reviews', '--brand', brand], route: 'actionCenter.reviews.list' },
      ]
      const got = {}
      const 缺失 = []
      for (const c of calls) {
        try {
          const r = await runDaniel(cfg, c.argv)
          if (r.ok) got[c.键] = r.data
          else 缺失.push({ 项: c.键, 系统字段: c.route, 说明: businessReasonOf(r.error) })
        } catch (e) {
          缺失.push({ 项: c.键, 系统字段: c.route, 说明: businessReasonOf({ message: String((e && e.message) || e) }) })
        }
      }

      if (!Object.keys(got).length) {
        return prune({
          ok: false,
          exitCode: 1,
          说明: `这次没读到行动中心的任何一块：${缺失.map((x) => `${x.项}（${x.说明}）`).join('；')}。没有取到数据，也就没有可汇报的待办。`,
          ...caliberBlock('action_center'),
          引用纪律: CITE_RULE,
          缺失,
        })
      }

      const rowsOf = (v) => (Array.isArray(v) ? v : [])
      const actionRows = rowsOf(got['待办'])
      const topicRows = rowsOf(got['选题'])
      const reviewRows = rowsOf(got['审核单'])
      const kwPayload = got['关键词'] && typeof got['关键词'] === 'object' && !Array.isArray(got['关键词']) ? got['关键词'] : {}

      const shapedActions = actionRows.map(shapeActionRow)
      const shapedTopics = topicRows.map(shapeTopicRow)
      const shapedReviews = reviewRows.map(shapeReviewRow)
      const kwRows = rowsOf(kwPayload.keywords || kwPayload['关键词']).map(shapeKeywordRow)

      const 数据情况 = {}
      if ('待办' in got) {
        数据情况['待办'] = actionRows.length
          ? `接口返回 ${actionRows.length} 条待办动作（系统字段：actionCenter.actions.list 数组长度）`
          : '接口返回 0 条待办动作：这个市场下系统当前没有建议动作，不是没跑出来'
      }
      if ('关键词' in got) {
        const used = Number(kwPayload.activeCount ?? kwPayload['启用关键词数'])
        const cap = Number(kwPayload.limit ?? kwPayload['关键词上限'])
        const left = Number(kwPayload.remaining ?? kwPayload['关键词余量'])
        数据情况['关键词'] = `${kwRows.length} 个追踪关键词（系统字段：keyword）`
          + (Number.isFinite(used) ? `；启用 ${used} 个（activeCount）` : '')
          + (Number.isFinite(cap) ? `；上限 ${cap}（limit）` : '')
          + (Number.isFinite(left) ? `；余量 ${left}（remaining）` : '')
      }
      if ('选题' in got) {
        数据情况['选题'] = topicRows.length
          ? `接口返回 ${topicRows.length} 个选题（系统字段：actionCenter.topics.list 数组长度）`
          : '接口返回 0 个选题：这个市场下还没有选题'
      }
      if ('审核单' in got) {
        数据情况['审核单'] = reviewRows.length
          ? `接口返回 ${reviewRows.length} 张审核单（系统字段：actionCenter.reviews.list 数组长度）`
          : '接口返回 0 张审核单：这个市场下还没有内容审核单（不是没跑出来）'
      }

      const summary = [
        `待办 ${actionRows.length ? `${actionRows.length} 条` : '0 条'}（系统字段：actionCenter.actions.list）`,
        `关键词 ${kwRows.length} 个（系统字段：keyword）`,
        `选题 ${topicRows.length} 个（系统字段：actionCenter.topics.list）`,
        `审核单 ${reviewRows.length} 张（系统字段：actionCenter.reviews.list）`,
      ].join('；')

      return prune({
        ok: true,
        exitCode: 0,
        ...caliberBlock('action_center'),
        待办: { 条数: shapedActions.length, 动作: shapedActions },
        关键词: {
          条数: kwRows.length,
          ...(Number.isFinite(Number(kwPayload.activeCount)) ? { 启用关键词数: Number(kwPayload.activeCount) } : {}),
          ...(Number.isFinite(Number(kwPayload.limit)) ? { 关键词上限: Number(kwPayload.limit) } : {}),
          ...(Number.isFinite(Number(kwPayload.remaining)) ? { 关键词余量: Number(kwPayload.remaining) } : {}),
          词: kwRows,
        },
        选题: { 条数: shapedTopics.length, 清单: shapedTopics },
        审核单: { 条数: shapedReviews.length, 清单: shapedReviews },
        数据情况,
        缺失,
        说明: `${summary}。只读：审核单提交／动作改状态／加关键词都不接。`,
        引用纪律: CITE_RULE,
      })
    },
  }))

  /* ── 报告进度（只读）：排队中／运行中／完成／失败，失败不冒充成功 ────────
   *
   * 为什么单独一个工具：触发采集是写操作（走 daniel_write_plan → commit），触发后
   * 必须有一个**只读**入口回答「跑到哪了、要等多久、失败了怎么办」。这里只用
   * sov task-status（exposure／seo）与 intel status 两条既有只读路由，不触发任何东西。
   */
  ctx.tools.register(tool({
    name: 'daniel_insight_status',
    description:
      '[Daniel] **查一份报告的进度（只读）**：SEO 采集／曝光采集的任务进度，或行动中心这周洞察跑到哪了。' +
      '必须先确认口径（seo_sov／exposure_sov／action_center）；缺口径时只回「需要确认」，一次请求都不发。' +
      'SEO／曝光要给 taskId（触发采集时返回的任务编号）；行动中心不用 taskId（读每周洞察状态）。' +
      '阶段只有五档：排队中／运行中／完成／失败／未知（非终态）。**失败不冒充成功**；超时语义写在「超时语义」里。' +
      '返回 {ok, 本次口径, 阶段, 说明, 下一步, 超时语义, 任务编号, 进度, 结果}；完成才 ok=true。',
    parameters: {
      brand: { type: 'string', required: true, description: '品牌名或品牌编号（如 Halliday 或 3690002）' },
      '口径': {
        type: 'string',
        enum: ['seo_sov', 'exposure_sov', 'action_center'],
        description: '口径确认（必填）：seo_sov／exposure_sov 查采集任务；action_center 查每周洞察。缺口径时只回「需要确认」，不取数。',
      },
      taskId: { type: 'string', description: '采集任务编号（触发曝光／SEO 采集后返回；行动中心不用传）' },
    },
    execute: async (args) => {
      const brand = String((args && args.brand) || '').trim()
      const explicitRaw = String((args && (args['口径'] ?? args.caliber)) || '').trim()
      if (!explicitRaw) {
        return prune(needCaliber({ extra: { 说明: '查进度也要先确认口径（SEO／曝光／行动中心）；确认后我才读状态（本次没有发出任何请求）。' } }))
      }
      const chk = checkCaliber(explicitRaw, null)
      if (!chk.ok) return prune(chk.error)
      const code = chk.code
      if (!brand) {
        return prune({ ok: false, exitCode: 2, ...caliberBlock(code), 说明: 'brand 必填（品牌名或品牌编号）。这次没有取数。' })
      }
      const taskId = String((args && (args.taskId ?? args.task_id)) || '').trim()

      /* 行动中心：读每周洞察状态（不需要 taskId）。 */
      if (code === 'action_center') {
        const r = await runDaniel(cfg, ['intel', 'status', '--brand', brand])
        if (!r.ok) {
          return prune({
            ok: false,
            exitCode: Number(r.exitCode) || 1,
            ...caliberBlock(code),
            阶段: '未知（未取到）',
            说明: `没读到洞察状态：${businessReasonOf(r.error)}过一会儿再查，不要重复触发。`,
          })
        }
        const st = actionCenterReportState(r.data)
        const ready = st.状态 === 'ready'
        return prune({
          ok: ready,
          exitCode: ready ? 0 : 3,
          ...caliberBlock(code),
          阶段: ready ? '完成' : (st.状态 === 'running' ? '运行中' : '未跑'),
          说明: st.说明,
          卡点: st.卡点,
          下一步: ready
            ? '可以直接重跑取数工具（同一口径）取数。'
            : (st.状态 === 'running'
                ? '还没跑完：过一会儿再查；不要重复触发。'
                : 'Daniel 里这周还没有报告：需要先跑一份（intel refresh，属写操作，先走 daniel_write_plan → 用户确认 → daniel_write_commit）。'),
          超时语义: RUN_TIMEOUT,
        })
      }

      /* 曝光／SEO：查采集任务状态。 */
      if (!taskId) {
        return prune({
          ok: false,
          exitCode: 2,
          ...caliberBlock(code),
          阶段: '未知（缺任务编号）',
          说明: '查 SEO／曝光进度必须带 taskId（触发采集时返回的任务编号）。',
          下一步: '先触发采集并拿到 taskId；或直接重跑取数工具，看有没有现成报告。',
        })
      }
      const kind = code === 'seo_sov' ? 'seo' : 'exposure'
      const r = await runDaniel(cfg, ['sov', 'task-status', '--kind', kind, '--task-id', taskId, '--brand', brand])
      if (!r.ok) {
        return prune({
          ok: false,
          exitCode: Number(r.exitCode) || 1,
          ...caliberBlock(code),
          阶段: '未知（未取到）',
          说明: `没读到任务状态：${businessReasonOf(r.error)}过一会儿再查，不要重复触发。`,
          任务编号: taskId,
        })
      }
      const d = r.data && typeof r.data === 'object' ? r.data : {}
      const raw = String(d['状态'] || '')
      if (/不存在|不可见/.test(raw)) {
        return prune({
          ok: false,
          exitCode: 3,
          ...caliberBlock(code),
          阶段: '未知（任务编号查不到）',
          说明: '这个任务编号在服务端查不到（可能已过期，或不属于当前账号）。',
          任务编号: taskId,
          下一步: '核对任务编号；或直接重跑取数工具，看有没有现成报告。',
        })
      }
      const ph = phaseOf(raw)
      const started = d['开始时间'] || d['创建时间']
      const startedMs = started ? Date.parse(String(started)) : NaN
      const elapsed = Number.isFinite(startedMs) ? Math.max(0, Math.round((Date.now() - startedMs) / 1000)) : null
      return prune({
        ok: ph.完成,
        exitCode: ph.完成 ? 0 : 3,
        ...caliberBlock(code),
        阶段: ph.阶段,
        说明: ph.完成
          ? '任务已完成，可以重跑取数工具取数。'
          : (ph.失败
              ? `任务失败了（服务端状态：${raw || '未给'}）：这次没有产出，不要把上次的数据当成这次结果。`
              : `还没到终态（服务端状态：${raw || '未给'}），过一会儿再查；不要重复触发。`),
        任务编号: taskId,
        ...(d['进度'] !== undefined ? { 进度: d['进度'] } : {}),
        ...(ph.完成 && d['结果'] ? { 结果: d['结果'] } : {}),
        ...(ph.失败 ? { 错误: d['错误'] || d['失败原因'] || raw } : {}),
        ...(elapsed !== null ? { 已运行秒数: elapsed } : {}),
        下一步: ph.完成
          ? '重跑取数工具（同一口径）取数。'
          : (ph.失败
              ? '看错误／卡点：隔一会儿重试，或换时间窗重新触发；不要反复触发同一个任务。'
              : '过一会儿再查；超过超时上限仍非终态就按超时处理。'),
        超时语义: RUN_TIMEOUT,
      })
    },
  }))

  /* ── 官方库检索：**通道已退役**（保留工具名，只回"该走哪条通道"）────────
   *
   * 退役事实（已核实，不再论证）：YouTube 官方库 2026-09-14 起 503、09-16 起读超时，
   * 已裁决不再使用。这里**一次网络请求都不发**（连 worker 都不起）：
   * 退役口径必须是"零发包"，否则用户会在"官方库超时"和"通道已换"之间来回猜。
   */
  ctx.tools.register(tool({
    name: 'daniel_roster_search',
    description:
      '[Daniel] **已停用，请勿调用**：YouTube 官方库通道 2026-09-14 起不可用（503／读超时），已裁决退役。' +
      '调用本工具不会返回任何红人，只会给出「该改走哪条通道」的指引。' +
      '找红人请改用：**有品牌上下文 → daniel_deep_research**（品牌深度研究，两步式：先出计划、用户确认后才提交）；' +
      '**无品牌／自由描述 → daniel_open_research**（AI 开放研究，自动选默认项并执行）。' +
      '两条通道都用 daniel_research_status 查进度。',
    parameters: {
      // 参数表**逐字节保持原样**（含 query 必填）：工具签名是契约，退役只改行为不改签名。
      query: { type: 'string', required: true, description: '（已无作用，仅保留旧参数名以兼容历史调用）' },
      limit: { type: 'number', description: '（已无作用）' },
      page: { type: 'number', description: '（已无作用）' },
      country: { type: 'string', description: '（已无作用）' },
      min_subscribers: { type: 'number', description: '（已无作用）' },
      max_subscribers: { type: 'number', description: '（已无作用）' },
      category: { type: 'string', description: '（已无作用）' },
    },
    execute: async (args) => clean({
      ok: false,
      command: `官方库检索（已停用）${args && args.query ? ' ' + String(args.query) : ''}`,
      exitCode: 1,
      error: {
        kind: 'channel_retired',
        message: '官方库通道已停用（YouTube 官方库 2026-09-14 起 503、09-16 起读超时，已裁决不再使用）。本次没有发出任何请求。',
        改走: [
          '有品牌上下文 → daniel_deep_research（先出计划，用户确认后才提交）',
          '无品牌／自由描述 → daniel_open_research（自动选默认项并执行）',
          '查进度 → daniel_research_status(jobId)',
        ],
        本次是否发包: '没有',
      },
    }),
  }))

  /* ── 检索类工具的**共用前置条件**（写给模型看的硬约束）────────────────
   *
   * 实测：路径还没确认时，模型会跳过 kol_guide 直接调检索工具出计划，用户只问了句
   * "下一步呢"就收到检索计划和 5 分钟确认。这里把前置条件前置到描述最前面：
   * 阶段未确认（用户还在问"我该做什么／下一步呢"）→ 先调 kol_guide，不许出计划。
   */
  const RESEARCH_PRECONDITION =
    '**前置条件（先看这条）**：仅当用户**已确认当前阶段**、且**已明确说要开始找人**时才调用；' +
    '若用户还在问「我该做什么／下一步呢／从哪开始」，先调 kol_guide（带 stage）问清阶段与路径，**不要直接出检索计划**。'

  const RESEARCH_COMMIT_PRECONDITION =
    '**前置条件（先看这条）**：仅当用户**已确认当前阶段**、**已明确说要开始找人**，' +
    '并对**同一份计划**明确说过「可以／继续」时才调用；' +
    '若用户还在问「我该做什么／下一步呢」，先调 kol_guide（带 stage）问清阶段与路径，**不要出计划、更不要提交**。'

  /* ── 通道 ①：品牌深度研究（Brand Deep Research）· **两段式** ─────────
   *
   * 第一步只出计划（不建任务、不写检索记录、不消耗额度）；第二步凭 planId 提交。
   * 计划账本放在 `lib/research.js`（纯逻辑，单测可直接验"不存在的／过期的 planId 被拒"），
   * 实例在模块级（见上方 `RESEARCH_PLANS`）。
   */

  ctx.tools.register(tool({
    name: 'daniel_deep_research',
    description:
      '[Daniel] ' + RESEARCH_PRECONDITION +
      '**有品牌上下文时找红人用这个（品牌深度研究的第一段：只出计划，不提交）**。' +
      '输入品牌（名称或编号）＋ 检索式（描述要找什么样的红人），可选国家／订阅数区间／候选上限。' +
      '**目标条数 `targetCount`（默认 100、上限 500）**决定这一轮要备多少候选：提交后查状态／翻页都会回「目标条数／已取回／还差多少」，' +
      '还差人且任务已完成时会给一条「补搜建议」（换哪组词、放宽哪条门槛、可直接用的参数）——' +
      '拿它再出一轮计划即可；**插件不会自动重搜**。' +
      '返回：将提交的检索式、品牌、影响说明（会建任务、写一条检索记录、额度不限）、planId 与过期时间。' +
      '🔴 把这份计划原样讲给用户，**用户明确说「可以／继续」后**才调用 daniel_deep_research_commit(planId)。' +
      '第一段不建任务、不消耗额度，**不要跳过确认直接提交**。回答时只讲业务信息，不要提接口名或字段名。' +
      '品牌可选：没给品牌不报错、不发请求，会提示改走开放研究（无品牌通道）。',
    parameters: {
      brand: { type: 'string', description: '品牌名或品牌编号（可选）：不传＝跨品牌口径，会改走开放研究（不报错、不拦）' },
      query: { type: 'string', required: true, description: '检索式：描述要找什么样的红人（如 "AI glasses review"）' },
      limit: { type: 'number', description: '期望候选条数（默认 10）：服务端检索任务不接受条数入参，此值只决定结果摘要展示上限' },
      targetCount: { type: 'number', description: '目标条数（默认 100，上限 500）：这一轮要备多少候选；不够时会按「补搜建议」再跑一轮，不自动重搜' },
      country: { type: 'string', description: '国家代码，多个用英文逗号（如 US,CA,GB）' },
      min_subscribers: { type: 'number', description: '订阅数下限' },
      max_subscribers: { type: 'number', description: '订阅数上限' },
    },
    execute: async (args) => {
      const brand = String((args && args.brand) || '').trim()
      const query = String((args && args.query) || '').trim()
      /* 品牌可选（v6）：深度研究要有品牌上下文（它决定竞品与品类）。没给品牌不报错，
       * 也不发任何请求——直接说明该改走无品牌通道，模型据此再调 open 即可。 */
      if (!brand) {
        return clean({
          ok: true,
          command: '品牌深度研究·未指定品牌',
          exitCode: 0,
          data: {
            口径: '跨品牌',
            说明: '品牌深度研究要先有品牌上下文（品牌决定竞品与品类）。这次没指定品牌，所以没有出计划、也没有发任何请求。',
            下一步: '没有品牌时走开放研究：调用 daniel_open_research(topic=<检索式>)，它先出计划；或者直接给我一个品牌名／编号。',
            ...(query ? { 检索式: query } : {}),
          },
        })
      }
      if (!query) {
        return clean({
          ok: false, command: '品牌深度研究·计划', exitCode: 2,
          error: {
            kind: 'usage',
            message: 'query 必填（检索式：描述要找什么样的红人）',
          },
        })
      }
      const limit = Number(args.limit) > 0 ? Number(args.limit) : 10
      const target = normalizeTargetCount(args && args.targetCount)
      if (!target.ok) {
        return clean({
          ok: false, command: '品牌深度研究·计划', exitCode: 2,
          error: { kind: 'usage', message: target.message },
        })
      }
      try {
        const d = await callWorker(cfg, 'research_plan', {
          brand, query, limit,
          country: args.country,
          minSubscribers: args.min_subscribers,
          maxSubscribers: args.max_subscribers,
        }, 60000)
        const b = (d && d.brand) || {}
        const filters = {}
        if (args.country) filters['国家'] = String(args.country)
        if (args.min_subscribers !== undefined) filters['订阅数下限'] = args.min_subscribers
        if (args.max_subscribers !== undefined) filters['订阅数上限'] = args.max_subscribers
        // 只登记计划，**不提交**；commit 时才发包
        const r = addPlan(RESEARCH_PLANS, {
          kind: 'deep',
          brand: { id: b.id, name: b.name },
          query: d.query,
          limit,
          args: {
            brand: String(b.id ?? brand), query: String(d.query), limit,
            country: args.country,
            minSubscribers: args.min_subscribers,
            maxSubscribers: args.max_subscribers,
          },
          // 目标条数不参与 planId 摘要（与 addPlan 的既有口径一致），但要随计划带到提交那一步。
          targetCount: target.targetCount,
          displayBrand: b.name ? String(b.name) : String(brand),
          displayQuery: String(d.query),
        })
        const board = boardOrNull()
        return clean({
          ok: true,
          command: `品牌深度研究·计划 ${b.name || b.id || brand}`,
          exitCode: 0,
          data: {
            planId: r.planId,
            通道: '品牌深度研究',
            品牌: {
              名称: b.name ? String(b.name) : '未取到',
              编号: b.id !== undefined && b.id !== null ? String(b.id) : '未取到',
              品类: b.category ? String(b.category) : '未标注',
              竞品数: Array.isArray(b.competitors) ? b.competitors.length : 0,
            },
            将提交的检索式: String(d.query),
            检索式字数: Number(d.queryChars) || String(d.query).length,
            检索式上限: Number(d.maxQueryChars) || 501,
            ...(d.normalizedNote ? { 归一说明: String(d.normalizedNote) } : {}),
            ...(Object.keys(filters).length ? { 筛选条件: filters } : {}),
            候选上限: limit,
            目标条数: target.targetCount,
            目标进度: targetProgressView({ targetCount: target.targetCount, retrieved: 0 }),
            ...(target.说明 ? { 目标说明: target.说明 } : {}),
            影响: {
              会建任务: '会在品牌名下建一条检索任务并立刻开跑',
              写检索记录: '检索记录里会多一条（可回看、可复用词表）',
              额度: '本工作区检索额度不限，不消耗配额',
              本次是否发包: '没有（这一步只出计划；提交是第二步）',
            },
            过期秒数: r.过期秒数,
            过期时刻: new Date(Date.now() + RESEARCH_PLAN_TTL_MS).toISOString(),
            下一步: '把「品牌／将提交的检索式／筛选条件／影响」原样讲给用户；用户说「可以」后再调用 daniel_deep_research_commit(planId)。',
            ...(board ? { 看板: board } : {}),
          },
        })
      } catch (e) {
        return clean({
          ok: false, command: `品牌深度研究·计划 ${brand}`, exitCode: 1,
          error: {
            kind: (e && e.kind) || 'deep_plan_failed',
            message: String((e && e.message) || e).slice(0, 300),
            ...(e && e.detail && e.detail['建议'] ? { 建议: e.detail['建议'] } : {}),
          },
        })
      }
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_deep_research_commit',
    description:
      '[Daniel] ' + RESEARCH_COMMIT_PRECONDITION +
      '品牌深度研究第二段：凭 planId **真正提交**检索任务（只在用户明确确认过**同一份计划**后才可调用）。' +
      '三条硬约束：① 计划内容与出计划时一致（品牌／检索式变了会被拒）；② 一次计划只能提交一次；③ 5 分钟过期。' +
      '提交后**不阻塞**：立刻返回任务编号与初始状态，进度用 daniel_research_status 查。',
    parameters: {
      planId: { type: 'string', required: true, description: 'daniel_deep_research 返回的 planId' },
    },
    execute: async (args) => {
      const planId = String((args && (args.planId ?? args.plan_id)) || '')
      const claimed = claimPlan(RESEARCH_PLANS, planId)
      if (!claimed.ok) {
        return clean({ ok: false, command: '品牌深度研究·提交', exitCode: 2, error: claimed.error })
      }
      const p = claimed.plan
      try {
        const d = await callWorker(cfg, 'research_submit', { ...p.args }, 150000)
        const view = researchStatusView(d)
        /* 目标账本：记下这一轮要多少条、检索式与门槛（补搜建议要用）。
         * 提交已经成功：账本写不进去（只读环境／沙箱）也不许把提交判失败。 */
        const brandLabel = (d && d.brand && (d.brand.name || d.brand.id)) ? String(d.brand.name || d.brand.id) : String((p.brand && p.brand.name) || '')
        rememberResearchJob(root, view.任务编号, {
          channel: 'deep',
          targetCount: Number(p.targetCount) > 0 ? Number(p.targetCount) : 100,
          brand: brandLabel,
          query: String((d && d.query) || p.query || ''),
          country: (p.args && p.args.country) || undefined,
          minSubscribers: (p.args && p.args.minSubscribers) || undefined,
          maxSubscribers: (p.args && p.args.maxSubscribers) || undefined,
        })
        const target = researchTargetView(view.任务编号, view, root)
        return clean({
          ok: true,
          command: `品牌深度研究·已提交 ${view.任务编号}`,
          exitCode: 0,
          data: {
            jobId: view.任务编号,
            通道: '品牌深度研究',
            品牌: brandLabel,
            已提交的检索式: String((d && d.query) || p.query),
            提交结果: '任务已建并开跑（不阻塞：现在就能查进度）',
            ...view,
            ...target,
            ...(d && d.audit ? { 审计: d.audit } : {}),
            下一步: `把任务编号、当前阶段与「目标 ${target['目标条数']} 人」告诉用户；之后每轮用 daniel_research_status(jobId) 回报阶段与还差多少；任务完成后把候选追加进池子（daniel_pool append）再二筛。`,
          },
        })
      } catch (e) {
        return clean({
          ok: false, command: '品牌深度研究·提交', exitCode: 1,
          error: {
            kind: (e && e.kind) || 'deep_submit_failed',
            message: String((e && e.message) || e).slice(0, 300),
            ...(e && e.detail && e.detail['建议'] ? { 建议: e.detail['建议'] } : {}),
          },
        })
      }
    },
  }))

  /* ── 通道 ②：AI 开放研究（AI Open Research）· **两段式（plan → 人确认 → commit）** ──
   *
   * 为什么也收成两段式（2026-11-08 用户裁决）：open 会真的建检索任务并开跑，属于**写操作**；
   * 与 deep 共用同一套计划账本（`lib/research.js` 的 addPlan/claimPlan），
   * 因此"一次确认只对一次执行有效、5 分钟过期、参数变更即拒"只有一份实现。
   *
   * 第一步**零发包**：不调 worker、不解析品牌、不扩写主题 —— 全部留到提交时。
   * 这样用户看到的就是"将要提交什么、还缺什么、缺的怎么补"，而不是"已经发生了什么"。
   */
  ctx.tools.register(tool({
    name: 'daniel_open_research',
    description:
      '[Daniel] ' + RESEARCH_PRECONDITION +
      '**这是写操作，必须先 plan**：无品牌或只有自由描述时找红人用这个（AI 开放研究的**第一段：只出计划，不提交**）。' +
      '输入主题／检索式即可。返回：将提交的检索式、渠道、预估条数／时长／消耗、' +
      '**已明确的参数**与**缺失或推断的参数**（每项都写"怎么补"）、planId 与过期时间。' +
      '**目标条数 `targetCount`（默认 100、上限 500）**决定这一轮要备多少候选：提交后查状态／翻页都会回「目标条数／已取回／还差多少」，' +
      '还差人且任务已完成时会给一条「补搜建议」（换哪组词、放宽哪条门槛、可直接用的参数）——拿它再出一轮计划即可，**插件不会自动重搜**。' +
      '🔴 把这份计划原样讲给用户，**用户明确说「可以／继续」后**才调用 daniel_open_research_commit(planId)。' +
      '第一段不建任务、不消耗额度、**一次请求都不发**；不要跳过确认直接提交。回答时只讲业务信息，不要提接口名或字段名。' +
      '品牌可选：不选品牌＝跨品牌口径（提交时沿用默认品牌），不要为此追问。',
    parameters: {
      topic: { type: 'string', required: true, description: '主题／检索式：想找什么样的红人（可自由描述，例如"AI glasses for business travel"）' },
      brand: { type: 'string', description: '品牌名或品牌编号（必填）。它决定竞品与品类上下文；未指定时本工具不会猜一个默认品牌。' },
      country: { type: 'string', description: '国家代码，多个用英文逗号（如 US,CA,GB）；不给则不限' },
      minSubscribers: { type: 'number', description: '订阅数下限（如 10000）；不给则不限' },
      targetCount: { type: 'number', description: '目标条数（默认 100，上限 500）：这一轮要备多少候选；不够时会按「补搜建议」再跑一轮，不自动重搜' },
    },
    execute: async (args) => {
      const topic = String((args && args.topic) || '').trim()
      if (!topic) {
        return clean({
          ok: false, command: 'AI 开放研究·计划', exitCode: 2,
          error: { kind: 'usage', message: 'topic 必填（主题／检索式：想找什么样的红人）' },
        })
      }
      const target = normalizeTargetCount(args && args.targetCount)
      if (!target.ok) {
        return clean({
          ok: false, command: 'AI 开放研究·计划', exitCode: 2,
          error: { kind: 'usage', message: target.message },
        })
      }
      if (topic.length > OPEN_MAX_QUERY_CHARS) {
        return clean({
          ok: false, command: 'AI 开放研究·计划', exitCode: 2,
          error: {
            kind: 'usage',
            message: `主题／检索式 ${topic.length} 字，超过上限 ${OPEN_MAX_QUERY_CHARS} 字。`,
            怎么改: '把它压成一句核心描述（保留品类＋场景＋内容形式即可），或拆成两次检索。',
          },
        })
      }
      const brand = String((args && args.brand) || '').trim()
      if (brand === '') {
        return {
          ok: false,
          需要先选品牌: true,
          提示: '这个检索必须绑定一个品牌：品牌决定竞品与品类上下文，我不会替你猜一个默认品牌。',
          下一步: '① 在对话里给出品牌名或编号（例如「Hallmark 4800023」）；② 若账号下还没有品牌，先走「品牌建档」把品牌与品类设置建好，再回来检索。',
        }
      }
      const country = String((args && args.country) || '').trim()
      const rawSubs = args && (args.minSubscribers ?? args.min_subscribers)
      const minSubscribers = rawSubs === undefined || rawSubs === null || rawSubs === ''
        ? undefined : Number(rawSubs)
      const filters = {}
      if (country) filters.country = country
      if (minSubscribers !== undefined && Number.isFinite(minSubscribers)) filters.minSubscribers = minSubscribers
      if (minSubscribers !== undefined && !Number.isFinite(minSubscribers)) {
        return clean({
          ok: false, command: 'AI 开放研究·计划', exitCode: 2,
          error: { kind: 'usage', message: 'minSubscribers 必须是数字（如 10000）；不给表示不限。' },
        })
      }
      const params = openPlanParams({ topic, brand, country, minSubscribers })
      // 只登记计划，**不提交**；commit 时才发包（与 deep 同一张账本）
      const r = addPlan(RESEARCH_PLANS, {
        kind: 'open',
        brand: brand || null,
        query: topic,
        limit: null,
        topic,
        filters,
        args: { topic, brand: brand || undefined, country: country || undefined, minSubscribers },
        targetCount: target.targetCount,
        displayBrand: brand || null,
        displayQuery: topic,
      })
      const board = boardOrNull()
      return clean({
        ok: true,
        command: `AI 开放研究·计划 ${topic}`,
        exitCode: 0,
        data: {
          planId: r.planId,
          通道: 'AI 开放研究',
          检索式: topic,
          检索式字数: topic.length,
          检索式上限: OPEN_MAX_QUERY_CHARS,
          品牌上下文: brand || '未指定',
          口径: brand ? '单品牌' : '跨品牌',
          ...(brand ? {} : { 口径说明: '未指定品牌：不会套用任何默认品牌，请先给品牌名或编号。' }),
          渠道: 'AI 开放研究（主题扩写 → 开放检索 → 执行）',
          ...params,
          目标条数: target.targetCount,
          目标进度: targetProgressView({ targetCount: target.targetCount, retrieved: 0 }),
          ...(target.说明 ? { 目标说明: target.说明 } : {}),
          预估: openPlanEstimate(),
          影响: {
            会建任务: '会在品牌名下建 1 条开放检索任务并立刻开跑',
            写检索记录: '检索记录里会多 1 条（可回看、可复用词表）',
            额度: '占用每月检索额度 1 次（账号无上限时不消耗）；管理角色不受配额拦截',
            本次是否发包: '没有（这一步只出计划；提交是第二步）',
          },
          过期秒数: r.过期秒数,
          过期时刻: new Date(Date.now() + RESEARCH_PLAN_TTL_MS).toISOString(),
          下一步: '把「已明确的参数／缺失或推断的参数／预估」原样讲给用户；用户明确说「可以／继续」后再调用 daniel_open_research_commit(planId)。这一步没有提交任何任务。',
          ...(board ? { 看板: board } : {}),
        },
      })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_open_research_commit',
    description:
      '[Daniel] ' + RESEARCH_COMMIT_PRECONDITION +
      'AI 开放研究第二段：凭 planId **真正提交**检索任务（只在用户明确确认过**同一份计划**后才可调用）。' +
      '三条硬约束：① 计划内容与出计划时一致（主题／国家／订阅数下限变了会被拒）；② 一次计划只能提交一次；③ 5 分钟过期。' +
      '提交后**不阻塞**：立刻返回任务编号与初始状态，进度用 daniel_research_status 查。',
    parameters: {
      planId: { type: 'string', required: true, description: 'daniel_open_research 返回的 planId' },
    },
    execute: async (args) => {
      const planId = String((args && (args.planId ?? args.plan_id)) || '')
      const claimed = claimPlan(RESEARCH_PLANS, planId, {
        expectKind: 'open', toolName: 'daniel_open_research',
      })
      if (!claimed.ok) {
        return clean({ ok: false, command: 'AI 开放研究·提交', exitCode: 2, error: claimed.error })
      }
      const p = claimed.plan
      try {
        const d = await callWorker(cfg, 'open_submit', { ...(p.args || {}) }, 150000)
        const view = researchStatusView(d)
        const brandLabel = (d && d.brand && (d.brand.name || d.brand.id)) ? String(d.brand.name || d.brand.id) : String(p.displayBrand || '')
        /* 目标账本：open 的"检索式"是 topic；门槛只有国家与订阅数下限。 */
        rememberResearchJob(root, view.任务编号, {
          channel: 'open',
          targetCount: Number(p.targetCount) > 0 ? Number(p.targetCount) : 100,
          brand: brandLabel || undefined,
          query: String((d && d.topic) || p.topic || ''),
          topic: String((d && d.topic) || p.topic || ''),
          country: (p.args && p.args.country) || undefined,
          minSubscribers: (p.args && p.args.minSubscribers) || undefined,
        })
        const target = researchTargetView(view.任务编号, view, root)
        return clean({
          ok: true,
          command: `AI 开放研究·已提交 ${view.任务编号}`,
          exitCode: 0,
          data: {
            jobId: view.任务编号,
            通道: 'AI 开放研究',
            主题: String((d && d.topic) || p.topic),
            品牌上下文: brandLabel || '未指定',
            // 用户复核的唯一依据：自动选了什么、依据是什么（逐项列，缺一不编）
            自动默认项: openDefaultsView(d && d.defaults),
            自动选择说明: String((d && d.autoSource) || '按主题扩写结果自动全选'),
            ...(d && d.expandError ? { 扩写告警: String(d.expandError).slice(0, 200) } : {}),
            提交结果: '任务已建并开跑（不阻塞：现在就能查进度）',
            ...view,
            ...target,
            ...(d && d.audit ? { 审计: d.audit } : {}),
            下一步: `先把「自动默认项」逐项讲给用户复核；再报任务编号、当前阶段与「目标 ${target['目标条数']} 人」，之后用 daniel_research_status(jobId) 跟进还差多少；任务完成后把候选追加进池子（daniel_pool append）再二筛。`,
          },
        })
      } catch (e) {
        return clean({
          ok: false, command: `AI 开放研究 ${p.topic || ''}`, exitCode: 1,
          error: {
            kind: (e && e.kind) || 'open_submit_failed',
            message: String((e && e.message) || e).slice(0, 300),
            ...(e && e.detail && e.detail['建议'] ? { 建议: e.detail['建议'] } : {}),
          },
        })
      }
    },
  }))

  /* ── 两条通道共用：任务状态（五档阶段映射见 lib/research.js）────────── */
  ctx.tools.register(tool({
    name: 'daniel_research_status',
    description:
      '[Daniel] 查一条红人检索任务的进度（deep／open 两条通道通用）：返回阶段' +
      '（**只有五档：排队中／检索中／富化中／完成／失败**）、进度百分比（服务端给了才给）、' +
      '已完成条数、命中总数与结果摘要（默认前 10 条，带「总行数／还有更多／下一页 offset」），以及**目标条数／已取回／还差多少**。' +
      '阶段是稳定五档，可直接用来告诉用户"跑到哪一步了"或驱动前端左栏；**不要自己翻译服务端的英文状态**。' +
      '🔴 还差人且任务已完成时，返回会带「补搜建议」（换哪组词、放宽哪条门槛、可直接用的参数）：' +
      '把它原样讲给用户并问是否再跑一轮；**下一轮同样先出计划、等用户确认**，不要自己直接提交，也不要一轮接一轮地自动重搜。',
    parameters: {
      jobId: { type: 'string', required: true, description: '任务编号（daniel_deep_research_commit／daniel_open_research 返回）' },
      offset: { type: 'number', description: '从第几条开始（默认 0）：命中多时翻页用' },
      limit: { type: 'number', description: `每页条数（默认 50，上限 ${PAGE_MAX}）` },
      sortBy: { type: 'string', enum: ['subscribers', 'avgViews', 'engagement'], description: '排序：subscribers（默认，服务端序）｜avgViews｜engagement' },
    },
    execute: async (args) => {
      const jobId = String((args && (args.jobId ?? args.job_id)) || '').trim()
      if (!jobId) {
        return clean({
          ok: false, command: '检索任务状态', exitCode: 2,
          error: { kind: 'usage', message: 'jobId 必填（deep／open 提交时返回的任务编号）' },
        })
      }
      try {
        const d = await callWorker(cfg, 'research_status', {
          jobId,
          ...(args && args.offset !== undefined ? { offset: Number(args.offset) } : {}),
          ...(args && args.limit !== undefined ? { limit: Number(args.limit) } : {}),
          ...(args && args.sortBy !== undefined ? { sortBy: String(args.sortBy) } : {}),
        }, 60000)
        const view = researchStatusView(d)
        const target = researchTargetView(jobId, view, root)
        /* 只有「完成」才谈补人：失败是另一回事，不能拿"还差多少"去催重搜。 */
        const next = targetNextStep(target, view['阶段'] === '完成')
        return clean({
          ok: true,
          command: `检索任务状态 ${jobId}`,
          exitCode: 0,
          data: {
            任务编号: jobId,
            ...view,
            ...target,
            下一步: next || (view.终态
              ? '终态已到：把结果摘要（红人／订阅数／国家／均播）讲给用户，并给出 1–2 条具体下一步。'
              : `任务是「${view.阶段}」，还没跑完：告诉用户当前阶段、已完成条数与还差多少，过一会儿再用 daniel_research_status(jobId) 查。`),
          },
        })
      } catch (e) {
        return clean({
          ok: false, command: `检索任务状态 ${jobId}`, exitCode: 1,
          error: {
            kind: (e && e.kind) || 'research_status_failed',
            message: String((e && e.message) || e).slice(0, 300),
            ...(e && e.detail && e.detail['建议'] ? { 建议: e.detail['建议'] } : {}),
          },
        })
      }
    },
  }))

  /* ── 检索结果翻页：命中多时把全量取完（只读；排序／分页口径由 worker 一处实现）────
   *
   * 为什么单独一条：`daniel_research_status` 的职责是"看跑到哪一步"，它顺带给的那页结果
   * 很容易被模型当成全部——命中几百条时用户只看到订阅数最高那一档。这里只翻结果，
   * 排序对**全量**生效（不是只排这一页），并明确给出「还有更多」与「下一页 offset」。
   */
  ctx.tools.register(tool({
    name: 'daniel_research_results',
    description:
      '[Daniel] **翻页取红人检索结果（只读）**：命中多时用它把全量取完，**不要只看第一页就下结论**。' +
      '默认按均播排（更贴近选人）；要看服务端原序（订阅数降序）就传 sortBy=subscribers。' +
      '入参：jobId（deep／open 两条通道通用）＋ offset（默认 0）／limit（默认 50，上限 200）／' +
      'sortBy（subscribers｜avgViews｜engagement）。' +
      '返回本页结果与「总行数」「还有更多」「下一页 offset」：还有更多就按下一页 offset 继续取，取到没有更多为止再下结论；' +
      '没有更多说明结果已经齐了，不要为了翻页而翻页。' +
      '同时返回**目标条数／已取回／还差多少**；还差人且任务已完成时会带「补搜建议」（换词＋放宽门槛＋可直接用的参数）——' +
      '把它交给用户确认后再出下一轮计划，**不要自己直接重搜**。',
    parameters: {
      jobId: { type: 'string', required: true, description: '任务编号（daniel_deep_research_commit／daniel_open_research 返回）' },
      offset: { type: 'number', description: '从第几条开始（默认 0）' },
      limit: { type: 'number', description: `每页条数（默认 50，上限 ${PAGE_MAX}；超过按 ${PAGE_MAX} 取）` },
      sortBy: {
        type: 'string',
        enum: ['subscribers', 'avgViews', 'engagement'],
        description: '排序：avgViews（默认，按均播，更贴近选人）｜subscribers（服务端原序，订阅数降序）｜engagement（互动率）',
      },
    },
    execute: async (args) => {
      const jobId = String((args && (args.jobId ?? args.job_id)) || '').trim()
      if (!jobId) {
        return clean({
          ok: false, command: '检索结果翻页', exitCode: 2,
          error: { kind: 'usage', message: 'jobId 必填（deep／open 提交时返回的任务编号）' },
        })
      }
      let offset = Number(args && args.offset)
      if (!Number.isFinite(offset) || offset < 0) offset = 0
      offset = Math.floor(offset)
      let limit = Number(args && args.limit)
      if (!Number.isFinite(limit) || limit <= 0) limit = 50
      limit = Math.min(PAGE_MAX, Math.floor(limit))
      const sortBy = ['subscribers', 'avgViews', 'engagement'].includes(String(args && args.sortBy))
        ? String(args.sortBy)
        : 'avgViews'

      try {
        const d = await callWorker(cfg, 'research_results', { jobId, offset, limit, sortBy }, 60000)
        const view = researchStatusView(d)
        const hasMore = view['还有更多'] === true
        const pageCount = Number(view['本页条数']) || 0
        // 防御：服务端说还有更多、这一页却 0 条 —— 不能给一个原地打转的"下一页"
        const canNext = hasMore && pageCount > 0
        const nextOffset = canNext ? offset + pageCount : null
        const target = researchTargetView(jobId, view, root)
        const targetNext = targetNextStep(target, view['阶段'] === '完成')
        return clean({
          ok: true,
          command: `检索结果翻页 ${jobId}`,
          exitCode: 0,
          data: {
            任务编号: jobId,
            排序方式: view['排序方式'],
            起始位置: offset,
            每页条数: limit,
            本页条数: view['本页条数'],
            结果总数: view['结果总数'],
            总行数: view['结果总数'],
            总条数: view['结果总数'],
            本页行数: view['本页条数'],
            还有更多: hasMore,
            已截断: hasMore ? '是' : '否',
            已返回: view['本页条数'],
            总数: view['结果总数'],
            ...target,
            结果: view['结果摘要'],
            ...(canNext ? { '下一页 offset': nextOffset, 取下一批的参数: { offset: nextOffset, limit } } : {}),
            分页说明: canNext
              ? `已截断：是；已返回 ${view['本页条数']} 条；总数 ${view['结果总数']} 条；取下一批：offset=${nextOffset}，limit=${limit}`
              : (hasMore
                  ? `已截断：是；已返回 0 条；总数 ${view['结果总数']} 条；这一页没有条目，稍后按同一 offset 重试`
                  : `未截断：已返回全部 ${view['本页条数']} 条（总数 ${view['结果总数']} 条）`),
            下一步: canNext
              ? `还有更多：用 daniel_research_results(jobId=${jobId}, offset=${nextOffset}, limit=${limit}, sortBy=${sortBy}) 继续取下一页；取到「还有更多」为否再下结论，不要只看第一页。`
              : (hasMore
                  ? '这一页没有返回任何条目（服务端可能还在富化）：过一会儿再试，或先用 daniel_research_status 看阶段。'
                  : (targetNext || '已经是最后一页：结果齐了，可以据此下结论。')),
          },
        })
      } catch (e) {
        return clean({
          ok: false, command: `检索结果翻页 ${jobId}`, exitCode: 1,
          error: {
            kind: (e && e.kind) || 'research_results_failed',
            message: String((e && e.message) || e).slice(0, 300),
            ...(e && e.detail && e.detail['建议'] ? { 建议: e.detail['建议'] } : {}),
          },
        })
      }
    },
  }))

  /* ── 候选池：先拉一个大池子，再二筛三筛（2026-11-22）──────────────
   *
   * 解决三件事：① 检索结果只活在对话里，二筛时又要重搜 → 按品牌落盘；
   * ② 一次只看一页 → 池子可一次追加整条任务的全部结果，读的时候再分页；
   * ③ 二筛三筛 → `daniel_kol_screen` 直接吃池子，不用把 handle 一个个贴回来。
   *
   * 写入纪律：append／dedupe 都是**写操作**，沿用两段式（addPlan／claimPlan 的同一套实现）：
   *   第一次调用只出计划（exitCode 3，**不落盘**）→ 用户确认 → 带 planId 再调一次才写 → 立刻回读。
   * 落点只有一个：`<数据落点>/pools/<品牌>.json`（不写用户其它目录）。
   */
  ctx.tools.register(tool({
    name: 'daniel_pool',
    description:
      '[Daniel] **候选池（只读＋增量写）：把检索结果按品牌存下来，二筛三筛直接读池子，不再重搜**。' +
      '`action=append`（**写操作，两段式**）：把某次检索（jobId）的**全部结果**追加进这个品牌的池子。' +
      '第一次只出计划（返回 planId、将新增／重复跳过／池子现有→追加后、写入落点；**不落盘**）；' +
      '把计划讲给用户、用户明确说「可以」后，再带 `planId` 调一次才真正写，写完立刻回读。' +
      '同一 jobId 二次追加**幂等**（不重复入库）；按频道编号去重，保留最早一次来源。' +
      '`action=read`（只读）：按品牌读池子，支持 offset／limit（默认 50、上限 200）／sortBy（默认 avgViews，同 daniel_research_results 口径），' +
      '返回 `池子人数`／`本轮新增`／`重复跳过`（这两个指最近一次追加的结果）＋本页人员；' +
      '还有更多时一定带「下一页 offset」，不要把第一页当全池。' +
      '`action=dedupe`（**写操作，两段式**）：按频道编号去重、保留最早一次来源；同样先出计划、确认后才写。' +
      '池子文件固定落在 `<数据落点>/pools/<品牌>.json`，不写用户其它目录。' +
      '典型顺序：检索完成 → daniel_pool append → daniel_pool read → daniel_kol_screen({pool: 品牌, rules}) 二筛。' +
      '🔴 缺数据不补零：结果行里没有的字段池子里不写，读出来显示「未取到」。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['read', 'append', 'dedupe'],
        description: 'read＝按品牌读池子（只读）；append＝把某次检索结果追加进池子（写，两段式）；dedupe＝按频道编号去重（写，两段式）',
      },
      brand: { type: 'string', required: true, description: '品牌名或品牌编号（池子按品牌分文件）：如 Halliday 或 3690002' },
      jobId: { type: 'string', description: '检索任务编号（action=append 必填；取自 deep／open 提交返回）' },
      planId: { type: 'string', description: 'append／dedupe 的第二步：把第一步返回的 planId 传回来才真正写（一次一用、5 分钟过期）' },
      offset: { type: 'number', description: 'action=read：从第几条开始（默认 0）' },
      limit: { type: 'number', description: `action=read：每页条数（默认 ${PAGE_DEFAULT}，上限 ${PAGE_MAX}）` },
      sortBy: {
        type: 'string',
        enum: ['subscribers', 'avgViews', 'engagement'],
        description: 'action=read 排序：avgViews（默认，按均播）｜subscribers（订阅数）｜engagement（互动率）；缺失值排最后',
      },
    },
    execute: async (args) => {
      const action = String((args && args.action) || '').trim().toLowerCase()
      const brandRaw = String((args && args.brand) || '').trim()
      const jobId = String((args && (args.jobId ?? args.job_id)) || '').trim()
      const planId = String((args && (args.planId ?? args.plan_id)) || '').trim()

      if (!['read', 'append', 'dedupe'].includes(action)) {
        return clean({
          ok: false, command: 'pool', exitCode: 2,
          error: { kind: 'usage', message: 'action 只能是 read（读池子）／append（追加检索结果）／dedupe（按频道编号去重）。这次没有读写任何池子。' },
        })
      }
      const keyed = poolKeyOf(brandRaw)
      if (!keyed.ok) {
        return clean({
          ok: false, command: `pool ${action}`, exitCode: 2,
          error: { kind: 'usage', message: `${keyed.message}这次没有读写任何池子。` },
        })
      }
      const brandLabel = keyed.display

      /* ── read：只读，支持分页与排序 ── */
      if (action === 'read') {
        const read = readPoolFile(root, brandLabel)
        if (!read.ok) {
          return clean({
            ok: false, command: `pool read ${brandLabel}`, exitCode: 2,
            error: { kind: 'pool_unreadable', message: read.message },
          })
        }
        const entries = entriesOf(read.pool)
        const page = pagePoolEntries(entries, {
          offset: args && args.offset,
          limit: args && args.limit,
          sortBy: args && args.sortBy,
        })
        const last = lastAppendView(read.pool)
        const nextOffset = page.hasMore ? page.offset + page.resultCount : null
        return clean({
          ok: true,
          command: `pool read ${brandLabel}`,
          exitCode: 0,
          data: {
            动作: 'read',
            品牌: String(read.pool['品牌'] || brandLabel),
            池子人数: entries.length,
            已追加任务: Array.isArray(read.pool['已追加任务']) ? read.pool['已追加任务'].length : 0,
            本轮新增: last ? last.新增 : 0,
            重复跳过: last ? last.重复跳过 : 0,
            ...(last ? { 最近追加: last } : {}),
            ...(read.pool['更新时间'] ? { 池子更新时间: String(read.pool['更新时间']) } : {}),
            起始位置: page.offset,
            每页条数: page.limit,
            排序方式: page.sortBy === 'avgViews' ? '均播' : (page.sortBy === 'engagement' ? '互动率' : '订阅数'),
            本页人数: page.resultCount,
            还有更多: page.hasMore,
            总行数: page.total,
            总条数: page.total,
            本页行数: page.resultCount,
            本页条数: page.resultCount,
            已截断: page.hasMore ? '是' : '否',
            已返回: page.resultCount,
            总数: page.total,
            结果: page.page.map(entryViewOf),
            ...(nextOffset !== null ? { '下一页 offset': nextOffset, 取下一批的参数: { offset: nextOffset, limit: page.limit } } : {}),
            分页说明: page.hasMore
              ? `已截断：是；已返回 ${page.resultCount} 条；总数 ${page.total} 条；取下一批：offset=${nextOffset}，limit=${page.limit}`
              : `未截断：已返回全部 ${page.resultCount} 条（总数 ${page.total} 条）`,
            说明: entries.length
              ? '池子里的数字来自检索结果，按频道编号去重、保留最早一次来源；缺数据的字段显示「未取到」，不是 0。'
              : '池子里还没有人：先用 daniel_pool({action:"append", brand, jobId}) 把检索结果追加进来（那一步会先出计划，确认后才写）。',
            下一步: entries.length
              ? (page.hasMore
                  ? `还有更多：用 daniel_pool({action:"read", brand:"${brandLabel}", offset:${nextOffset}, limit:${page.limit}, sortBy:"${page.sortBy}"}) 继续读；也可以直接 daniel_kol_screen({pool:"${brandLabel}", rules}) 拿池子里的人二筛。`
                  : `池子读完了：用 daniel_kol_screen({pool:"${brandLabel}", rules}) 直接拿池子里的人二筛，不用再贴 handle。`)
              : '先 append 再 read；池子为空时不要拿它去筛人。',
          },
        })
      }

      /* ── append：写操作（两段式：先计划、确认后带 planId 再写）── */
      if (action === 'append') {
        if (!jobId) {
          return clean({
            ok: false, command: 'pool append', exitCode: 2,
            error: { kind: 'usage', message: 'action=append 必须给 jobId（哪一次检索的结果要追加进池子）。这次没有写入、池子没变。' },
          })
        }
        const read = readPoolFile(root, brandLabel)
        if (!read.ok) {
          return clean({
            ok: false, command: `pool append ${brandLabel}`, exitCode: 2,
            error: { kind: 'pool_unreadable', message: read.message },
          })
        }
        /* 取回整条任务的结果（只读）。commit 时再取一次并用摘要比对：结果变了就拒绝写。 */
        let fetched
        try {
          fetched = await fetchResultRows(cfg, jobId)
        } catch (e) {
          return clean({
            ok: false, command: `pool append ${brandLabel}`, exitCode: 1,
            error: {
              kind: (e && e.kind) || 'pool_fetch_failed',
              message: `没读回这条检索的结果（${String((e && e.message) || e).slice(0, 200)}）：这次没有写入、池子没变。先核对 jobId，或过一会儿再试。`,
            },
          })
        }
        const rows = fetched.rows
        const digest = poolAppendDigest(keyed.key, jobId, rows)

        if (planId) {
          const claimed = claimPlan(POOL_PLANS, planId, { expectKind: 'pool_append', toolName: 'daniel_pool' })
          if (!claimed.ok) {
            return clean({ ok: false, command: `pool append ${brandLabel}`, exitCode: 2, error: claimed.error })
          }
          const p = claimed.plan
          if ((p.args && p.args.brandKey) !== keyed.key || (p.args && p.args.jobId) !== jobId) {
            return clean({
              ok: false, command: `pool append ${brandLabel}`, exitCode: 2,
              error: { kind: 'plan_changed', message: '这次要追加的品牌／任务与确认过的计划不一致，已拒绝执行。请重新 daniel_pool append 出计划并请用户重新确认。' },
            })
          }
          if (digest !== p.digest) {
            return clean({
              ok: false, command: `pool append ${brandLabel}`, exitCode: 2,
              error: { kind: 'plan_changed', message: '这条检索的结果在确认后发生了变化（候选增删了），计划内容与用户确认时不一致，已拒绝写入。请重新出计划并重新确认。' },
            })
          }
          // 执行前重读一次池子：确认后可能刚好有人追加过别的任务，这里按最新内容增量写，不覆盖。
          const fresh = readPoolFile(root, brandLabel)
          if (!fresh.ok) {
            return clean({ ok: false, command: `pool append ${brandLabel}`, exitCode: 2, error: { kind: 'pool_unreadable', message: fresh.message } })
          }
          const applied = appendRowsToPool(fresh.pool, { jobId, rows })
          const written = writePoolFile(root, applied.pool)
          if (!written.ok) {
            return clean({
              ok: false, command: `pool append ${brandLabel}`, exitCode: 1,
              error: { kind: 'pool_write_failed', message: `${written.message}这次没有写入成功，池子保持原样；检查数据落点是否可写（DANIEL_HOME）后再试。` },
            })
          }
          // 回读：不信"写成功"，以文件里的实际内容为准
          const back = readPoolFile(root, brandLabel)
          const backEntries = back.ok ? entriesOf(back.pool) : []
          const backLast = back.ok ? lastAppendView(back.pool) : null
          const okBack = back.ok && backLast && backLast.jobId === jobId && backLast.新增 === applied.本轮新增
          return clean({
            ok: Boolean(okBack),
            command: `pool append ${brandLabel} ${jobId}`,
            exitCode: okBack ? 0 : 1,
            data: {
              动作: 'append',
              品牌: brandLabel,
              任务编号: jobId,
              池子人数: backEntries.length,
              本轮新增: backLast ? backLast.新增 : applied.本轮新增,
              重复跳过: backLast ? backLast.重复跳过 : applied.重复跳过,
              ...(applied.无编号 ? { 无频道编号: applied.无编号 } : {}),
              ...(applied.超出上限 ? { 超出池子上限: applied.超出上限 } : {}),
              池子落点: written.path,
              回读: {
                已落盘: Boolean(back.ok && back.exists),
                池子人数: backEntries.length,
                最近追加: backLast || '未取到',
                结论: okBack ? '回读一致：这次追加的条数与来源都对得上' : '回读不一致：文件里的最近追加与本次不符，先别继续往下用，核对后再重试',
              },
              下一步: '把「池子人数／本轮新增／重复跳过」报给用户；要二筛就 daniel_kol_screen({pool:"' + brandLabel + '", rules})，要翻页看池子就 daniel_pool({action:"read", brand:"' + brandLabel + '", sortBy:"avgViews"})。',
            },
            ...(okBack ? {} : { error: { kind: 'pool_readback_mismatch', message: '写进去了，但回读与本次追加对不上（可能被别的写入覆盖）。先核对池子内容，再决定是否重试。' } }),
          })
        }

        const stats = appendRowsToPool(read.pool, { jobId, rows })
        if (stats.已追加过) {
          return clean({
            ok: true,
            command: `pool append ${brandLabel} ${jobId}`,
            exitCode: 0,
            data: {
              动作: 'append',
              品牌: brandLabel,
              任务编号: jobId,
              已追加过: true,
              池子人数: entriesOf(read.pool).length,
              本轮新增: 0,
              重复跳过: rows.length,
              说明: '这个任务之前已经追加过（同一 jobId 幂等）：本次一条都没有重复入库，池子没变。',
              下一步: '直接 daniel_kol_screen({pool:"' + brandLabel + '", rules}) 二筛，或 daniel_pool read 翻页看池子。',
            },
          })
        }
        const planView = poolAppendPlanView({
          brand: read.pool['品牌'] || brandLabel,
          path: read.path,
          jobId,
          fetched: rows.length,
          willAdd: stats.本轮新增,
          duplicates: stats.重复跳过,
          noId: stats.无编号,
          overflow: stats.超出上限,
          current: entriesOf(read.pool).length,
          after: stats.pool['人数'],
        })
        const r = addPlan(POOL_PLANS, {
          kind: 'pool_append',
          brand: keyed.key,
          query: jobId,
          limit: rows.length,
          args: { brandKey: keyed.key, jobId },
          digest,
        })
        return clean({
          ok: true,
          command: `pool append ${brandLabel} ${jobId}`,
          exitCode: 3,
          data: {
            planId: r.planId,
            过期秒数: r.过期秒数,
            计划: planView,
            影响: {
              会写什么: `只写本地池子文件 ${read.path}（按频道编号增量并入，不覆盖已有的人）`,
              不会动什么: '不改 Daniel 远端、不动用户其它目录、不删池子里已有的人',
              本次是否落盘: '没有（这一步只出计划；带 planId 再调一次才写）',
            },
            ...(rows.length === 0 ? { 提示: '这条任务当前没有返回任何候选（可能还在跑或检索式太窄）：现在追加只会记下任务来源，不会有人进池子。' } : {}),
            下一步: '把「将新增／重复跳过／池子现有→追加后／写入落点」原样讲给用户；用户明确说「可以」后，再调用 daniel_pool({action:"append", brand, jobId, planId}) 真正写入并回读。',
          },
        })
      }

      /* ── dedupe：写操作（两段式）── */
      const read = readPoolFile(root, brandLabel)
      if (!read.ok) {
        return clean({
          ok: false, command: `pool dedupe ${brandLabel}`, exitCode: 2,
          error: { kind: 'pool_unreadable', message: read.message },
        })
      }
      const stats = dedupePoolEntries(read.pool)
      const digest = poolDedupeDigest(keyed.key, stats['移除的频道编号'])
      if (planId) {
        const claimed = claimPlan(POOL_PLANS, planId, { expectKind: 'pool_dedupe', toolName: 'daniel_pool' })
        if (!claimed.ok) {
          return clean({ ok: false, command: `pool dedupe ${brandLabel}`, exitCode: 2, error: claimed.error })
        }
        const p = claimed.plan
        if ((p.args && p.args.brandKey) !== keyed.key) {
          return clean({
            ok: false, command: `pool dedupe ${brandLabel}`, exitCode: 2,
            error: { kind: 'plan_changed', message: '这次要去的品牌与确认过的计划不一致，已拒绝执行。请重新出计划并请用户重新确认。' },
          })
        }
        const fresh = readPoolFile(root, brandLabel)
        if (!fresh.ok) {
          return clean({ ok: false, command: `pool dedupe ${brandLabel}`, exitCode: 2, error: { kind: 'pool_unreadable', message: fresh.message } })
        }
        const freshStats = dedupePoolEntries(fresh.pool)
        if (poolDedupeDigest(keyed.key, freshStats['移除的频道编号']) !== p.digest) {
          return clean({
            ok: false, command: `pool dedupe ${brandLabel}`, exitCode: 2,
            error: { kind: 'plan_changed', message: '池子在确认后发生了变化（重复项与计划不一致），已拒绝执行。请重新出计划并重新确认。' },
          })
        }
        if (freshStats['移除'] === 0) {
          return clean({
            ok: true, command: `pool dedupe ${brandLabel}`, exitCode: 0,
            data: { 动作: 'dedupe', 品牌: brandLabel, 池子人数: entriesOf(fresh.pool).length, 移除: 0, 说明: '池子里没有重复（按频道编号），这次没有改动文件。' },
          })
        }
        const written = writePoolFile(root, freshStats.pool)
        if (!written.ok) {
          return clean({
            ok: false, command: `pool dedupe ${brandLabel}`, exitCode: 1,
            error: { kind: 'pool_write_failed', message: `${written.message}这次没有写入成功，池子保持原样。` },
          })
        }
        const back = readPoolFile(root, brandLabel)
        const backEntries = back.ok ? entriesOf(back.pool) : []
        const okBack = back.ok && backEntries.length === freshStats['去重后人数']
        return clean({
          ok: Boolean(okBack),
          command: `pool dedupe ${brandLabel}`,
          exitCode: okBack ? 0 : 1,
          data: {
            动作: 'dedupe',
            品牌: brandLabel,
            池子人数: backEntries.length,
            移除: freshStats['移除'],
            去重后: backEntries.length,
            ...(freshStats['无编号'] ? { 无频道编号: freshStats['无编号'] } : {}),
            池子落点: written.path,
            回读: { 已落盘: Boolean(back.ok && back.exists), 池子人数: backEntries.length, 结论: okBack ? '回读一致：去重后的人数对得上' : '回读不一致：先核对池子内容再继续' },
            下一步: '把「移除几条、去重后还剩几人」报给用户；继续二筛用 daniel_kol_screen({pool:"' + brandLabel + '", rules})。',
          },
          ...(okBack ? {} : { error: { kind: 'pool_readback_mismatch', message: '写进去了，但回读的人数对不上。先核对池子内容，再决定是否重试。' } }),
        })
      }
      if (stats['移除'] === 0) {
        return clean({
          ok: true, command: `pool dedupe ${brandLabel}`, exitCode: 0,
          data: {
            动作: 'dedupe',
            品牌: brandLabel,
            池子人数: entriesOf(read.pool).length,
            移除: 0,
            ...(stats['无编号'] ? { 无频道编号: stats['无编号'] } : {}),
            说明: '池子里没有重复（按频道编号），不用去重、也没有改文件。',
          },
        })
      }
      const r = addPlan(POOL_PLANS, {
        kind: 'pool_dedupe',
        brand: keyed.key,
        query: 'dedupe',
        limit: entriesOf(read.pool).length,
        args: { brandKey: keyed.key },
        digest,
      })
      return clean({
        ok: true,
        command: `pool dedupe ${brandLabel}`,
        exitCode: 3,
        data: {
          planId: r.planId,
          过期秒数: r.过期秒数,
          计划: {
            动作: '按频道编号去重',
            品牌: brandLabel,
            池子落点: read.path,
            池子现有: entriesOf(read.pool).length,
            将移除: stats['移除'],
            去重后: stats['去重后人数'],
            ...(stats['无编号'] ? { 无频道编号: stats['无编号'] } : {}),
            保留口径: '每个频道编号保留**最早一次来源**的那条（入池时间最早的），不用后来的数据覆盖',
          },
          影响: {
            会写什么: `只写本地池子文件 ${read.path}`,
            不会动什么: '不改 Daniel 远端、不动用户其它目录、不删除「最早来源」的那条记录',
            本次是否落盘: '没有（这一步只出计划；带 planId 再调一次才写）',
          },
          下一步: '把「将移除几条、去重后几人、保留最早来源」讲给用户；用户明确说「可以」后，再带 planId 调一次 daniel_pool({action:"dedupe", brand, planId}) 真正写入并回读。',
        },
      })
    },
  }))

  /* ── 批量只读：一次工具调用跑多条只读命令（省掉多轮往返）──── */
  ctx.tools.register(tool({
    name: 'daniel_batch',
    description:
      '[Daniel] 一次调用执行**多条只读命令**（最多 6 条），省掉多轮工具往返。' +
      '需要同时看几个东西时用它，例如 ["brands list --workspace 90002","skills read --name kol-screening"]。' +
      '写命令会被拒绝；写请走 daniel_write_plan → daniel_write_commit。' +
      `📄 每条命令 data 里的顶层列表都显式分页（默认 ${PAGE_DEFAULT} 条、上限 ${PAGE_MAX}）：带「总行数／本页行数／还有更多／下一页 offset／已截断」；` +
      '还有更多时用 daniel_run 单跑该命令并传 offset／limit 取下一批，不要拿第一页当全部。',
    parameters: {
      calls: {
        type: 'array', required: true,
        items: { type: 'array', items: { type: 'string' } },
        description: '每条命令是一个 argv 数组，如 [["brands","list","--workspace","90002"]]',
      },
    },
    execute: async (args) => {
      const calls = (args && args.calls) || []
      if (!calls.length) return clean({ ok: false, command: 'batch', exitCode: 2, error: { kind: 'usage', message: 'calls 不能为空' } })
      if (calls.length > 6) return clean({ ok: false, command: 'batch', exitCode: 2, error: { kind: 'usage', message: '一次最多 6 条' } })
      const results = []
      for (const argv of calls) {
        const a = (argv || []).map(String)
        const r = await runDaniel(cfg, a)
        const entry = { command: a.join(' '), ok: r.ok, exitCode: r.exitCode }
        // 缺失数据用**文字**表达，绝不留 null（宿主校验会因 null 判 not lossless JSON）：
        //   写命令被挡下 → 明确说该走两段式；命令没返回数据 → 明确说未取到；
        //   有数据 → 清洗后过 prune()，把 CLI 原始数据里的 null 一并清掉。
        if (r.exitCode === 3) entry.data = '（不适用：这条是写操作，请走 daniel_write_plan → daniel_write_commit）'
        else if (r.data) {
          // 批量没有逐条 offset 参数：默认第一页（50）＋显式截断声明；
          // 下一批参数指向 daniel_run（它已支持 offset/limit），不让人卡在“只有 50 条”。
          entry.data = paginateLists(prune(renameAndScrub(r.data)), {
            offset: 0,
            limit: PAGE_DEFAULT,
            nextParams: (field, page) => ({
              列表字段: field,
              offset: page['下一页 offset'],
              limit: page.limit,
              用法: `daniel_run({ argv: ${JSON.stringify(a)}, offset: ${page['下一页 offset']}, limit: ${page.limit} })`,
            }),
          })
        } else entry.data = '（未取到：这条命令没有返回数据）'
        if (r.error) entry.error = { kind: r.error.kind || 'error', message: String(r.error.message || '').slice(0, 200) }
        results.push(entry)
      }
      return finish('daniel_batch', args, clean({ ok: results.every((x) => x.ok), command: `batch(${results.length})`, exitCode: 0, data: { results } }))
    },
  }))

  /* ── 追问闸：模糊需求一次对齐（TICKET-218 · A）───────────────────
   *
   * 只做**参数级**追问（缺市场／缺粉丝区间／缺内容形式／缺交付形态／缺时间窗／
   * 缺是否排重／缺数量上限／缺交付时点）；口径级模糊（"什么算高自然表现"）不在这里，
   * `口径类[]` 只列名字与影响，明写「属口径判断，插件不代拟」。
   *
   * **不执行任何取数**：本工具只调本地 CLI（`daniel clarify plan`，离线、不联网、不读账号），
   * 插件层只做参数搬运与结果透传；返回体里不可能出现品牌名／红人数／金额这类业务数据，只有清单。
   * 也不进 trace 白名单：追问清单不是筛选/评估结论，没有「我筛掉了什么」可讲。
   */
  ctx.tools.register(tool({
    name: 'daniel_clarify',
    description:
      '[Daniel] **需求还模糊时，先调这一个工具把要问的一次问全**（不要自己一轮轮追问用户）。' +
      '输入用户原话或需求摘要（need）＋可选场景（topic：kol_search 找红人／list_ops 名单处理／brand_setup 品牌建档），' +
      '返回四块：① 缺项（每项都带「为什么问」和不答时的默认值）② 优先补（Top3，按对结果的影响排序）' +
      '③ 口径类（只列需要业务口径判断的名字与影响，**插件不给判据**）④ 下一步（答多少都行，未答按默认口径跑并在结论里标注）。' +
      '清单最多 8 项，超出的会写明「其余按默认口径执行」。' +
      '⚠️ 用户需求已经说得够清楚时**不要调**这个工具（调了会返回「参数已齐」），直接干活。' +
      '**找红人（kol_search）走动态追问**：第一次调用只出「选择面」（五类方向＋举例＋默认）；' +
      '把用户回答原样传进 reply 再调一次，它会算覆盖度——说清三门以上直接回「确认」，否则只追问最关键的 2–3 项；' +
      '最多追问 2 轮（传 round 递增），到上限按默认跑并标「未确认」。' +
      '本工具**不取数**：返回里只有清单，没有任何品牌名、红人数或金额。' +
      '品牌可选：不用先选品牌，返回会标「跨品牌」口径。',
    parameters: {
      need: {
        type: 'string',
        required: true,
        description: '用户原话或需求摘要（如"帮我找一批测评红人"）。只用于判断哪些参数已经说了，不会回显给用户。',
      },
      topic: {
        type: 'string',
        enum: [...CLARIFY_TOPICS],
        description: '场景（可选）：kol_search＝找红人／建名单；list_ops＝名单合并去重比对；brand_setup＝品牌建档。不填按通用清单。',
      },
    },
    execute: async (args) => {
      const need = String((args && args.need) || '').trim()
      if (!need) {
        return clean({
          ok: false, command: 'clarify', exitCode: 2,
          error: {
            kind: 'usage',
            message: 'need 不能为空：把用户原话或需求摘要传进来，才判断得出哪些参数已经说了。',
          },
        })
      }
      // 业务判断已下沉到 CLI：插件只搬参数，`command` 写死为 'clarify'（**不透传** CLI 的 `clarify.plan`）
      const r = await runClarify(runDaniel, cfg, 'plan', { need, topic: args && args.topic })
      return clean({ ok: r.ok, command: TOOL_COMMAND.plan, exitCode: r.exitCode, data: withBrandScope(r.data), error: r.error })
    },
  }))

  ctx.tools.register(tool({
    name: 'daniel_screen_ask',
    description:
      '[Daniel] **找红人专用：一次给全 ＋ 按回答动态追问**（不要自己一轮轮问用户）。' +
      '第一次调用只传 need（用户原话），它出「选择面」：五类方向（内容与垂类／受众与地域／表现与规模／商业与合作／排除项）＋举例＋默认值，' +
      '并告诉用户可以一句话说全。' +
      '用户回答后，把回答原样传进 reply 再调一次，它会算**覆盖度**：说清三门以上直接回「确认」（0 追问）；' +
      '否则只追问最关键的 2–3 项。最多 2 轮（第 2 次带 round=2），到上限不再问、按默认跑，并列出「未确认项」。' +
      '**与 daniel_clarify 的分工**：clarity 负责通用参数对齐（名单处理／品牌建档等）；本工具只负责找红人这一件事，' +
      '两者职责不重叠，用户需求已经说清楚时不要调。' +
      '本工具**不取数**：返回里没有任何品牌名、红人数或金额。' +
      '品牌可选：不用先选品牌，返回会标「跨品牌」口径。',
    parameters: {
      need: { type: 'string', required: true, description: '用户原话（如"帮我找 20 个做智能眼镜测评的红人"）。' },
      reply: { type: 'string', description: '（可选）用户对「选择面」的原话回答。不传＝首次调用，只出选择面。' },
      round: { type: 'number', description: '（可选）第几轮问答，从 1 起；到 2 轮不再追问，按默认跑并标「未确认」。' },
    },
    execute: async (args) => {
      const need = String((args && args.need) || '').trim()
      if (!need) {
        return clean({
          ok: false, command: 'screen_ask', exitCode: 2,
          error: { kind: 'usage', message: 'need 不能为空：把用户原话传进来，才判断得出该问哪几件事。' },
        })
      }
      // 同上：参数搬运 + 透传；`command` 写死为 'screen_ask'
      const r = await runClarify(runDaniel, cfg, 'ask', {
        need, reply: args && args.reply, round: args && args.round,
      })
      return clean({ ok: r.ok, command: TOOL_COMMAND.ask, exitCode: r.exitCode, data: withBrandScope(r.data), error: r.error })
    },
  }))

  /* ── 写操作第一段：干跑出计划 ───────────────────────────── */
  ctx.tools.register(tool({
    name: 'daniel_write_plan',
    description:
      '[Daniel] 写操作第一步（**不写入任何东西**）：对一条写命令做干跑，返回执行计划、影响范围、将被改动的具体对象，以及 planId。把这份计划原样呈现给用户，等用户明确说「可以／继续」后，再用 daniel_write_commit 执行。**不要**改用仪器、也不要用底层接口绕开这条链。一次 plan 只能 commit 一次，5 分钟过期。',
    parameters: {
      argv: {
        type: 'array', required: true, items: { type: 'string' },
        description: '完整写命令与参数（不要再加 --confirm），如 ["brands","update","--brand","3690002","--description","新简介"]',
      },
    },
    execute: async (args) => {
      const argv = ((args && args.argv) || []).map(String).filter((s) => s !== '--confirm')
      if (!argv.length) return clean({ ok: false, command: 'write_plan', exitCode: 2, error: { kind: 'usage', message: 'argv 不能为空' } })
      const r = await runDaniel(cfg, argv)
      if (r.exitCode !== 3) {
        return clean({
          ok: false, command: argv.join(' '), exitCode: r.exitCode, data: r.data,
          error: {
            kind: 'not_a_write_or_rejected', message: '干跑没有返回「待确认」：这可能是只读命令，或权限／参数校验已拒绝。',
          },
        })
      }
      const planId = createHash('sha256')
        .update(argv.join(' ') + '|' + Date.now() + '|' + Math.random())
        .digest('hex').slice(0, 20)
      PLANS.set(planId, { argv, objectsDigest: digestOf(argv, r.data), createdAt: Date.now(), used: false })
      return clean({
        ok: true, command: argv.join(' '), exitCode: 3,
        data: {
          planId,
          过期秒数: PLAN_TTL_MS / 1000,
          计划: planView((r.data && r.data.plan) || null, (r.data && r.data.action) || null),
          危险提示: (r.data && r.data.danger) || null,
          下一步: '把「动作／影响对象／将要改动／影响范围」讲给用户确认；用户说「可以」后再调用 daniel_write_commit(planId)。不要提到接口或字段名。',
        },
      })
    },
  }))

  /* ── 写操作第二段：凭确认执行 ───────────────────────────── */
  ctx.tools.register(tool({
    name: 'daniel_write_commit',
    description:
      '[Daniel] 写操作第二步：凭 planId 真正执行（等于 CLI 的 --confirm）。只在用户明确确认过**同一份计划**后调用。三条硬约束：① 计划内容必须与干跑时一致（对象或参数变了会被拒）；② 一次 plan 只能执行一次，5 分钟过期；③ 删除类必须回填目标名（delete_token）。',
    parameters: {
      plan_id: { type: 'string', required: true, description: 'daniel_write_plan 返回的 planId' },
      delete_token: { type: 'string', description: '删除类操作必填：把目标名原样再写一遍（如名单名、品牌名）' },
    },
    execute: async (args) => {
      const planId = String((args && args.plan_id) || '')
      const rec = PLANS.get(planId)
      if (!rec) return clean({ ok: false, command: 'write_commit', exitCode: 2, error: { kind: 'unknown_plan', message: 'planId 不存在或已过期。请重新 daniel_write_plan。' } })
      if (rec.used) return clean({ ok: false, command: 'write_commit', exitCode: 2, error: { kind: 'plan_used', message: '该 plan 已执行过一次（一次确认只对一次执行有效）。请重新 plan。' } })
      if (Date.now() - rec.createdAt > PLAN_TTL_MS) {
        PLANS.delete(planId)
        return clean({ ok: false, command: 'write_commit', exitCode: 2, error: { kind: 'plan_expired', message: 'plan 已超过 5 分钟有效期。请重新 daniel_write_plan。' } })
      }
      // 硬约束 ①：执行前重跑一次干跑，比对「将被改动的对象／参数」是否与确认时一致
      const dry = await runDaniel(cfg, rec.argv)
      if (dry.exitCode !== 3) {
        PLANS.delete(planId)
        return clean({ ok: false, command: rec.argv.join(' '), exitCode: dry.exitCode, data: dry.data, error: { kind: 'plan_stale', message: '执行前复核未通过（目标或权限已变化）。请重新 plan。' } })
      }
      if (digestOf(rec.argv, dry.data) !== rec.objectsDigest) {
        PLANS.delete(planId)
        return clean({ ok: false, command: rec.argv.join(' '), exitCode: 2, error: { kind: 'plan_changed', message: '计划内容与用户确认时不一致（对象／影响范围发生变化），已拒绝执行。请重新 plan 并请用户重新确认。' } })
      }
      // 硬约束 ③：删除类必须回填目标名
      const isDelete = rec.argv.includes('delete') || rec.argv.includes('delete-campaign') || rec.argv.some((a) => a.endsWith('-delete'))
      const dt = (args && args.delete_token) ? String(args.delete_token) : ''
      if (isDelete && !dt) {
        return clean({ ok: false, command: rec.argv.join(' '), exitCode: 2, error: { kind: 'delete_token_required', message: '删除类操作必须回填目标名（delete_token），形同 CLI 的 --delete-token。' } })
      }
      const execArgs = [...rec.argv, '--confirm']
      if (isDelete && dt) execArgs.push('--delete-token', dt)
      rec.used = true                                   // 硬约束 ②：一次一用
      const r = await runDaniel(cfg, execArgs)
      PLANS.delete(planId)
      return clean({ ok: r.ok, command: rec.argv.join(' '), exitCode: r.exitCode, data: r.data, error: r.error })
    },
  }))

  /* ── 红人链路引导（导师式：先全景、再问阶段、最后只给当前这一段；只读，不写任何系统）── */
  ctx.tools.register(tool({
    name: 'kol_guide',
    description:
      '[Daniel] 红人链路引导（先看清这段，再决定动不动手）：用户问「红人要做什么 / 从哪开始 / 不知道怎么下手」时**先调用本工具**，' +
      '**任何红人相关请求（找人/筛人/报价/建联/复盘）都先调用本工具拿判断依据，再决定是否执行检索**。' +
      '三阶段 14 个节点里，第一次不带 stage 调只返回**精简全景**（每段做什么＋这一段有哪几步）＋ 4–5 个阶段选项，' +
      '**这时只给建议起点，不给全量计划**。要定位就问用户当前在哪一步（把「阶段选项」给他挑）；问的是声量／舆情／竞品／报告这类洞察问题时不必问阶段。' +
      '用户回了阶段，把他的原话（或选项文案）传进 stage 再调一次，才返回从该节点起的计划与下一节点。' +
      '**不要直接给检索式，不要给「确认提交」，也不要一次倒出 14 步。**只给引导，不替用户决定；没有依据的地方照实说，不要编。' +
      '返回里的「节点能力」写清**当前节点与下一节点靠谁完成**（Daniel 哪个模块／我写我算／你亲自办）；' +
      '「基座能力」（9 个模块的只读索引）只在 includeSop=true 时随「全量SOP」一起给，默认不下发——别每轮报模块菜单。' +
      '**只讲当前这一段**，别把 14 条念给用户。' +
      '返回里的「判据」是这句话／这一步能用的门槛（订阅、均播、互动率、报价三档处置，带数字和「什么时候该调」）：' +
      '回答时拿它下判断，不要另造阈值，也不要把它当成流程念一遍。' +
      '返回里的「能力建议」是这句话命中的**营销能力族**（最多 2 条，如内容提及／SOV／增量／报告／报价／写操作）；' +
      '「可直接执行」只在**唯一命中读能力、且参数够**时出现，是现在就能调的 {tool, argv, 说明}；缺参数或命中多条时它不会出现，' +
      '这时按「需要参数」说清还缺什么，不要反问「要不要跑」。' +
      '**营销类问题不需要用户点名工具**；写操作（建名单／归档／打标签）永远先给计划等确认。' +
      '品牌可选：没给 brandId 就按「跨品牌」口径并在结论里标注，不要追问品牌。' +
      '返回顶层的「调用提示」写明了本轮能不能调检索类工具，照它执行：阶段还没问出来之前，一次检索计划都不要出。阶段只能由用户明说或选择，不要根据历史对话推断「用户已经到某一步」。',
    parameters: {
      question: { type: 'string', required: true, description: '用户原话，例如「我想给这个项目找红人，要怎么做」' },
      stage: { type: 'string', description: '用户说的阶段原话或选项文案，例如「刚开完 kickoff」「还没开始」「已经在找人」「已发出首封」；还没问出来就别传' },
      from: { type: 'string', description: '计划起点节点编号（可选）：只在用户明确指了某一步时给；给的是旧编号（如 3.12）会自动折算到新编号' },
      taskId: { type: 'string', description: '任务编号（可选）：给了就带上已完成的进度，并保存计划快照' },
      brandId: { type: 'string', description: '品牌编号（可选）：不传＝跨品牌口径（不会报错，也不会拦着不让跑）' },
      workspace: { type: 'number', description: 'Daniel 工作区编号（可选，如 90002）：给了才会在「可直接执行」里给出能直接跑的调用；没有就只给能力方向' },
      have: { type: 'array', description: '已经有的东西对应的节点编号，例如已有名单就传 ["2.1","2.2","2.3"]' },
      to: { type: 'string', description: '计划终点节点编号，默认 2.4（写进 Daniel 名单）' },
      includeSop: { type: 'boolean', description: '是否带上「全量SOP」（14 条正文，约 9KB）与「基座能力」（9 个模块的索引）。默认 false 不带；只有用户明确要看全链路细节／问「这块谁来做」时才传 true' },
    },
    execute: async (args) => {
      const question = String((args && args.question) || '')
      const stageText = String((args && args.stage) || '').trim()
      /* 品牌全部可选：没给就按「跨品牌」口径继续跑（不报错、不拦），并在返回里标注。
       * 工作区也只在「可直接执行」里用到：没有就只给能力方向，不硬要。 */
      const rawBrand = args && (args.brandId ?? args.brand)
      const brandId = rawBrand === undefined || rawBrand === null || String(rawBrand).trim() === ''
        ? ''
        : String(rawBrand).trim()
      const rawWorkspace = args && (args.workspace ?? args.workspaceId)
      const workspace = rawWorkspace === undefined || rawWorkspace === null || String(rawWorkspace).trim() === ''
        ? ''
        : String(rawWorkspace).trim()
      /* 营销问题 → 能力族：给模型一张「这一句话能跑什么」的卡，不用它猜工具名。
       * 只有唯一命中读能力且参数够时才给「可直接执行」，避免一次性把几条链路都跑起来。 */
      const capabilities = routeCapability(question)
      const direct = capabilities.length === 1
        ? planExecution(capabilities[0], { workspace, brandId, question })
        : null
      /* 全量 SOP 默认不带：14 条正文约 9KB，客户端已有静态资源，不再每轮塞进上下文。
       * 只有显式 includeSop=true 才带；读不到文件时 allBrief() 返回空对象，不影响主返回。 */
      const wantSop = Boolean(args && args.includeSop === true)
      let r = null
      try { r = await routeSmart(question, loadDict()) } catch { r = null }
      /* 只有真置信（词法过阈值或模型选中）才当定位；低置信的候选只留在「候选」里，
       * 否则一句"要做点红人合作"会被当成"已经在找人"，把建议起点带到 2.1。 */
      const routed = r && r.capabilityId && (r.source === 'lexical' || r.source === 'semantic')
        ? r.capabilityId
        : null
      const hit = routed
        ? { id: routed, name: (KOL_NODES.find(n => n.id === routed) || {}).name, phase: routed.split('.')[0] }
        : locateNode(question)
      const found = detectStage(stageText)
      const ids = KOL_NODES.map(n => n.id)
      const nodeOf = (id) => KOL_NODES.find(n => n.id === id) || null

      /* 旧编号兼容：历史会话与旧报告里给的是 34 节点时代的编号（1.4、2.9、3.12…）。
       * 先折到新编号再算计划，并在返回里注明「（已合并到 X.Y）」；
       * 新编号永远优先，所以同一个字符串（如 3.4）不会被折回上一版的含义。 */
      const legacy = []
      const fold = (raw, where) => {
        const r = foldNodeId(raw)
        if (r.merged) legacy.push({ 旧编号: r.from, 新编号: r.id, 说明: r.note, 用在: where })
        return r.id
      }
      const fromArg = args && args.from !== undefined && args.from !== null && String(args.from).trim() !== ''
        ? fold(args.from, '起点')
        : ''
      const toArg = args && args.to !== undefined && args.to !== null && String(args.to).trim() !== ''
        ? fold(args.to, '终点')
        : ''

      /* 问题类型：先判这句话问的是哪一类事，再决定要不要阶段（12 类，见 question-type.js）。
       * 只有 flow（推进流程）与 kickoff（立项）适用阶段；其余 10 类（含 insight）
       * 一律不问阶段——即使调用方顺手传了 stage／from，也不把阶段卡塞回给用户。 */
      const qtype = classifyQuestion(question, { stage: stageText, from: fromArg, to: toArg })
      const qtypeDef = QUESTION_TYPES.find(t => t.id === qtype.id)
      const questionType = qtypeDef ? { ...qtype, 输出形态: qtypeDef.输出形态 } : qtype
      /* 10 类「不问阶段」的问题一律不进阶段视图——哪怕调用方顺手传了 stage／from。
       * 阶段是给 flow／kickoff 用的；数据、执行、写操作类拿到阶段选项只会又把用户带回
       * 「你在哪一步」。 */
      const hideStage = qtype.适用阶段 !== '是'

      /* 起点：显式 from ＞ 用户说的阶段之后那一步 ＞ 这句话定位到的节点 ＞ 1.1。
       * 没确认阶段时这只是一个「建议起点」，不能让模型当成结论。 */
      let startId = String(fromArg || (found && found.next && found.next.id) || (hit && hit.id) || '1.1')
      if (!ids.includes(startId)) startId = '1.1'
      const startIndex = ids.indexOf(startId)
      const startNode = nodeOf(startId)
      /* 终点：默认 2.4（写进名单）。起点在它之后时按起点收口，
       * 否则 buildPlan 的终点在起点之前，计划会是空的。 */
      const goalBase = String(toArg || (startIndex > ids.indexOf('2.4') ? startId : '2.4'))

      /* 认出了阶段（或用户直接点了起点）才给计划；否则只到全景。 */
      const wantPlan = Boolean(found) || Boolean(fromArg)

      const extraHave = Array.isArray(args && args.have)
        ? args.have.map(x => fold(String(x), '已有')).filter(x => ids.includes(x))
        : []

      let plan
      let progress = null
      /* 计划节点的 owner 必须与同一响应里的「节点能力.kind」同源，否则用户在
       * 「计划」看到 bot、在「节点能力」看到 gap/user，等于两套归属。
       * 有 modules 映射就用它的执行口径（bot/daniel/user/gap）；
       * 没有映射（旧编号快照等）才回落计划引擎给的 dict owner。 */
      const execOwnerOf = (id, fallback) => (rawOf(id) ? backingOf(id).kind : fallback)
      const withExecOwner = (n) => ({ ...n, owner: execOwnerOf(n.id, n.owner) })
      /* 节点列：flow／kickoff 每一轮都要有一份，**包括还没问出阶段的第一轮**。
       *
       * 为什么第一轮也要有：路径卡与看板认两件事——这一轮调过 `kol_guide`，以及回执
       * 里能读出「当前节点」。第一轮原先只给「建议起点」、不给 `节点`，等于这一轮没有
       * 路径数据（用户看到的就是「回答下面没有本次路径卡」）。这里补的是**给路径图用的
       * 节点列**，不改回答纪律：`状态／说明` 仍写着只讲当前这一段，后面的节点不念给用户。 */
      const nodesFor = (from, passedList = []) => {
        const d = loadDict()
        const e = loadEdges()
        const built = buildPlan({ goal: goalBase, dict: d, edges: e, done: passedList, have: passedList })
        /* 起点不在终点回溯链上时（1.4／1.6／2.2 这类），补进计划开头，
         * 否则「从这一步起」会把这步本身弄丢。 */
        let nodes = built.nodes
        if (!nodes.some(n => n.id === from)) {
          const sn = d.find(c => c.id === from)
          if (sn) nodes = [{ id: sn.id, name: sn.name, owner: sn.owner, ready: true }, ...nodes]
        }
        return {
          分层: nodes === built.nodes ? built.layers : layerize(nodes, e),
          就绪: nodes.filter(n => n.ready).map(n => n.id),
          节点: nodes.map(withExecOwner),
        }
      }
      if (hideStage) {
        /* 非阶段类：不存在「先问阶段」，也不给节点列／看板——洞察类不该出现路径字段。
         * 其余非阶段类（找人／报价／写操作…）靠顶层 `定位`／`下一节点` 给出当前节点，
         * 路径卡读的就是这两个字段，不必再塞一份计划（那会把洞察类也变成「有路径」）。 */
        plan = { 不适用: '这是数据/执行类问题，不需要阶段' }
      } else if (!wantPlan) {
        /* 先问阶段：语义上仍不给「起点／终点」，但节点列要留下——路径图与看板靠它画。
         * 读不到字典时只降级节点列，建议起点照给。 */
        let suggestedNodes = { 分层: [], 就绪: [], 节点: [] }
        try { suggestedNodes = nodesFor(startId, []) } catch { suggestedNodes = { 分层: [], 就绪: [], 节点: [] } }
        plan = {
          状态: '先问阶段，暂不给全量',
          说明: '这一段只到全景：确认他到了哪个阶段之后，再给这一步的 2–3 个动作，不一次倒出全部节点（节点列只给路径图用）',
          建议起点: startNode ? { id: startNode.id, name: startNode.name, own: startNode.own, what: startNode.what } : { id: '1.1', name: '开启动会，定这轮要什么' },
          ...suggestedNodes,
        }
      } else {
        try {
          const d = loadDict()
          const e = loadEdges()
          if (args && args.taskId) {
            /* 带任务进度时按库里真实状态算，不动既有链路。 */
            const pr = planWithProgress({ taskId: String(args.taskId), brandId, goal: goalBase, dict: d, edges: e, have: extraHave })
            plan = { 分层: pr.plan.layers, 就绪: pr.plan.nodes.filter(n => n.ready).map(n => n.id), 节点: pr.plan.nodes.map(withExecOwner) }
            progress = { 版本: pr.version, 已完成: Object.entries(pr.statuses).filter(([, v]) => v === 'done').map(([k]) => k), 变化: pr.diff }
          } else {
            /* 起点之前的强前置才算「已过」：只有软边或没有入边的节点不该被顺手标成做过。 */
            const goalClosure = closure(goalBase, e)
            const passed = ids.slice(0, startIndex).filter(x => goalClosure.has(x))
            const doneIds = [...new Set([...passed, ...extraHave])]
            const built = buildPlan({ goal: goalBase, dict: d, edges: e, done: doneIds, have: doneIds })
            /* 起点不在终点回溯链上时（1.4／1.6／2.2 这类），补进计划开头，
             * 否则「从这一步起」会把这步本身弄丢。 */
            let nodes = built.nodes
            if (!nodes.some(n => n.id === startId)) {
              const sn = d.find(c => c.id === startId)
              if (sn) nodes = [{ id: sn.id, name: sn.name, owner: sn.owner, ready: true }, ...nodes]
            }
            /* 归属统一在这里落定：计划节点与「节点能力」不再各说一套。 */
            nodes = nodes.map(withExecOwner)
            plan = {
              起点: startId,
              终点: goalBase,
              分层: nodes === built.nodes ? built.layers : layerize(nodes, e),
              就绪: nodes.filter(n => n.ready).map(n => n.id),
              节点: nodes,
              按已过处理: passed,
            }
          }
        } catch { plan = { 起点: startId, 终点: goalBase, 分层: [], 就绪: [], 节点: [] } }
      }

      /* 识别结果：认出来了给节点；没认出来别猜；没问阶段就直说还没问。 */
      let recognized
      if (stageText && found) {
        recognized = { matched: true, 原话: stageText, ...found }
      } else if (stageText) {
        recognized = { matched: false, 原话: stageText, 说明: '没听出他说的阶段，把阶段选项再给一遍让他挑' }
      } else {
        recognized = { matched: false, 说明: '还没问阶段，先把全景和选项给他' }
      }

      /* 下一节点：认出来就是阶段之后那一步；没问阶段时给定位到的（或默认的）建议，并标清依据。 */
      const next = startNode
        ? {
            id: startNode.id,
            name: startNode.name,
            own: startNode.own,
            what: startNode.what,
            依据: found ? '你说的阶段' : ((args && args.from) ? '你给的起点' : (hit ? '按这句话定位到的' : '默认起点（还没确认阶段）')),
          }
        : { 说明: '还没定下一节点' }

      /* 下一节点的 SOP 精简版（一句话／怎么做／产出／谁做／坑／判断标准）。
       * 正文读不到或 id 对不上就返回 null——只降级这个字段，不影响主返回。 */
      let nextDetail = null
      const nextId = next && next.id ? String(next.id) : ''
      if (nextId) {
        try { nextDetail = briefOf(nextId) } catch { nextDetail = null }
      }

      /* 这一轮在拆 brief／看 brief？以及手里到底有没有 brief 原文（链接／文件／正文）。
       * 两件事分开判：说了「brief 还没拆」只说明在 1.2，不等于拿到了原文。 */
      const briefRound = (() => {
        if (String(startId) === '1.2') return true
        if (/brief/i.test(question) || /brief/i.test(stageText)) return true
        if (/品牌方.{0,6}(给|发|提供)|产品资料|产品信息|以下是.{0,10}(资料|产品|brief)|拆.{0,4}(brief|资料|一页纸)/i.test(question)) return true
        // 用户整段贴资料时未必带「brief」二字：多行、够长、且带产品/市场/卖点这类词，才按 brief 处理。
        return question.length >= 300
          && (question.match(/\n/g) || []).length >= 3
          && /产品|市场|卖点|竞品|人群|品牌/i.test(question)
      })()
      const briefSource = briefRound ? briefSourceOf(question) : ''
      const hasBriefSource = Boolean(briefSource)

      /* 没有原文时，1.2 的「产出／怎么做／判断标准」会把模型推去出一页纸（定位、卖点排序、
       * 对手表）；这一轮只该给「档案里已有的事实 ＋ 缺项」。覆盖这三处，其余（一句话／谁做／坑）
       * 保持 SOP 原文不动（客户端与既有测试都按原文对齐）。 */
      if (nextDetail && nextId === '1.2' && briefRound && !hasBriefSource) {
        nextDetail = {
          ...nextDetail,
          产出: '没有 brief 原文时只交两样：Daniel 品牌档案里已有的事实（逐条标「来自 Daniel 品牌档案」）＋缺项清单（缺什么、问谁、几号前给）；判断类标「需要 brief 原文才能定」。',
          怎么做: [
            '先不动笔：只列 Daniel 品牌档案里已有的事实（品类、目标市场、行业关键词、已有竞品、样品价、简介），逐条标「来自 Daniel 品牌档案」；再列缺项清单（缺什么、问谁、几号前给），并直接向用户要 brief 原文（链接／文件／正文）。',
            '判断类（卖给谁、卖点怎么排、跟谁对打）一律标「需要 brief 原文才能定」，不从档案推导，也不写成表。',
            '检索词矩阵可以照出（十个类别 × Tag／长句／短尾词／条件词，词量下限照语料：每类：Tag ≥ 4、短尾词 ≥ 5、长句 ≥ 3，全表合计 ≥ 300 条），每条带锚点；没有 brief 原文时只标来源与假设，不包装成判断。',
          ],
          判断标准: '每条事实都能指回 Daniel 品牌档案；每个判断都写明「需要 brief 原文才能定」；没有 brief 原文时不出结论型交付，也不从档案推导。',
        }
      }

      /* 节点能力：当前（这一轮要动手的那一步）与下一节点各靠什么完成。
       * 归属只有四种：Daniel 模块／我写我算／用户自己办／缺口；映射缺失按缺口处理。
       * 2026-11-18 P0-4：只留「谁做＋这一步靠什么」——`input`／`output`／`modules` 是
       * 流程元数据，同一份数据在「下一节点详情」里已有业务说法，不在这层重复占字数。 */
      const capOf = (node) => {
        if (!node) return null
        const { modules, input, output, ...rest } = backingOf(node.id)
        return { id: node.id, name: node.name, ...rest }
      }
      const afterId = startIndex >= 0 ? ids[startIndex + 1] : ''
      const capability = {
        当前: capOf(startNode),
        下一: capOf(afterId ? nodeOf(afterId) : null),
        /* 必读语料：写邮件/报价/背调这类工序，包里本来就有成型的模板与判据，
         * 不读就等于让模型现编（2026-11-19 实测：四封 pitch 一封都没读 kol-outreach）。 */
        ...(() => {
          /* 节点 → 语料：1.2（拆 brief／出检索词矩阵）必须读 kol-discovery，
           * 否则模型会按自造的维度出词（2026-11-22 用户裁决：旧口径的维度划分是自造的，
           * 与语料 §2.1.8／§2.1.9／§2.1.10 的十类别 × Tag／长句／短尾词／条件词不一致）。 */
          const CORPUS_BY_NODE = { '1.2': 'kol-discovery' }
          const fromNodes = [startNode, afterId ? nodeOf(afterId) : null]
            .map(n => n ? (CORPUS_BY_NODE[n.id] || n.corpus || null) : null)
            .filter(Boolean)
          // 阶段没识别出来时（例如只说「给这批人写首封邮件」），按问句兜底：
          // 语料库里本来就有对应模板，不能因为没定位到节点就不给。
          const q = String((args && args.question) || '')
          const fromText = []
          if (/邮件|pitch|首封|follow\s*up|跟进|回信/i.test(q)) fromText.push('kol-outreach')
          if (/报价|砍价|还价|条款|CPM/i.test(q)) fromText.push('kol-negotiation')
          if (/背调|真实性|水军|刷量/i.test(q)) fromText.push('kol-screening')
          // 拆 brief／出检索词：没落到节点也要给语料，词表必须按语料结构出。
          if (/brief|拆\s*brief|一页纸|检索词|搜索词|词表|检索词矩阵|搜索矩阵|关键词矩阵/i.test(q)) fromText.push('kol-discovery')
          const corpus = [...fromNodes, ...fromText]
          const uniq = [...new Set(corpus)]
          return uniq.length ? { 必读语料: uniq.map(name => ({ 名称: name, 怎么读: `daniel_skills_read({skill:'${name}'})` })) } : {}
        })(),
        ...(hideStage
          ? { 说明: '这类问题不问阶段，直接按问题类型作答' }
          : (wantPlan ? {} : { 说明: '阶段还没确认，这两个只是建议起点，不要当成结论' })),
      }

      /* 判据前置（P0-4）：把包内门槛卡按**这句话命中的能力族**带 1–2 条出来，
       * 带数字、带"什么时候该调"；不是按阶段带，所以没确认阶段时也照样有判据。 */
      const capIds = capabilities.map(c => c.id)
      const criterionCards = (() => {
        const cards = []
        if (capIds.includes('pricing')) {
          /* 报价判断的判据 = 算法 ＋ 基准表 ＋ 三档处置。
           * 基准表从 values 取（SOP 原表，本机可覆盖），不写死数字，免得一改就两处打架。 */
          const PLATFORM_CN = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' }
          const baseRows = Object.entries(PLATFORM_CN).map(([p, cn]) => {
            const normal = baseOf(p, false)
            const q4 = baseOf(p, true)
            if (normal === null) return ''
            return `${cn} ${normal}${q4 !== null && q4 !== normal ? `（Q4 ${q4}）` : ''}`
          }).filter(Boolean)
          if (baseRows.length) {
            cards.push({ 维度: 'CPM 基准（美元/千次播放）', 建议: baseRows.join('、'), 依据: ['分母用近 10 条均播，不用粉丝数；同一形式的视频才可相加'] })
          }
          const calc = briefCard(loadCpmCards()['cpm.calc'])
          if (calc) cards.push(calc)
          /* 三档卡的 id 是 low／normal／high（与 judgeCpm 的 band 名 fair 不同），别按 band 名拼。 */
          for (const tier of ['low', 'normal', 'high']) {
            const one = briefCard(loadCpmCards()[`cpm.tier.${tier}`])
            if (one) cards.push(one)
          }
          return cards
        }
        if (capIds.some(id => id === 'kol-chain' || id === 'increment' || id === 'write') || /^2\./.test(String(startId))) {
          for (const id of ['threshold.followers', 'threshold.avg_views']) {
            const one = briefCard(thresholdCardOf(id))
            if (one) cards.push(one)
          }
          return cards
        }
        for (const id of ['threshold.engagement', 'threshold.recency']) {
          const one = briefCard(thresholdCardOf(id), { 依据数: 2 })
          if (one) cards.push(one)
        }
        return cards
      })()
      const whyNow = (() => {
        try { const n = getSop(nextId); return n && n['为什么现在做'] ? String(n['为什么现在做']) : '' } catch { return '' }
      })()
      /* 「这四个数怎么用」（threshold.how_to_use 的 rule）：判定阈值不是硬线，先筛一版再调。
       * 报价族不带——那边是 CPM 三档，口径不同。 */
      const howToUse = (() => {
        if (capIds.includes('pricing')) return ''
        const card = thresholdCardOf('threshold.how_to_use')
        return card && card.rule ? String(card.rule) : ''
      })()
      /* D1（v9 验收）：默认不下发全量 SOP 时，模型看不到 1.2 的「产出／判断标准」，
       * 于是把词表推到下一步。识别到这一轮在拆 brief／看 brief 时，只把 1.2 的
       * 产出与判断标准作为「判据·本步交付」带出来（不整份 SOP），让模型当场出词表。
       *
       * 越界防护（2026-11-19 用户裁决）：档案事实可以用，但必须标来源；判断类
       * （定位／卖点排序／对手关系）没有 brief 原文不许从档案推导。所以按手里
       * 有没有原文分成两条交付：有原文才给一页纸判据；没原文只给「事实＋缺项」。
       *
       * 分层口径（2026-11-22 用户裁决）：结构一律照 kol-discovery 语料，不许自造维度
       * ——十个类别 × Tag／长句／短尾词／条件词，词量下限逐字照 §2.1.10 C。 */
      const corpusMatrix = () => ({
        检索词结构: '十个类别 × Tag／长句／短尾词／条件词',
        十个类别: ['品类与形态', '竞品与替代品', '官方功能', '使用场景', '人群与职业', '内容形态与创作者类型', '市场与语言', '节奏与档期', '品牌与型号', '扩圈相邻垂类'],
        词量标准: '每类：Tag ≥ 4、短尾词 ≥ 5、长句 ≥ 3；全表合计（Tag ＋ 短尾词 ＋ 条件词 ＋ 长句）≥ 300 条；改版只增不减。',
        锚点法则: '每条词至少含 1 个锚点（形态/品类锚点或竞品品牌锚点）；能力词只能与锚点 AND 组合，无锚点的词一律废弃。',
      })
      const briefDelivery = (() => {
        if (!briefRound) return null
        let sop = null
        try { sop = getSop('1.2') } catch { sop = null }
        if (!sop) return null
        if (!hasBriefSource) {
          return {
            节点: '1.2 把 brief 拆成一页纸',
            状态: '没有 brief 原文：只列事实与缺项',
            交付: '两样：① Daniel 品牌档案里已有的事实（品类、目标市场、行业关键词、已有竞品、样品价、简介），逐条标「来自 Daniel 品牌档案」；② 缺项清单（缺什么、问谁、几号前给）。',
            判断类: '卖给谁、卖点怎么排、跟谁对打这三类，一律标「需要 brief 原文才能定」，不许从档案推导。',
            完成标准: '每条事实都带来源；每个判断都写明「需要 brief 原文才能定」；没有 brief 原文时不出结论型交付。',
            ...corpusMatrix(),
            说明: '词表是本步交付，不是下一步的产物：这一轮回答必须出现检索词矩阵；但只有档案事实时，词表只标来源与假设。只给一页纸不算完成：没有 brief 原文时一页纸本来就不该出，只出事实与缺项。',
          }
        }
        return {
          节点: '1.2 把 brief 拆成一页纸',
          交付: sop['产出'] || null,
          完成标准: sop['判断标准'] || null,
          来源标注: '档案里的事实逐条标「来自 Daniel 品牌档案」；brief 原文里的说法标出处（第几页／哪个链接）；判断类要能指回原文。',
          ...corpusMatrix(),
          说明: '词表是本步交付，不是下一步的产物：这一轮回答必须同时给出一页纸与检索词矩阵，只给一页纸不算完成，把词表推到下一步就是这一步没做完。',
        }
      })()
      /* D2（v9 验收）：写卡只在用户明确要求写入、且落点就在 2.4 时才有；
       * 其余情况不给 writeIntent，由「写卡」字段明说不要提写入。 */
      const writeRequested = /写入|入库|存名单|写进名单|落库|存进|加到名单|加进名单|写进\s*Daniel|更新品牌资料/.test(question)
      const writeIntentAllowed = String(startId) === '2.4' && writeRequested
      /* D5（v9 验收）：没有发信通道，邮件只能出草稿；这一条按轮下发，比只写在提示词里更难忽略。 */
      const emailTask = /邮件|pitch|首封|follow\s*up|回信|EDM|写封|外联/i.test(question)
      const criteria = {
        ...(briefDelivery ? { 本步交付: briefDelivery } : {}),
        ...(whyNow ? { 为什么现在做: whyNow } : {}),
        ...(criterionCards.length ? { 门槛: criterionCards } : {}),
        ...(howToUse ? { 怎么用: howToUse } : {}),
      }

      /* 回答提示：按命中的能力族分流（P0-2）——
       *   红人链路类：可以提"在哪一步"，但不强制、不说"最后只问一个问题"；
       *   洞察／提及／SOV／报告／报价：不提阶段、不问在哪一步，直接给结论与口径；
       *   无命中：一句泛化的"先给判断"。 */
      const family = capIds.some(id => id === 'kol-chain' || id === 'increment' || id === 'write')
        ? 'kol'
        : (capIds.length ? 'insight' : 'none')
      /* 回答提示：按**问题类型**分流（12 类），不再按能力族一刀切。
       * 只有 flow／kickoff 允许问阶段；其余类型明确禁止问阶段、禁止路径卡。
       * insight 的措辞固定为「先结论、再数据、再图」，这是用户裁决的硬要求。 */
      const TYPE_HINTS = {
        flow: '按「推进流程」作答：先给判断（这轮该先解决什么、哪一步最容易拖），要定位就问他在哪一步、把「阶段选项」给他挑；用「判据」里的门槛支撑，不念全部 14 步。',
        kickoff: '按「立项」作答：先给项目卡（目标、市场、预算、周期、上线日五个数），缺的数一次问清；要定位再问他在哪一步，不直接铺 14 步。',
        brief: '按「拆 brief」作答：一页纸＋检索词矩阵（十个类别 × Tag／长句／短尾词／条件词）一次给全；先读 kol-discovery，词量按下限报数；只有 brief 原文时才做判断。',
        search: '按「找人／筛选」作答：先给筛选条件与检索计划（用「判据」里的门槛），等用户确认再跑；名单出来逐条给结论。不要问阶段。',
        outreach: '按「建联／邮件」作答：逐封草稿＋变量，按判据核对称呼与频道名；只出草稿，不要问阶段。',
        pricing: '按「报价／谈判」作答：直接给一个结论价与 CPM、条款，再给依据；不要问阶段。',
        execution: '按「执行」作答：给清单＋卡点（谁做、几号前、缺什么），不要问阶段。',
        retro: '按「复盘」作答：先结论、再数据、再回写建议，不要问阶段。',
        insight: '先结论、再数据、再图（没有图就用表）；禁止问阶段、禁止出路径卡。',
        lookup: '按「信息查询」作答：给档案摘要＋缺什么，按「判据」里的门槛判断，不要问阶段。',
        write: '按「写操作」作答：先给计划（改哪些对象、影响范围），等确认再执行，执行后回读；不要问阶段。',
        method: '按「方法／口径」作答：直接给判据＋步骤，不套流程、不问阶段。',
      }
      let hint
      if (qtype.默认) {
        hint = '类型判不出来：只问一句带猜测的澄清（例如「你是想先看数据结论，还是先看怎么找红人？」），不许用阶段卡或五个阶段选项代替澄清。'
      } else if (qtype.需要澄清) {
        hint = `先问一句口径，再取数：${qtype.澄清问题} 用户确认前不许调 daniel_insight_chart／daniel_action_center／daniel_run 去取 sov／intel 的数（工具会以「需要确认」拒绝，别绕过）；确认后再给结论与图（没有图就用表）。`
      } else if (qtype.id === 'flow' || qtype.id === 'kickoff') {
        if (wantPlan && startNode) {
          hint = `落到 ${startNode.id} ${startNode.name}：说这一步在做什么、现在最该动的 2–3 个动作，` +
            '并用「判据」里的门槛把"该不该做、做到什么程度"说清；不替他决定，也不一次倒出后面的节点。'
        } else if (stageText) {
          hint = '没听出他在哪一步：把「阶段选项」再给一遍，别猜着往下走；他说了之后再调一次，把原话传进 stage。'
        } else {
          hint = TYPE_HINTS[qtype.id]
        }
      } else {
        hint = TYPE_HINTS[qtype.id] || '先按这句话的类型直接给结果；没听出要哪一类就问清一句，不套流程。'
      }
      /* 这一轮在拆 brief：不管命中哪个能力族，都必须当场把检索词矩阵交出来。
       * 但没有 brief 原文时，词表不能靠「判断」补位：只给档案事实与缺项。 */
      if (briefDelivery) {
        hint = hasBriefSource
          ? '这一步要把 brief 拆成一页纸，并当场出检索词矩阵：先 daniel_skills_read({skill:\'kol-discovery\'})，按语料固定十个类别（品类与形态／竞品与替代品／官方功能／使用场景／人群与职业／内容形态与创作者类型／市场与语言／节奏与档期／品牌与型号／扩圈相邻垂类）× 四行（Tag／长句／短尾词／条件词）出，不许自造维度；词量报数：每类：Tag ≥ 4、短尾词 ≥ 5、长句 ≥ 3，全表合计（Tag ＋ 短尾词 ＋ 条件词 ＋ 长句）≥ 300 条。回答里两份都要出现：只给一页纸不算完成，也不许把词表推到「补齐资料后再筛」。'
          : '这一步没有 brief 原文：先要 brief（链接／文件／正文）；在此之前只给两样——Daniel 品牌档案里已有的事实（逐条标「来自 Daniel 品牌档案」）＋缺项清单（缺什么、问谁、几号前给）。判断类（卖给谁、卖点怎么排、跟谁对打）一律标「需要 brief 原文才能定」，不许从档案推导，也不许拿档案拼一页纸。检索词矩阵照语料照出（十个类别 × Tag／长句／短尾词／条件词），但只标来源与假设，不写成判断。'
      }
      if (emailTask) {
        hint += ' 邮件只出草稿，发送在用户的邮箱或 Nox 里：不许说「可以发送／已发送／已为你发出」；逐人填称呼与频道名，拿不到人名就用频道名，不留 [Name]、{name}、Hello there 这类占位。'
      }
      if (!writeIntentAllowed && family === 'kol') {
        hint += ' 计划里的「写进 Daniel 名单」只是路线终点，不代表这一轮要写：没让写就不提写入、不给写卡。'
      }

      return clean({
        ok: true,
        data: {
          /* 问题类型：12 类里的哪一类、要不要阶段、按什么形态答。
           * 这是这一轮的总开关：模型先看它，再看下面按类型裁剪过的字段。 */
          问题类型: questionType,
          /* 洞察口径：能判就带代码＋本次口径；判不清就明确标「需要澄清」，绝不默认曝光。 */
          ...(qtype.id === 'insight' && !qtype.默认
            ? {
                洞察口径: {
                  ...(qtype.洞察口径
                    ? { 代码: qtype.洞察口径, 名称: qtype.口径名称, 本次口径: caliberBlock(qtype.洞察口径).本次口径 }
                    : {}),
                  需要澄清: qtype.需要澄清 === true,
                  ...(qtype.澄清问题
                    ? { 澄清问题: qtype.澄清问题, 澄清依据: qtype.澄清依据 }
                    : {}),
                },
              }
            : {}),
          /* brief 轮次固定点名语料：这句话里的「竞品／市场」可能把类型抢成 insight，
           * 节点能力会被裁掉，但「出词前读 kol-discovery」这条不能让模型看不到
           * （2026-11-22：检索词矩阵必须按语料结构出，不许自造维度）。 */
          ...(briefDelivery
            ? { 必读语料: [{ 名称: 'kol-discovery', 怎么读: "daniel_skills_read({skill:'kol-discovery'})" }] }
            : {}),
          /* 精简全景：只有阶段适用的类型（flow／kickoff）才给；其余类型给全景就是路径卡。 */
          ...(hideStage ? {} : { 全景: panoramaCompact(), 阶段选项: stageOptions() }),
          /* 调用提示：insight 与所有非阶段类都不许写「先问用户当前阶段」。 */
          调用提示: qtype.默认
            ? CALL_HINTS.CLARIFY
            : (qtype.id === 'insight'
                ? CALL_HINTS.INSIGHT
                : (hideStage ? CALL_HINTS.NO_STAGE_NEEDED : (stageText ? CALL_HINTS.WITH_STAGE : CALL_HINTS.NO_STAGE))),
          /* 非阶段类也如实说明「不问阶段」，但不再给五个阶段选项。insight 不出现阶段元数据。 */
          ...(hideStage
            ? (qtype.id === 'insight' ? {} : { 识别到的阶段: { matched: false, 说明: '这类问题不问阶段' } })
            : { 识别到的阶段: recognized }),
          /* 下一节点／节点能力是「这一步靠谁做」的信息：insight 要的是数据结论，不给路径字段；
           * 其余非阶段类保留（找人要 2.1、报价要 3.3、写操作要 2.4），但不带「建议起点」。 */
          ...(qtype.id === 'insight'
            ? {}
            : { 下一节点: next, 下一节点详情: nextDetail, 节点能力: capability }),
          /* 9 个模块的只读索引只在要全链路细节时才给；默认不带，免得模型每轮报模块菜单。 */
          ...(wantSop ? { 基座能力: modulesIndex() } : {}),
          /* 全量 SOP：14 条正文，默认不带（客户端静态资源已有）。
           * 只有 includeSop=true 才带；不带时这个键整个不出现（不是空对象），
           * 免得模型把空表当成"没有 SOP"。 */
          ...(wantSop ? { 全量SOP: allBrief() } : {}),
          计划: plan,
          /* 看板：flow／kickoff 一律带——路径卡与「打开路径图」认它里面的定位与节点。
           * 非阶段类不带：洞察类不该出现路径字段；找人／报价靠顶层「下一节点」定位即可。
           * 节点列读不到（字典缺失）时整块不出现，不塞空对象（客户端会把空对象当有数据）。 */
          ...(hideStage ? {} : (() => {
            const board = boardOrNull({ goal: goalBase, current: startId })
            return board ? { 看板: board } : {}
          })()),
          /* 旧编号折算：模型/历史数据给的是 34 节点时代的编号时，这里写明折到了哪一步，
           * 说明里带「（已合并到 X.Y）」，模型可以直接照这句话回给用户。 */
          ...(legacy.length ? { 旧编号折算: legacy } : {}),
          定位: hit || { 说明: '没听出具体是哪个节点，先问清楚项目与目标' },
          候选: (r && r.candidates) || [],
          缺槽位: routed ? ((r && r.missingSlots) || []) : [],
          判断来源: (r && r.source) || 'keyword',
          ...(progress ? { 进度: progress } : {}),
          /* 营销问题的能力卡：这句话命中哪几族、读还是写、能不能直接跑。
           * 最多 2 条；没命中就是空数组（不要把它当成"没有能力"）。 */
          能力建议: capabilities,
          /* 命中多条时只给一句先后（不播报能力菜单、不并列族名）。 */
          ...(capabilities.length > 1
            ? { 能力建议说明: '先做最匹配的那件，其余这轮后补。' }
            : {}),
          /* 只有唯一命中读能力、给了 workspace、且参数够时才给具体调用；写能力永远不给。 */
          ...(direct ? { 可直接执行: direct } : {}),
          /* 品牌口径：品牌可选，缺了就标跨品牌，不拦也不追问。 */
          口径: brandId ? '单品牌' : '跨品牌',
          ...(brandId
            ? {}
            : { 口径说明: '没指定品牌：本轮按跨品牌口径给建议与数据；选一个品牌会更准（不影响怎么跑）。' }),
          归属统计: ownershipStats(),
          缺口: gapsOf().map(g => ({ id: g.id, name: g.name })),
          ...(Object.keys(criteria).length ? { 判据: criteria } : {}),
          /* D2：写卡纪律。只有用户明确要求写入、且落点就在 2.4 时才给写意图；
           * 其余情况连「接下来会写入」这种话都不许说，避免客户端按文本生成写卡。 */
          ...(writeIntentAllowed
            ? {
                writeIntent: {
                  目标: '写进 Daniel 名单',
                  ...(brandId ? { 品牌: brandId } : {}),
                  说明: '用户明确要求写入：先干跑出变更清单（谁会加、谁已存在会跳过、不会删改什么），确认后才写。',
                  需要确认: true,
                },
                写卡: '用户明确要求写入，可以给写计划：先干跑、把变更清单给用户确认，确认后才执行。',
              }
            : { 写卡: '没让写就不给写卡：不要说「接下来会写入 Daniel」「更新品牌资料」，也不要调用 daniel_write_plan。' }),
          /* D5：没有发信通道，邮件只出草稿。按轮下发，避免模型写成「可以发送」。 */
          ...(emailTask
            ? { 邮件纪律: '我只能出草稿，发送在你的邮箱或 Nox 里操作；禁止说「可以发送／已发送／已为你发出」。写首封必须逐人填称呼与频道名，拿不到人名就用频道名，不留 [Name]、{name}、Hello there 这类占位。' }
            : {}),
          回答提示: hint,
        },
      })
    },
  }))

  /* ── 节点进度标记（只写本地状态库，不写 Daniel）────────────────── */
  ctx.tools.register(tool({
    name: 'kol_progress',
    description:
      '[Daniel] 标记红人链路里某个节点的状态（**只改本地进度，不写 Daniel**）：把 taskId＋nodeId 记成指定状态，' +
      '返回这个节点改成了什么、之前是什么，以及任务里已完成／已跳过的节点。' +
      '**只记录用户明确说过的状态**：不要替用户判定某一步已经完成，也不要在前置都做完时自动标 done；' +
      '用户没说就只问、不动。完成（done）是终态，标错改不回来；跳过（skipped）只能再推进到完成。',
    parameters: {
      taskId: { type: 'string', required: true, description: '任务编号' },
      nodeId: { type: 'string', required: true, description: '节点编号，如 2.1（红人链路三阶段里的某一步）' },
      status: {
        type: 'string',
        required: true,
        enum: [...NODE_STATUSES],
        description: '节点状态：pending 待办／doing 进行中／done 完成／skipped 跳过／blocked 卡住',
      },
      brandId: { type: 'string', description: '品牌编号（可选）：只在任务第一次创建时记下' },
    },
    execute: async (args) => {
      const taskId = String((args && args.taskId) || '').trim()
      const nodeId = String((args && args.nodeId) || '').trim()
      const status = String((args && args.status) || '').trim()
      const rawBrand = args && args.brandId
      const brandId = rawBrand === undefined || rawBrand === null || String(rawBrand).trim() === ''
        ? undefined
        : String(rawBrand).trim()

      if (!taskId) {
        return clean({
          ok: false, command: 'kol_progress', exitCode: 2,
          error: { kind: 'usage', message: '还缺任务编号（taskId）：先告诉我是哪个任务，我再记进度。' },
        })
      }
      if (!nodeId) {
        return clean({
          ok: false, command: 'kol_progress', exitCode: 2,
          error: { kind: 'usage', message: '还缺节点编号（nodeId）：先告诉我记哪一步，我再记。' },
        })
      }
      // 非法状态在开库之前就拒掉：不建任务、不落库，库保持原样。
      if (!NODE_STATUSES.includes(status)) {
        return clean({
          ok: false, command: 'kol_progress', exitCode: 2,
          error: {
            kind: 'bad_status',
            message: `「${status || '空'}」不是能记的状态，这次没有动进度库。能记的是：${NODE_STATUSES.map(s => NODE_STATUS_TEXT[s]).join('、')}。`,
          },
        })
      }

      let db = null
      try {
        db = openState(statePath())
        createTask(db, { taskId, brandId })   // 已有任务不会覆盖原进度（state.js 的幂等约定）
        const result = setNodeStatus(db, { taskId, nodeId, status })
        const statuses = getNodeStatuses(db, taskId)
        return clean({
          ok: true,
          command: 'kol_progress',
          data: {
            节点: result.nodeId,
            状态: result.after,
            之前: result.before ?? '未标记',
            任务进度: {
              done: Object.keys(statuses).filter(id => statuses[id] === 'done'),
              skipped: Object.keys(statuses).filter(id => statuses[id] === 'skipped'),
            },
          },
        })
      } catch (error) {
        return clean({
          ok: false, command: 'kol_progress', exitCode: 2,
          error: progressRuleError(error, { nodeId, status }),
        })
      } finally {
        if (db) db.close()
      }
    },
  }))

  ctx.tools.register(tool({
    name: 'kol_calc',
    description:
      '[Daniel] 红人报价与预算的算账工具（只算，不判断人）：给定报价与近 10 条均播算 CPM 并对照基准；' +
      '给定条数与预算算单条上限、提示是否超；给定周目标与沟通成功率算每日发送量。' +
      '**必须用均播，不要用粉丝数**；成功率没给就返回"让用户给"，不要瞎猜。',
    parameters: {
      quote: { type: 'number', description: '报价（美元）' },
      avgViews: { type: 'number', description: '近 10 条平均播放' },
      platform: { type: 'string', description: 'youtube / instagram / tiktok', enum: ['youtube', 'instagram', 'tiktok'] },
      q4: { type: 'boolean', description: '是否 Q4 旺季' },
      count: { type: 'number', description: '目标条数' },
      budget: { type: 'number', description: '总预算（美元）' },
      weeklyTarget: { type: 'number', description: '每周目标条数' },
      successRate: { type: 'number', description: '沟通成功率（0–1），没给就不算' },
      authFee: { type: 'number', description: '授权费（美元，可选）：套餐里另收的素材授权/投放授权' },
      authDays: { type: 'number', description: '授权天数（可选，如 60）' },
      longCount: { type: 'number', description: '长视频条数（可选，默认 1）' },
      shortCount: { type: 'number', description: '短视频条数（可选，默认 0）' },
      shortAvgViews: { type: 'number', description: '短视频均播（可选）：给了才能算摊到每条的成本' },
    },
    execute: async (args) => {
      const a = args || {}
      const data = {}
      if (a.quote !== undefined && a.avgViews !== undefined) {
        const c = cpmOf(Number(a.quote), Number(a.avgViews))
        data.CPM = c
        if (c.ok) {
          const judge = judgeCpm(c.cpm, String(a.platform || 'youtube'), Boolean(a.q4))
          data.判断 = judge
          /* 判据前置（P0-4）：三档处置与算法来自包内 `packs/kol/cards/cpm.json`
           * （此前零引用）——回答要说"贵了该争取什么"，而不是只报一个 CPM 数字。 */
          const dispo = cpmDispositionOf(judge.band)
          if (dispo) data.处置 = dispo
          const method = cpmMethodOf()
          if (method) data.算法 = method
          /* 套餐与授权（2026-11-19）：真实报价常是「1 长 + 1 短 + N 天授权」，
           * 只算单条会把 2406 的成本算成 2000。给了授权费就出**一个**建议价，不给并列选项。 */
          if (a.authFee !== undefined) {
            data.报价建议 = quoteAdvice({
              quote: Number(a.quote),
              avgViews: Number(a.avgViews),
              platform: String(a.platform || 'youtube'),
              q4: Boolean(a.q4),
              authFee: Number(a.authFee),
              authDays: a.authDays !== undefined ? Number(a.authDays) : 0,
              longCount: a.longCount !== undefined ? Number(a.longCount) : 1,
              shortCount: a.shortCount !== undefined ? Number(a.shortCount) : 0,
              shortAvgViews: a.shortAvgViews !== undefined ? Number(a.shortAvgViews) : 0,
            })
          }
        }
      }
      if (a.count !== undefined && a.budget !== undefined) {
        data.预算 = budgetOf({ count: Number(a.count), budget: Number(a.budget), quote: a.quote !== undefined ? Number(a.quote) : undefined })
      }
      if (a.weeklyTarget !== undefined) {
        data.每日发送 = dailyOf(Number(a.weeklyTarget), Number(a.successRate))
      }
      return clean({ ok: true, data: { ...data, 回答提示: '先给判断（贵不贵、贵多少），再用 CPM 与基准说明依据；能争取什么写清楚，不替用户拍板。' } })
    },
  })) 
}
