/**
 * 红人链路引导：给对话用的纯函数。
 *
 * 为什么放在插件里而不是客户端：这两个函数要能被模型当工具调用（kol_guide /
 * kol_calc），客户端那份（packages/client/ui-capability-map/src/client/
 * kol-guide.data.ts）只负责渲染。两份数据同源于 S1 阶段图，改动要同时改。
 */
import { baseOf, DEFAULT_CPM } from './values.js'

/** 三个阶段。 */
export const KOL_PHASES = [
  { id: '1', name: '搜索前准备' },
  { id: '2', name: '找红人' },
  { id: '3', name: '红人建联' },
]

/** 14 个节点：id、名、归属、一句话。
 *
 * 归属按 0.11.0（34 节点）的原始判定恢复，不把用户／外部伙伴的活算成 bot：
 *   · user —— 你自己办（开会、送审签字、批量发送、CRM 提报与合同签署）
 *   · gap  —— 系统拿不到依据、只能你或外部伙伴办（TT/IG 频道数据、仓库寄样与样机
 *             技术答复、UTM/短链与发布状态、飞书请款流程）；why 写在哪由
 *             `packs/kol/modules.json` 的同名节点给出。
 */
export const KOL_NODES = [
  ['1.1', '开启动会，定这轮要什么', 'user', '会里定目标、预算、市场、上线日'],
  ['1.2', '把 brief 拆成一页纸', 'bot', '定位、卖点、竞品、待确认'],
  ['1.3', '定检索策略和渠道范围', 'gap', '检索词矩阵我出；TT/IG 拿不到频道数据，只能人工看'],
  ['2.1', '网红名单拉取', 'daniel', '按品牌与竞品搜，名单外再扩一圈'],
  ['2.2', '补资料并按门槛筛', 'bot', '补资料、按门槛删人、去重、验邮箱'],
  ['2.3', 'KOL list 内部审核', 'user', '表和风险段我整理，签字的人是你'],
  ['2.4', '写进 Daniel 名单', 'daniel', '写前给变更清单，写完回读'],
  ['3.1', '发首封', 'user', '信我写，发出去在你（Nox 或邮箱）'],
  ['3.2', '跟进网红进度', 'bot', '2–3 天一次跟进，回信按意图分流'],
  ['3.3', '确认报价和条款', 'bot', '算贵不贵、七项条款、要不要还价'],
  ['3.4', '合同与内部立项', 'user', 'CRM 提报与签署你办，合同稿我出'],
  ['3.5', '寄样与 review guideline', 'gap', '拍摄要求我写；仓库发货、换机返修在外部'],
  ['3.6', '审核 preview 与发布', 'gap', '审稿我给结论；UTM/短链在 GA+Nox 建，发布要人去盯'],
  ['3.7', '效果复盘、请款与资源累积', 'gap', '复盘我出；请款走飞书审批，付款在财务'],
].map(([id, name, own, what]) => ({ id, name, own, what, phase: id.split('.')[0] }))

/**
 * 旧编号 → 新编号（34 节点时代的兼容表）。
 *
 * 只用来折算**已经不存在**的编号：新编号是旧编号的子集（1.1、1.2、1.3、2.1…），
 * 同一个字符串在新旧两套里可能指不同的事（旧 3.4 是回信处理，新 3.4 是立项与合同）。
 * 所以 `foldNodeId` 的顺序是「先认新编号，认不出才查这张表」——新编号永远优先，
 * 避免把「去谈 3.4」错误折成上一版的含义。
 */
export const LEGACY_NODE_MAP = Object.freeze({
  '1.1': '1.1',
  '1.2': '1.2',
  '1.3': '1.2',
  '1.4': '1.1',
  '1.5': '1.3',
  '1.6': '1.3',
  '2.1': '2.1',
  '2.2': '2.1',
  '2.3': '2.2',
  '2.4': '2.2',
  '2.5': '2.2',
  '2.6': '2.3',
  '2.7': '2.4',
  '2.8': '2.3',
  '2.9': '2.2',
  '3.1': '3.1',
  '3.2': '3.1',
  '3.3': '3.2',
  '3.4': '3.2',
  '3.5': '3.3',
  '3.6': '3.3',
  '3.7': '3.3',
  '3.8': '3.4',
  '3.9': '3.4',
  '3.10': '3.4',
  '3.11': '3.5',
  '3.12': '3.5',
  '3.13': '3.5',
  '3.14': '3.6',
  '3.15': '3.6',
  '3.16': '3.6',
  '3.17': '3.7',
  '3.18': '3.7',
  '3.19': '3.7',
})

