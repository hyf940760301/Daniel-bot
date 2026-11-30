/**
 * 判据卡：把包内 `packs/kol/cards/*.json` 真正接进工具返回（审计 P0-4）。
 *
 * 为什么单独一层：这两份卡在包里躺了很久、`lib/` 里零引用（审计 §2.2「死数据」），
 * 模型手里只有流程坐标、没有判据，只能回「建议先明确目标人群」这类空话。这里做三件事：
 *   ① 读盘、只读、读不到就降级成 null（不让一份卡缺失把工具带塌）；
 *   ② 把卡翻成**业务口径**（维度／建议／依据／什么时候调），不写内部文件名、字段名；
 *   ③ 提供两个判定入口：`judgeKolProfile`（补资料筛人）与 `cpmDispositionOf`（报价判断）。
 *
 * 纪律：卡里的数字**原样取**，不四舍五入成好看的值、不新增卡里没有的阈值；
 * 判定只给「达到／低于参考线」与「什么时候该调」，不替用户拍板删人。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const THRESHOLD_PATH = fileURLToPath(new URL('../packs/kol/cards/threshold.json', import.meta.url))
const CPM_PATH = fileURLToPath(new URL('../packs/kol/cards/cpm.json', import.meta.url))

let thresholdCache = null
let cpmCache = null

/** 读门槛卡（数组）；读不到返回空数组，不缓存失败结果。 */
export function loadThresholdCards () {
  if (thresholdCache) return thresholdCache
  try {
    const raw = JSON.parse(readFileSync(THRESHOLD_PATH, 'utf8'))
    if (Array.isArray(raw)) {
      const cards = raw.filter((c) => c && typeof c === 'object' && c.id)
      if (cards.length) thresholdCache = cards
    }
  } catch {
    // 文件缺失／JSON 坏掉：本次降级，下次还能重试
  }
  return thresholdCache ?? []
}

/** 读 CPM 卡（按 id 索引）；读不到返回空对象。 */
export function loadCpmCards () {
  if (cpmCache) return cpmCache
  try {
    const raw = JSON.parse(readFileSync(CPM_PATH, 'utf8'))
    const list = Array.isArray(raw && raw.cards) ? raw.cards : []
    const map = Object.fromEntries(list.filter((c) => c && c.id).map((c) => [c.id, c]))
    if (Object.keys(map).length) cpmCache = map
  } catch {
    // 同上：降级不抛错
  }
  return cpmCache ?? {}
}

/** 只读测试／门禁用：清缓存，重新读盘。 */
export function resetCardsCache () {
  thresholdCache = null
  cpmCache = null
}

/** 按 id 取一张门槛卡（`kol_guide` 按问题族挑卡用）；没有返回 null。 */
export function thresholdCardOf (id) {
  return loadThresholdCards().find((c) => c.id === id) || null
}

const thresholdCard = thresholdCardOf

const num = (v) => {
  const n = typeof v === 'string' ? Number(v.replace('%', '').trim()) : Number(v)
  return Number.isFinite(n) ? n : null
}
const round1 = (n) => Math.round(n * 10) / 10

/** 数字的业务写法：1 万以上按「万」说（10000 → 1 万），其余原样。 */
const wan = (n) => {
  const x = num(n)
  if (x === null) return ''
  return x >= 10000 ? `${round1(x / 10000)} 万` : String(x)
}

/** 卡的标题多半是「维度：建议值」，取冒号后的那句当建议值（业务原话，不改写）。 */
const suggestionOf = (card) => {
  const t = String((card && card.title) || '')
  const i = t.indexOf('：')
  return i >= 0 ? t.slice(i + 1).trim() : String((card && card.rule) || '')
}

/** 卡 → 业务口径：建议值＋依据＋什么时候该调（卡里有什么给什么，不补造）。 */
export function briefCard (card, { 依据数 = 2, 调整数 = 2 } = {}) {
  if (!card) return null
  const out = { 维度: String(card.title || card.id) }
  if (card.rule) out.建议 = String(card.rule)
  if (Array.isArray(card.rules) && card.rules.length) out.依据 = card.rules.slice(0, 依据数).map(String)
  if (Array.isArray(card.adjustWhen) && card.adjustWhen.length) {
    out.什么时候调 = card.adjustWhen.slice(0, 调整数).map(String)
  }
  return out
}

/** 粉丝档（与门槛卡 `by_follower_tier` 的键一一对应）。 */
export function followerTierOf (subscribers) {
  const n = num(subscribers)
  if (n === null || n <= 0) return null
  if (n < 10000) return { tier: 'nano', 档: '1 万以下' }
  if (n < 100000) return { tier: 'micro', 档: '1 万–10 万' }
  if (n < 500000) return { tier: 'mid', 档: '10 万–50 万' }
  if (n < 1000000) return { tier: 'macro', 档: '50 万–100 万' }
  return { tier: 'mega', 档: '100 万以上' }
}

/**
 * 互动率参考线：按粉丝档取卡里的 `suggested.by_follower_tier`。
 * 粉丝数没给时退回卡的 `suggested.min`（只有总线下限，不假装知道该用哪档）。
 */
