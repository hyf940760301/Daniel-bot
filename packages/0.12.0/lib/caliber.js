/**
 * 洞察口径的「确认闸」：SEO 声量份额／曝光声量份额／行动中心**必须先确认再取数**。
 *
 * 为什么要有这一层（P0，2026-11-22 用户裁决）：
 *   · 「份额」在中文里同时能指搜索排名（SEO）、视频播放（曝光）、提及占比（语料口径），
 *     三者数字不能互相替代；
 *   · 旧版 `daniel_insight_chart({kind:'sov'})` 直接按曝光口径取数，用户问「关键词份额」
 *     也拿到播放份额，结论看着像对的、其实答的是另一个问题；
 *   · 所以缺口径／口径混在一起时**一次请求都不发**，返回三个选项让人挑，
 *     确认后返回里固定带 `本次口径`，后续结论与图表都引用它。
 *
 * 纯逻辑：不取数、不联网、不写盘；词表来自 `glossary.js`。
 */
import {
  CALIBER_CODES, caliberBrief, fieldListOf, missingOf, moduleOf, normalizeCaliber,
} from './glossary.js'

/** 三个模块的一句话用途（确认卡里逐条给，不用模型自己解释）。 */
function optionOf (code) {
  const m = moduleOf(code)
  if (!m) return null
  return {
    代码: code,
    中文名: m['中文名'] || '（系统未提供中文名）',
    中文说明: String(m['中文说明'] || ''),
    英文名: String(m['英文名'] || ''),
    命令名: String(m['命令名'] || ''),
    能回答: Array.isArray(m['能回答']) ? m['能回答'].slice(0, 2) : [],
  }
}

/** 三个选项（确认卡与测试共用同一份，不在别处再列一遍）。 */
export function caliberOptions () {
  return CALIBER_CODES.map(optionOf).filter(Boolean)
}

/** 统一问句：两个口径（搜索排名 vs 播放）＋行动中心，一句话问完。 */
export const CALIBER_QUESTION = '你要看的是搜索排名口径（SEO）、播放口径（曝光），还是行动中心的待办？'

/**
 * 「需要确认」返回体（**零发包**）。
 *
 * @param {{explicit?:string, argv?:string[], extra?:object}} [opts]
 *   `explicit` 是调用方给的口径词（已给了但认不出来／与用法冲突时，写进问题里）；
 *   `argv` 是 `daniel_run` 这次要跑的只读子命令（回显给人看，证明没取数）。
 * @returns {object}
 */
export function needCaliber (opts = {}) {
  const explicit = String(opts.explicit || '').trim()
  const options = caliberOptions()
  const out = {
    ok: false,
    exitCode: 2,
    需要确认: {
      问题: CALIBER_QUESTION,
      选项: options,
      说明: '这三个模块的数字不能互相替代：SEO 看关键词检索排名，曝光看视频播放份额，'
        + '行动中心看系统给的动作／关键词／选题／审核单。确认后我才取数（这次没有发出任何请求）。',
      确认方式: '回一句「看 SEO」「看曝光」或「看行动中心」；确认后我会重跑，并在返回里固定带「本次口径」。',
    },
    本次是否发包: '没有',
  }
  if (explicit) out['需要确认']['你给的口径'] = explicit
  if (Array.isArray(opts.argv) && opts.argv.length) out['命令（未执行）'] = opts.argv.join(' ')
  if (opts.extra && typeof opts.extra === 'object') Object.assign(out, opts.extra)
  return out
}

/**
 * 口径确认成功后，所有返回都要带的固定三块：
 * `本次口径`（中文名／英文名／命令名）、`字段清单`（本口径能拿到的字段）、
 * `本口径缺失`（系统当前没返回什么）。
 *
 * @param {string} code
 * @returns {{本次口径:object, 字段清单:Array, 本口径缺失:Array}}
 */
export function caliberBlock (code) {
  const brief = caliberBrief(code)
  if (!brief) {
    return {
      本次口径: { 代码: String(code), 中文名: '（系统未提供中文名）', 英文名: '', 命令名: '', 系统字段: '' },
      字段清单: [],
      本口径缺失: [],
    }
  }
  return {
    本次口径: brief,
    字段清单: fieldListOf(code),
    本口径缺失: missingOf(code),
  }
}