/**
 * 把编号折到当前这套节点上：新编号原样返回，旧编号折成新编号并带一句说明。
 *
 * @param {string} id 节点编号（新旧都收）
 * @returns {{id:string, merged:boolean, from?:string, note?:string}}
 *   认不出来时 `{ id: 原样, merged: false }`，由调用方决定怎么降级。
 */
export function foldNodeId (id) {
  const key = String(id === undefined || id === null ? '' : id).trim()
  if (!key) return { id: '', merged: false }
  if (KOL_NODES.some(n => n.id === key)) return { id: key, merged: false }
  const to = LEGACY_NODE_MAP[key]
  if (!to) return { id: key, merged: false }
  const node = KOL_NODES.find(n => n.id === to)
  return {
    id: to,
    merged: true,
    from: key,
    note: `（已合并到 ${to}${node ? ` ${node.name}` : ''}）`,
  }
}

/**
 * CPM 基准（美元 / 千次播放）。
 *
 * 数值就是用户 SOP 里的红人 CPM 表（186–201 行），随包内置：
 * YouTube 100/120、Instagram 30/50、TikTok 30/50（常规 / Q4 旺季）。
 * `~/.daniel-bot/kol-values.json` 只作覆盖；没有本机文件时用这张表，不返回 unknown。
 */
export const CPM_BASE = DEFAULT_CPM

/** 归属统计。 */
export function ownershipStats () {
  const out = { bot: 0, daniel: 0, user: 0, gap: 0 }
  for (const n of KOL_NODES) out[n.own] += 1
  return out
}

/**
 * 从一句话定位节点。
 * @param {string} text 用户原话
 * @returns {{id:string,name:string,phase:string}|null}
 */
export function locateNode (text) {
  const t = String(text || '').toLowerCase()
  if (!t.trim()) return null
  const rules = [
    [/写进|落库|存到|加进名单|添加到名单/, '2.4'],
    [/(找|搜|拉|筛).{0,15}(红人|网红|达人|测评|博主|频道)/, '2.1'],
    [/怎么找|从哪开始|怎么做/, '1.2'],
    [/brief|产品信息|卖点|fab/i, '1.2'],
    [/贵不贵|贵吗|报价|多少钱|划算|值不值|cpm/i, '3.3'],
    [/砍价|还价|压价|条款/, '3.3'],
    [/首封|第一封|pitch|邮件/i, '3.1'],
    [/回信|跟进|催一下|没回/, '3.2'],
    [/合同|签约|签署|立项|提报/, '3.4'],
    [/寄样|样品|拍摄要求/, '3.5'],
    [/审稿|粗剪|片子|短链|utm|shortlink|发布/i, '3.6'],
    [/复盘|效果怎么样|数据怎么样|请款|入库/, '3.7'],
    [/启动会|kickoff|开会/i, '1.1'],
  ]
  for (const [re, id] of rules) {
    if (re.test(t)) {
      const n = KOL_NODES.find(x => x.id === id)
      return n ? { id: n.id, name: n.name, phase: n.phase } : null
    }
  }
  return null
}

/**
 * 生成这一轮计划。
 * @param {string} fromId 起始节点
 * @param {string} toId 结束节点
 * @returns {Array<{id:string,name:string,own:string}>}
 */
export function planNodes (fromId, toId) {
  const ids = KOL_NODES.map(n => n.id)
  const a = ids.indexOf(fromId)
  const b = ids.indexOf(toId)
  if (a < 0 || b < 0 || b < a) return []
  return KOL_NODES.slice(a, b + 1).map(n => ({ id: n.id, name: n.name, own: n.own }))
}

/**
 * 算 CPM。
 * @param {number} quote 报价
 * @param {number} views 近 10 条均播
 * @returns {{cpm:number|null,ok:boolean,reason:string}}
 */
