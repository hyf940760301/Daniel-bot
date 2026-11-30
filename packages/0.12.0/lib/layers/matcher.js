/**
 * 匹配层：把用户的一句自由提问，落到某条能力上；拿不准就交回给人。
 *
 * 定位：**辅助**，不是裁决者。真正的语义判断由模型读能力目录做；
 * 这里负责三件事——排序、发现歧义、发现没命中。
 *
 * 策略按用户裁决取"保守"：宁可多问一句，也不要猜错。
 */

import { CAPABILITIES } from './capabilities.js'

/** 命中一条反例时的扣分（足以把候选项拉下马）。 */
const ANTI_PENALTY = 5
/** 保守阈值：第一名必须比第二名高出这个倍数，否则视为拿不准。 */
const CONFIDENT_RATIO = 1.5

/**
 * 归一化：小写、全角转半角、去掉多余标点，保留中英文与数字。
 * @param {string} text
 * @returns {string}
 */
function normalize (text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[，。！？、；：""''（）]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 给一条能力打分。
 * @param {object} capability
 * @param {string} text - 归一化后的提问。
 * @returns {{score: number, hits: string[], antiHits: string[]}}
 */
function scoreCapability (capability, text) {
  const hits = []
  let score = 0
  for (const signal of capability.signals) {
    const normalized = normalize(signal)
    if (text.includes(normalized)) {
      // 完整短语命中权重高于拆词命中：'曝光占比' 应压过泛化的 '竞品'。
      score += 3
      hits.push(signal)
      continue
    }
    // 用户不会正好说出整句信号（"帮我找 20 个红人"里没有"找红人"）：
    // 信号按空格/斜杠拆词，命中其中任一词（≥2 字符）也算——只是权重低一档。
    const tokens = normalized.split(/[\s/|]+/).filter((token) => token.length >= 2)
    if (tokens.some((token) => text.includes(token))) {
      score += 1
      hits.push(signal)
    }
  }
  const antiHits = capability.anti.filter((hint) => {
    const [trigger] = normalize(hint).split('→')
    return trigger !== undefined && trigger.trim() !== '' && text.includes(trigger.trim().slice(0, 8))
  })
  if (antiHits.length > 0) score -= ANTI_PENALTY * antiHits.length
  return { score, hits, antiHits }
}

/**
 * 路由一句提问。
 * @param {string} question - 用户原话。
 * @param {object[]} [list] - 能力清单（测试可注入）。
 * @returns {{decision: 'run'|'ask', capabilityId?: string, reason: string,
 *   candidates: Array<{id: string, score: number, hits: string[]}>}}
 */
export function routeQuestion (question, list = CAPABILITIES) {
  const text = normalize(question)
  const scored = list
    .map((capability) => {
      const { score, hits } = scoreCapability(capability, text)
      return { id: capability.id, score: score * (capability.weight ?? 1), hits }
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)

  if (scored.length === 0) {
    return { decision: 'ask', reason: 'no-match', candidates: [] }
  }
  const [first, second] = scored
  // 一句话里出现"都/和/以及"且两条能力都命中 → 用户要的是两件事，先问清做哪件。
  const multiHint = /都|以及|顺便|一起|并且/.test(text)
  if (multiHint && second !== undefined && second.score >= 2) {
    return { decision: 'ask', reason: 'multi-intent', candidates: scored.slice(0, 3) }
  }
  if (second !== undefined && first.score < second.score * CONFIDENT_RATIO) {
    return { decision: 'ask', reason: 'ambiguous', candidates: scored.slice(0, 3) }
  }
  return { decision: 'run', capabilityId: first.id, reason: 'confident', candidates: scored.slice(0, 3) }
}