/** 引用纪律：写进每个取数工具的返回，提醒模型数字要带系统字段名。 */
export const CITE_RULE = '结论里引用数字时，按「字段清单」的 `引用写法` 带上系统字段名（例：播放量（系统字段：viewCount）），'
  + '让人能回系统核对；不要只写中文、也不要只写英文。'

/**
 * 从 `daniel_run` 的 argv 判这次要取哪个口径。
 *
 * 返回 `{required, sub, gated, reason}`：
 *   · `required` 是这次**必须**确认的口径代码；`null` ＝ 这条命令不涉及三个口径（不拦）；
 *   · `gated` 是是否要过确认闸（只有真正会产出份额／排名的子命令才拦）。
 *
 * @param {string[]} argv
 */
export function caliberOfArgv (argv) {
  const args = Array.isArray(argv) ? argv.map(String) : []
  const mod = (args[0] || '').toLowerCase()
  const sub = (args[1] || '').toLowerCase()
  if (mod === 'intel') {
    return { required: 'action_center', sub, gated: true, reason: 'intel（行动中心）取数' }
  }
  if (mod === 'sov') {
    if (['seo-weeks', 'seo-heatmap', 'seo-keyword', 'run-seo'].includes(sub)) {
      return { required: 'seo_sov', sub, gated: true, reason: `sov ${sub}（SEO 排名口径）` }
    }
    if (['summary', 'overview', 'brand-videos', 'run-exposure'].includes(sub)) {
      return { required: 'exposure_sov', sub, gated: true, reason: `sov ${sub}（曝光播放口径）` }
    }
    // categories＝品类档案/竞品配置，不出份额数字，不拦
    return { required: null, sub, gated: false, reason: 'sov categories 是配置读取，不出份额数字' }
  }
  return { required: null, sub, gated: false, reason: '不涉及三个洞察口径' }
}

/**
 * 校验「显式口径」与「这次命令要的口径」是否一致。
 *
 * @param {string} explicit 调用方给的口径（原话或代码）
 * @param {string|null} required 命令本身要求的口径
 * @returns {{ok:boolean, code?:string, error?:object}}
 */
export function checkCaliber (explicit, required) {
  const norm = normalizeCaliber(explicit)
  if (!norm) {
    return {
      ok: false,
      error: needCaliber({ explicit }),
    }
  }
  if (required && norm !== required) {
    const want = moduleOf(required)
    const got = moduleOf(norm)
    return {
      ok: false,
      error: {
        ok: false,
        exitCode: 2,
        需要确认: {
          问题: `你说的口径是「${got ? got['中文说明'] || got['英文名'] : explicit}」，`
            + `但这条命令取的是「${want ? want['中文说明'] || want['英文名'] : required}」的数字。`,
          选项: caliberOptions(),
          说明: '口径对不上时我不取数，免得把 A 口径的数字当成 B 口径回答（这次没有发出任何请求）。',
          确认方式: '要么换命令（看 SEO 用 seo-*，看曝光用 overview/brand-videos），要么改口径后重试。',
        },
        本次是否发包: '没有',
      },
    }
  }
  return { ok: true, code: norm }
}

/* ── 「未跑」与「无数据」要分开（P0 修正 · 2026-11-22）─────────────────────
 *
 * Daniel 的模块是全量接管的：SEO／曝光／行动中心都有对应能力。「没数据」常常是
 * **这份报告还没在 Daniel 里跑过**，不是系统没有这个能力。所以取数前先只读探一次：
 *   有报告 → 直接取数；没跑过 → 返回「需要先跑一份」（写操作，零触发）；
 *   正在跑 → 返回进度与查询入口，不重复触发。
 */