export function engagementReferenceOf (subscribers) {
  const card = thresholdCard('threshold.engagement')
  if (!card) return null
  const sug = card.suggested || {}
  const byTier = sug.by_follower_tier && typeof sug.by_follower_tier === 'object' ? sug.by_follower_tier : null
  const tier = followerTierOf(subscribers)
  const line = tier && byTier ? num(byTier[tier.tier]) : null
  if (line === null && sug.min === undefined) return null
  return {
    ...(tier ? { 粉丝档: tier.档 } : {}),
    参考线: line !== null ? line : num(sug.min),
    ...(byTier ? { 全档参考: byTier } : {}),
    ...(card.rule ? { 口径: String(card.rule) } : {}),
  }
}

/**
 * 补资料筛人：按门槛卡给「这个号卡在哪条线」的业务判定（报价判断之外的第二处注入）。
 *
 * @param {{subscribers?:number, avgViews?:number, engagementRate?:number|string, daysSinceUpdate?:number}} input
 * @returns {object|null} 四项门槛对照；四项都算不出时返回 null（不硬凑空表）
 */
export function judgeKolProfile (input = {}) {
  const sub = num(input.subscribers)
  const views = num(input.avgViews)
  const er = num(input.engagementRate)
  const days = num(input.daysSinceUpdate)
  const rows = []

  const fol = thresholdCard('threshold.followers')
  if (fol && sub !== null) {
    const sug = fol.suggested || {}
    const min = num(sug.min)
    const max = num(sug.max)
    let 结论 = '在建议区间内'
    if (min !== null && sub < min) 结论 = `低于建议下限 ${wan(min)}：这个数是起点不是门槛，冷门品类或小语种可放到 5000`
    else if (max !== null && sub > max) 结论 = `高于建议上限 ${wan(max)}：除非这轮就是要大曝光，否则单价会吃掉预算`
    rows.push({ 维度: '订阅数', 实际: wan(sub), 建议: suggestionOf(fol), 结论 })
  }

  const av = thresholdCard('threshold.avg_views')
  if (av && views !== null) {
    const min = num((av.suggested || {}).min)
    const 结论 = min !== null && views < min
      ? `低于 ${min}：内容撑不撑得住曝光要打问号；B2B 或专业设备可降到 2000 上下再看`
      : '达到建议线（和粉丝一起看：大号均播低，比小号更贵）'
    rows.push({ 维度: '均播（近 10 条）', 实际: views, 建议: suggestionOf(av), 结论 })
  }

  const eg = thresholdCard('threshold.engagement')
  const ref = engagementReferenceOf(sub)
  if (eg && er !== null) {
    const line = ref && ref.参考线 !== null ? ref.参考线 : null
    const 结论 = line !== null && er < line
      ? `低于${ref && ref.粉丝档 ? ` ${ref.粉丝档}档` : ''}参考线 ${line}%（差 ${round1(line - er)} 个点）：先看评论区有没有真问题；播放高、互动低于 1% 基本是推来的流量`
      : (line !== null ? `达到${ref && ref.粉丝档 ? ` ${ref.粉丝档}档` : ''}参考线 ${line}%` : '按总参考线 2% 看')
    rows.push({ 维度: '互动率', 实际: `${round1(er)}%`, 建议: line !== null ? `${line}%` : String(eg.rule || ''), 结论 })
  }

  const rc = thresholdCard('threshold.recency')
  if (rc && days !== null) {
    const maxDays = num((rc.suggested || {}).max_days)
    let 结论 = '近期还在更，正常'
    if (maxDays !== null && days > maxDays * 3) 结论 = `超过 ${maxDays * 3} 天没更新：基本等于停更，通常不放进这一轮；要留就标一下`
    else if (maxDays !== null && days > maxDays) 结论 = `超过 ${maxDays} 天没更新：先问一句他还在不在做，不直接删人`
    rows.push({ 维度: '最近更新', 实际: `${Math.round(days)} 天前`, 建议: `${maxDays !== null ? maxDays : 30} 天内有过更新`, 结论 })
  }

  if (!rows.length) return null
  const out = { 门槛对照: rows }
  const how = thresholdCard('threshold.how_to_use')
  if (how && how.rule) out.怎么用这几个数 = String(how.rule)
  return out
}

/**
 * 报价判断的三档处置（cpm.json 的 `cpm.tier.low/normal/high`）。
 * @param {'low'|'fair'|'high'|'unknown'} band `judgeCpm` 给出的档
 */
export function cpmDispositionOf (band) {
  const map = { low: 'cpm.tier.low', fair: 'cpm.tier.normal', high: 'cpm.tier.high' }
  const card = loadCpmCards()[map[String(band)]]
  if (!card) return null
  const out = { 档位: String(card.title || '') }
  if (card.rule) out.处置 = String(card.rule)
  if (Array.isArray(card.rules) && card.rules.length) out.接下来 = card.rules.slice(0, 2).map(String)
  return out
}

/** CPM 怎么算（cpm.json 的 `cpm.calc`）：分母用均播，不用粉丝数。 */
export function cpmMethodOf () {
  const card = loadCpmCards()['cpm.calc']
  if (!card) return null
  const out = {}
  if (card.rule) out.算法 = String(card.rule)
  if (Array.isArray(card.rules) && card.rules.length) out.注意 = card.rules.slice(0, 2).map(String)
  return Object.keys(out).length ? out : null
}