export function cpmOf (quote, views) {
  if (!Number.isFinite(quote) || !Number.isFinite(views) || views <= 0) return { cpm: null, ok: false, reason: '报价或均播不合法，算不了' }
  return { cpm: Math.round((quote / views) * 1000 * 10) / 10, ok: true, reason: '' }
}

/**
 * 按基准判断 CPM 处在哪一档。
 * @param {number} value CPM
 * @param {'youtube'|'instagram'|'tiktok'} platform 平台
 * @param {boolean} [q4] 是否旺季
 * @returns {{band:string,advice:string,base:number|null}}
 */
export function judgeCpm (value, platform, q4 = false) {
  const base = baseOf(platform, q4)
  if (!base || !Number.isFinite(value)) return { band: 'unknown', advice: '没有基准，只能按经验看', base: null }
  if (value <= base * 1.1) return { band: 'low', advice: `在基准内（基准 ${base}），可以谈`, base }
  if (value <= base * 1.5) return { band: 'fair', advice: `比基准高一些（基准 ${base}），可以争取加一条短视频`, base }
  return { band: 'high', advice: `明显高于基准（基准 ${base}），建议先确认内容形式再谈`, base }
}

/**
 * 报价建议（含套餐与授权）：只给**一个**结论，不给并列选项。
 *
 * 为什么要有：真实报价常常是「1 长 + 1 短 + N 天授权」，`cpmOf` 只吃单条报价，
 * 会把 2406 的真实成本算成 2000，判断偏乐观（2026-11-19 用 Tech It Easy 实测）。
 *
 * 规则：
 * - 含授权 CPM ≤ 基准 → 接受现价，给出「总价控制在 X 以内」这一个数；
 * - 超过基准 → 建议把总价谈到「基准 × 均播 / 1000」这一个数（四舍五入到 10）；
 * - 短视频不单独加价，只说明它会摊低成本。
 *
 * @param {{quote:number, avgViews:number, platform?:string, q4?:boolean, authFee?:number, authDays?:number, longCount?:number, shortCount?:number, shortAvgViews?:number}} input
 * @returns {{内容费CPM:number, 含授权CPM:number, 基准:number|null, 档位:string, 建议:{总价:number|null, 内容费:number|null, 授权费:number, 天数:number, CPM:number|null, 一句话:string}}}
 */
export function quoteAdvice ({ quote, avgViews, platform = 'youtube', q4 = false, authFee = 0, authDays = 0, longCount = 1, shortCount = 0, shortAvgViews = 0 }) {
  const q = Number(quote) || 0
  const views = Number(avgViews) || 0
  const auth = Number(authFee) || 0
  const base = baseOf(platform, q4)
  const content = cpmOf(q, views)
  const total = q + auth
  const withAuth = cpmOf(total, views)
  const shortViews = Number(shortAvgViews) || 0
  const totalViews = views * Math.max(1, Number(longCount) || 1) + shortViews * Math.max(0, Number(shortCount) || 0)
  const effective = totalViews > 0 ? Math.round((total / totalViews) * 1000 * 10) / 10 : null
  const band = judgeCpm(withAuth.cpm ?? 0, platform, q4).band
  const maxTotal = base && views > 0 ? Math.round((base * views) / 1000 / 10) * 10 : null

  let advice
  if (!content.ok || base === null) {
    advice = { 总价: null, 内容费: null, 授权费: auth, 天数: Number(authDays) || 0, CPM: null, 一句话: '缺少报价或均播，算不出建议价。' }
  } else if (withAuth.cpm !== null && withAuth.cpm <= base) {
    advice = {
      总价: total,
      内容费: q,
      授权费: auth,
      天数: Number(authDays) || 0,
      CPM: withAuth.cpm,
      一句话: `按 ${total} 美元签（含 ${Number(authDays) || 0} 天授权），CPM ${withAuth.cpm} 在基准 ${base} 以内，不用再压价。`,
    }
  } else {
    // 优先推荐「内容费不动、授权打包进来」：这是一个整数价，谈判时最好用。
    const waived = q
    const waivedCpm = cpmOf(waived, views).cpm
    const canWaive = base !== null && waivedCpm !== null && waivedCpm <= base
    const target = canWaive ? waived : (maxTotal ?? total)
    const contentPart = canWaive ? q : Math.max(0, target - auth)
    const targetCpm = cpmOf(target, views).cpm
    const how = canWaive
      ? `让授权费打包进 ${target} 美元（内容费照旧 ${q}，含 ${Number(authDays) || 0} 天授权）`
      : `谈到总价 ${target} 美元（内容费 ${contentPart} + 授权 ${auth}，含 ${Number(authDays) || 0} 天）`
    advice = {
      总价: target,
      内容费: contentPart,
      授权费: canWaive ? 0 : auth,
      天数: Number(authDays) || 0,
      CPM: targetCpm,
      一句话: `${how}，CPM ${targetCpm} ${canWaive ? '回到' : '回到'}基准 ${base}；不要再分两档报，直接按这个数谈。`,
    }
  }
  return { 内容费CPM: content.cpm, 含授权CPM: withAuth.cpm, 基准: base, 档位: band, 摊短视频CPM: effective, 建议: advice }
}