/** 每种口径「要跑的那份报告」是什么（参数与写命令都从这一处出）。 */
export function reportSpecFor (code, { brand, country, days = 90 } = {}) {
  const b = String(brand || '').trim()
  const c = String(country || '').trim()
  const countryArg = c ? ['--country', c] : []
  if (code === 'seo_sov') {
    return {
      平台: 'YouTube',
      报告类型: 'SEO 周快照（关键词排名）',
      时间窗: '最新一周（按周快照，不按天）',
      写命令: ['sov', 'run-seo', '--brand', b, ...countryArg],
      命令名: 'daniel sov run-seo',
      触发后查进度: 'daniel_insight_status（口径 seo_sov，带 taskId）',
    }
  }
  if (code === 'exposure_sov') {
    const n = Math.max(1, Math.floor(Number(days) || 90))
    return {
      平台: 'YouTube',
      报告类型: '曝光采集（视频播放份额）',
      时间窗: `近 ${n} 天`,
      写命令: ['sov', 'run-exposure', '--brand', b, ...countryArg, '--days', String(n)],
      命令名: 'daniel sov run-exposure',
      触发后查进度: 'daniel_insight_status（口径 exposure_sov，带 taskId）',
    }
  }
  return {
    平台: 'YouTube',
    报告类型: '每周洞察（行动中心待办／选题）',
    时间窗: '本周',
    写命令: ['intel', 'refresh', '--brand', b, ...countryArg],
    命令名: 'daniel intel refresh',
    触发后查进度: 'daniel_insight_status（口径 action_center；不必带 taskId）',
  }
}

/**
 * 「需要先跑一份」返回体（**零触发**）。
 *
 * @param {{code:string, brand:string, country?:string, days?:number, reason:string, probe?:object}} opts
 */
export function needFirstRun (opts = {}) {
  const code = String(opts.code || '')
  const spec = reportSpecFor(code, opts)
  const m = moduleOf(code) || {}
  return {
    ok: false,
    exitCode: 3,
    需要先跑一份: {
      说明: `Daniel 里这项目前没有「${spec.报告类型}」报告（${opts.reason || '没查到已跑过的报告'}）。`
        + '这不是系统没有这个能力——报告要先在 Daniel 里跑一份，跑完才有数。',
      将触发的参数: {
        品牌: String(opts.brand || ''),
        市场: String(opts.country || '品牌档案里的第一个市场'),
        时间窗: spec.时间窗,
        平台: spec.平台,
      },
      这是写操作: true,
      为什么要确认: '会真实触发采集／生成并入库（产生采集用量），且不可撤销；不确认就不触发。',
      写命令: spec.写命令.join(' '),
      下一步: '把这份参数原样给用户看；用户明确说「可以跑」后，用 daniel_write_plan（argv=写命令）拿计划给用户确认，'
        + '再用 daniel_write_commit 执行；触发后用 daniel_insight_status 查进度，完成后重跑本工具取数。',
      查询进度: spec.触发后查进度,
      对应口径: String(m['英文名'] || code),
    },
    ...caliberBlock(code),
    本次是否发包: '没有（只做了「有没有报告」的只读探测；一次采集都没触发）',
    ...(opts.probe && typeof opts.probe === 'object' ? { 探测结果: opts.probe } : {}),
  }
}

const PHASE_QUEUED = ['queued', 'pending', 'waiting', 'scheduled', 'created']
const PHASE_RUNNING = ['running', 'in_progress', 'processing', 'started', 'collecting', 'generating']
const PHASE_DONE = ['completed', 'done', 'success', 'succeeded', 'completed_with_warnings', 'already_up_to_date']
const PHASE_FAILED = ['failed', 'error', 'stale', 'cancelled', 'canceled', 'timeout', 'timed_out', 'blocked', 'weekly_quota_used']

/**
 * 任务状态 → 五档业务阶段（与 daniel_research_status 同一套五档：排队中／运行中／完成／失败／未知）。
 * @param {string} status 服务端原文
 * @returns {{阶段:string, 终态:boolean, 完成:boolean, 失败:boolean}}
 */
export function phaseOf (status) {
  const s = String(status || '').trim().toLowerCase()
  if (PHASE_DONE.includes(s)) return { 阶段: '完成', 终态: true, 完成: true, 失败: false }
  if (PHASE_FAILED.includes(s)) return { 阶段: '失败', 终态: true, 完成: false, 失败: true }
  if (PHASE_RUNNING.includes(s)) return { 阶段: '运行中', 终态: false, 完成: false, 失败: false }
  if (PHASE_QUEUED.includes(s)) return { 阶段: '排队中', 终态: false, 完成: false, 失败: false }
  return { 阶段: '未知（非终态）', 终态: false, 完成: false, 失败: false }
}

