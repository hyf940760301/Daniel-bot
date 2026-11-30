/**
 * 红人链路引导：给对话用的纯函数。
 *
 * 为什么放在插件里而不是客户端：这两个函数要能被模型当工具调用（kol_guide /
 * kol_calc），客户端那份（packages/client/ui-capability-map/src/client/
 * kol-guide.data.ts）只负责渲染。两份数据同源于 S1 阶段图，改动要同时改。
 */

/** 三个阶段。 */
export const KOL_PHASES = [
  { id: '1', name: '搜索前准备' },
  { id: '2', name: '找红人' },
  { id: '3', name: '红人建联' },
]

/** 34 个节点：id、名、归属、一句话。 */
export const KOL_NODES = [
  ['1.1', 'Kickoff 会', 'handoff', '产出在会议里'],
  ['1.2', '拆产品信息', 'bot', '定位、卖点、竞品、待确认问题'],
  ['1.3', 'FAB 轻量版', 'bot', '卖点排序与竞品对比'],
  ['1.4', '定目标与预算', 'bot', '条数、带量、单条均价上限'],
  ['1.5', '定检索策略', 'bot', '品类/竞品/场景三组词'],
  ['1.6', '确认渠道范围', 'gap', 'TT / Ins 接不进来'],
  ['2.1', '深度检索', 'bot', '按品牌与竞品搜候选'],
  ['2.2', '开放扩圈', 'bot', '按主题扩一圈'],
  ['2.3', '富化', 'bot', '补订阅、国家、标签、邮箱'],
  ['2.4', '门槛筛选', 'bot', '按粉丝、均播、互动、更新筛'],
  ['2.5', '去重', 'bot', '与历史名单比对'],
  ['2.6', '名单交付', 'bot', '一行一人，带理由'],
  ['2.7', '落库 Daniel', 'bot', '写前给变更清单'],
  ['2.8', '内审', 'handoff', 'leader 自己审'],
  ['2.9', '邮箱有效性', 'bot', '标出可疑与缺失'],
  ['3.1', '写首封', 'bot', '定制化首封'],
  ['3.2', '批量发送', 'handoff', '在 Nox 或邮箱里发'],
  ['3.3', '跟进 bump', 'bot', '一周一档'],
  ['3.4', '回信处理', 'bot', '判断意图给下一步'],
  ['3.5', '报价判断', 'bot', '用均播算 CPM'],
  ['3.6', '条款确认', 'bot', '六项逐条确认'],
  ['3.7', '砍价', 'bot', '先算目标价再谈'],
  ['3.8', 'CRM 提报', 'handoff', '去 CRM 提交'],
  ['3.9', '出合同', 'bot', '超门槛必签'],
  ['3.10', '合同签署', 'handoff', '找负责人签名'],
  ['3.11', '寄样', 'handoff', '仓库发货'],
  ['3.12', 'guideline', 'bot', '九块内容'],
  ['3.13', '样机问题', 'handoff', '技术答复 24 小时内'],
  ['3.14', 'preview 审核', 'bot', '五项检查'],
  ['3.15', 'UTM / 短链', 'handoff', '在 Nox 建'],
  ['3.16', '发布跟进', 'handoff', '到点提醒'],
  ['3.17', '复盘', 'bot', '24h/3天/7天'],
  ['3.18', '请款', 'handoff', '飞书审批'],
  ['3.19', '入库复用', 'bot', '进红人库'],
].map(([id, name, own, what]) => ({ id, name, own, what, phase: id.split('.')[0] }))

/** CPM 基准。 */
export const CPM_BASE = { youtube: { normal: 100, q4: 120 }, instagram: { normal: 30, q4: 50 }, tiktok: { normal: 30, q4: 50 } }

/** 归属统计。 */
export function ownershipStats () {
  const out = { bot: 0, handoff: 0, gap: 0 }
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
    [/写进|落库|存到|加进名单|添加到名单/, '2.7'],
    [/(找|搜|拉|筛).{0,15}(红人|网红|达人|测评|博主|频道)/, '2.1'],
    [/怎么找|从哪开始|怎么做/, '1.2'],
    [/brief|产品信息|卖点|fab/i, '1.2'],
    [/贵不贵|贵吗|报价|多少钱|划算|值不值|cpm/i, '3.5'],
    [/砍价|还价|压价/, '3.7'],
    [/首封|第一封|pitch|邮件/i, '3.1'],
    [/发到哪|进度|跟到哪|跟踪表/, '2.6'],
    [/复盘|效果怎么样|数据怎么样/, '3.17'],
    [/合同|签约/, '3.9'],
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
  const base = (CPM_BASE[platform] || {})[q4 ? 'q4' : 'normal']
  if (!base || !Number.isFinite(value)) return { band: 'unknown', advice: '没有基准，只能按经验看', base: null }
  if (value <= base * 1.1) return { band: 'low', advice: `在基准内（基准 ${base}），可以谈`, base }
  if (value <= base * 1.5) return { band: 'fair', advice: `比基准高一些（基准 ${base}），可以争取加一条短视频`, base }
  return { band: 'high', advice: `明显高于基准（基准 ${base}），建议先确认内容形式再谈`, base }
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