/**
 * 目标与预算对齐。
 * @param {{count:number,budget:number,quote?:number}} input 目标
 * @returns {{unitCap:number,fits:boolean,options:string[],note:string}}
 */
export function budgetOf ({ count, budget, quote }) {
  const unitCap = count > 0 ? budget / count : 0
  const fits = quote === undefined ? true : quote <= unitCap
  const options = []
  if (quote !== undefined && !fits) {
    options.push(`减到 ${Math.max(1, Math.floor(budget / quote))} 条，单价还能到 ${quote}`)
    options.push(`维持 ${count} 条，单价压到 ${Math.round(unitCap)} 以内，接受体量小一点的号`)
  }
  return { unitCap, fits, options, note: `单条均价上限 $${Math.round(unitCap)}` }
}

/**
 * 每日发送量。
 * @param {number} weeklyTarget 每周目标
 * @param {number} successRate 成功率（0–1）
 * @returns {{daily:number|null,note:string}}
 */
export function dailyOf (weeklyTarget, successRate) {
  if (!Number.isFinite(weeklyTarget) || !Number.isFinite(successRate) || successRate <= 0) {
    return { daily: null, note: '沟通成功率还没定，让用户给一个，或者先按 10% 试算并标注' }
  }
  return { daily: Math.ceil(weeklyTarget / successRate / 5), note: `每周 ${weeklyTarget} 条、成功率 ${Math.round(successRate * 100)}%` }
}

/** 缺口清单。 */
export function gapsOf () {
  return KOL_NODES.filter(n => n.own === 'gap').map(n => ({ id: n.id, name: n.name, note: n.what }))
}

/**
 * 写库前的变更清单（只描述，不执行）。
 * @param {{brand:string,brandId:string,listName?:string,joinExisting?:string,count:number,fields:string[]}} input 目标
 * @returns {object}
 */
export function writeIntentOf ({ brand, brandId, listName, joinExisting, count, fields }) {
  return {
    目标: listName ? `新建名单 ${listName}` : `加入已有名单 ${joinExisting}`,
    品牌: `${brand}（${brandId}）`,
    人数: count,
    字段: fields,
    不会改动: ['名单里已经有的人会自动跳过', '不会删任何人', '不会改品牌档案'],
    需要确认: true,
  }
}

/**
 * 失败提示（人话）。
 * @param {string} kind 失败类型
 * @param {Record<string, string|number>} data 细节
 * @returns {string}
 */
export function failureText (kind, data = {}) {
  switch (kind) {
    case 'login': return '登录过期了。点一下重新登录，一次就好。'
    case 'search': return `这次没跑成${data.jobId ? `，编号 ${data.jobId}` : ''}。可以重试，也可以换个关键词再来。`
    case 'empty': return `${data.market || '这个市场'} 那边一条都没搜到。要不要换个词，或者先只看另一个市场？`
    case 'enrich': return `${data.total || '这批'}个人里有 ${data.missing || '几个'} 个没拿到邮箱，其余都能用。`
    case 'write': return '没写进去，名单还是原样。可以重试，也可以先把表格导走。'
    case 'mismatch': return `写进去 ${data.written} 个，预期 ${data.expected}，差了 ${data.expected - data.written} 个，已经标出来了。`
    default: return '这步还等你点头，先放着，想好了再回来。'
  }
}