/** 超时语义：非终态时该怎么说、超过多久按超时处理（不冒充成功）。 */
export const RUN_TIMEOUT = Object.freeze({
  上限分钟: 30,
  说明: '采集任务通常几分钟到几十分钟；超过 30 分钟仍非终态就按超时处理 —— 不要把它当成成功，'
    + '也不要反复触发；先看卡点／错误，再决定重新触发或换时间窗。',
})

/**
 * SEO 报告有没有跑过：`daniel sov seo-weeks` 至少有一周快照。
 *
 * 判据以**周列表**为准，计数只是补充：接口若只回 `周次: [...]` 没回 `周次数`，
 * 不能当成「还没跑过」。只有列表和计数都为空时才算 0 周。
 */
export function hasSeoReport (data) {
  const d = data && typeof data === 'object' ? data : {}
  const rows = Array.isArray(d['周次']) ? d['周次'] : (Array.isArray(d.weeks) ? d.weeks : [])
  if (rows.length > 0) return true
  const n = Number(d['周次数'] ?? d.weekCount ?? 0)
  return Number.isFinite(n) && n > 0
}

/**
 * 行动中心（每周洞察）跑到哪了。
 * @param {object} status `intel status` 的业务载荷
 * @returns {{状态:'ready'|'running'|'missing', 说明:string, 卡点:string[]}}
 */
export function actionCenterReportState (status) {
  const d = status && typeof status === 'object' ? status : {}
  const blockers = Array.isArray(d['卡点']) ? d['卡点'].map(String) : (Array.isArray(d.blockers) ? d.blockers.map(String) : [])
  const tasks = d['采集任务'] && typeof d['采集任务'] === 'object' ? d['采集任务'] : (d.collectionTasks || {})
  const taskStates = Object.keys(tasks).map((k) => String((tasks[k] && (tasks[k]['状态'] || tasks[k].status)) || ''))
  const running = taskStates.some((x) => ['queued', 'pending', 'running', 'in_progress', 'processing', 'started'].includes(x.toLowerCase()))
  if (running) {
    return { 状态: 'running', 说明: 'Daniel 里正在跑这份报告（采集任务还没到终态），先等它完成，不要重复触发。', 卡点: blockers }
  }
  const insight = d['周洞察'] ?? d.insight
  const hasInsight = insight !== null && insight !== undefined && insight !== '' && insight !== '（本轮还没生成）'
  if (hasInsight) return { 状态: 'ready', 说明: '本周洞察已生成，可以直接取数。', 卡点: blockers }
  return { 状态: 'missing', 说明: 'Daniel 里这周还没有生成过洞察（周洞察为空、也没有在跑的采集任务）。', 卡点: blockers }
}

/** 「报告正在跑」返回体（零触发）：不重复触发，只给进度查询入口。 */
export function reportRunning (code, state = {}) {
  return {
    ok: false,
    exitCode: 3,
    报告状态: {
      状态: '运行中',
      说明: String(state.说明 || 'Daniel 里正在跑这份报告，还没到终态。'),
      卡点: Array.isArray(state.卡点) ? state.卡点 : [],
      查询进度: 'daniel_insight_status（带本次口径）',
    },
    ...caliberBlock(code),
    本次是否发包: '没有（只做了「有没有报告」的只读探测；没有重复触发）',
  }
}

/**
 * 曝光报告有没有跑过：**看任务/报表是否存在**，而不是看窗口内有没有数字。
 * `getSummary` 有最近任务、观测视频数 > 0、或有品牌行，都算「跑过」；
 * 全空才算没跑过（这时才返回「需要先跑一份」）。
 */
export function hasExposureTask (data) {
  const d = data && typeof data === 'object' ? data : {}
  const task = d['最近任务'] ?? d.latestTask
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const rows = Array.isArray(d['品牌份额']) ? d['品牌份额'].length : 0
  const brands = num(d['品牌数']) || rows
    || (Array.isArray(d.brands) ? d.brands.length : 0)
    || (Array.isArray(d.overview && d.overview.brands) ? d.overview.brands.length : 0)
  return Boolean(task) || num(d['观测视频数'] ?? d.observedVideoCount) > 0 || brands > 0
}
