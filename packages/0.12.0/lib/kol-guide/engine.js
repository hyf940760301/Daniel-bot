/**
 * 红人线引导引擎：纯函数，不碰网络、不碰文件。
 *
 * 设计原则（来自 PRODUCT-RULES）：
 * ① 只给判断依据与建议，不替用户做决定；
 * ② 对话里不设修改次数上限；
 * ③ 只有"写系统"才产出待确认清单。
 */
import { NODES, nodeOf } from './stage-map.js'

/** CPM 基准（YouTube 常规 / Q4）。来源：网红执行SOP。 */
export const CPM_BASE = { youtube: { normal: 100, q4: 120 }, instagram: { normal: 30, q4: 50 }, tiktok: { normal: 30, q4: 50 } }

/**
 * 算 CPM。报价 ÷ 预期播放 × 1000。
 * @param {number} quote 报价（美元）
 * @param {number} views 预期播放（用近 10 条均播，不用粉丝数）
 * @returns {{cpm:number, ok:boolean, reason:string}}
 */
export function cpm(quote, views) {
  if (!Number.isFinite(quote) || !Number.isFinite(views) || views <= 0) {
    return { cpm: Number.NaN, ok: false, reason: '报价或均播不合法，算不了' }
  }
  return { cpm: Math.round((quote / views) * 1000 * 10) / 10, ok: true, reason: '' }
}

/**
 * 按 CPM 基准决定档位与建议。
 * @param {number} value 已算好的 CPM
 * @param {'youtube'|'instagram'|'tiktok'} platform
 * @param {boolean} [q4] 是否旺季
 * @returns {{band:'low'|'fair'|'high', advice:string}}
 */
export function judgeCpm(value, platform, q4 = false) {
  const base = CPM_BASE[platform]?.[q4 ? 'q4' : 'normal']
  if (!base || !Number.isFinite(value)) return { band: 'fair', advice: '没有基准，只能按经验看' }
  if (value <= base * 1.1) return { band: 'low', advice: `在基准内（基准 ${base}），可以谈` }
  if (value <= base * 1.5) return { band: 'fair', advice: `比基准高一些（基准 ${base}），可以争取加条短视频` }
  return { band: 'high', advice: `明显高于基准（基准 ${base}），建议先确认内容形式再谈` }
}

/**
 * 目标与预算对齐检查。
 * @param {{count:number, budget:number, quote?:number}} input
 * @returns {{unitCap:number, fits:boolean, options:string[], note:string}}
 */
export function budgetCheck({ count, budget, quote }) {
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
 * 按周目标与沟通成功率倒推每日发送量。
 * @param {number} weeklyTarget 每周目标条数
 * @param {number} successRate 沟通成功率（0–1）
 * @returns {{daily:number|null, note:string}}
 */
export function dailyTarget(weeklyTarget, successRate) {
  if (!Number.isFinite(weeklyTarget) || !Number.isFinite(successRate) || successRate <= 0) {
    return { daily: null, note: '沟通成功率还没定，你给个数我再算；或者先按 10% 试算' }
  }
  return { daily: Math.ceil(weeklyTarget / successRate / 5), note: `每周 ${weeklyTarget} 条、成功率 ${Math.round(successRate * 100)}%，一天大概要发这么多` }
}

/**
 * 从一句自然语言里判断用户在哪个节点。
 * 只做粗定位，命不中就返回 null，让模型继续问。
 * @param {string} text
 * @returns {{id:string, name:string, phase:string}|null}
 */
export function locate(text) {
  const t = String(text || '').toLowerCase()
  if (!t.trim()) return null
  const rules = [
    [/写进|落库|存到|加进名单|添加到名单/, '2.4'],
    [/(找|搜|拉|筛).{0,15}(红人|网红|达人|测评|博主|频道)/, '2.1'],
    [/找红人|找网红|拉名单|候选名单/, '2.1'],
    [/怎么找|从哪开始|怎么做/, '1.2'],
    [/brief|产品信息|卖点|fab/i, '1.2'],
    [/贵不贵|贵吗|报价|多少钱|划算|值不值|cpm/i, '3.3'],
    [/砍价|还价|压价|条款/, '3.3'],
    [/首封|第一封|pitch|邮件/i, '3.1'],
    [/回信|跟进|催一下|没回/, '3.2'],
    [/合同|签约|签署|立项|提报/, '3.4'],
    [/寄样|样品|拍摄要求/, '3.5'],
    [/审稿|粗剪|片子|短链|发布/, '3.6'],
    [/复盘|效果怎么样|数据怎么样|请款|入库/, '3.7'],
    [/启动会|kickoff|开会/i, '1.1'],
  ]
  for (const [re, id] of rules) {
    if (re.test(t)) {
      const node = nodeOf(id)
      return node ? { id: node.id, name: node.name, phase: node.phase } : null
    }
  }
  return null
}

/**
 * 出这一轮的计划（阶段 + 节点 + 归属）。
 * @param {string} fromId 从哪个节点开始
 * @param {string} toId 到哪个节点结束
 * @returns {Array<{id:string,name:string,own:string}>}
 */
export function plan(fromId, toId) {
  const ids = NODES.map(n => n.id)
  const a = ids.indexOf(fromId)
  const b = ids.indexOf(toId)
  if (a < 0 || b < 0 || b < a) return []
  return NODES.slice(a, b + 1).map(n => ({ id: n.id, name: n.name, own: n.own }))
}

/**
 * 生成"写系统"前的变更清单（只描述，不执行）。
 * @param {{brand:string, brandId:string, listName:string| null, joinExisting?:string, count:number, fields:string[]}} input
 * @returns {{target:string, count:number, fields:string[], willNotChange:string[], requiresConfirm:true}}
 */
export function writeIntent({ brand, brandId, listName, joinExisting, count, fields }) {
  return {
    target: listName ? `新建名单 ${listName}` : `加入已有名单 ${joinExisting}`,
    brand: `${brand}（${brandId}）`,
    count,
    fields,
    willNotChange: ['名单里已经有的人会自动跳过', '不会删任何人', '不会改品牌档案'],
    requiresConfirm: true,
  }
}

/** 缺口清单：必须显式说出来的。 */
export function gaps() {
  return NODES.filter(n => n.own === 'gap').map(n => ({ id: n.id, name: n.name, note: n.note }))
}

/**
 * 失败提示（人话版）。
 * @param {'login'|'search'|'empty'|'enrich'|'write'|'mismatch'|'idle'} kind
 * @param {Record<string,string|number>} [data]
 * @returns {string}
 */
export function failure(kind, data = {}) {
  switch (kind) {
    case 'login': return '登录过期了。点一下重新登录，一次就好。'
    case 'search': return `这次没跑成${data.jobId ? `，编号 ${data.jobId}` : ''}。可以重试，也可以换个关键词再来。`
    case 'empty': return `${data.market || '这个市场'} 那边一条都没搜到。这是当时用的条件：${data.cond || '—'}。要不要换个词，或者先只看另一个市场？`
    case 'enrich': return `${data.total || '这批'}个人里有 ${data.missing || '几个'} 个没拿到邮箱，其余都能用。缺的我标出来了。`
    case 'write': return '没写进去，名单还是原样。可以重试，也可以先把表格导走。'
    case 'mismatch': return `写进去 ${data.written} 个人，预期 ${data.expected}，差了 ${data.expected - data.written} 个——已经单独标出来，你看下是不是重复了。`
    default: return '这步还等你点头，先放着，想好了再回来。'
  }
}
