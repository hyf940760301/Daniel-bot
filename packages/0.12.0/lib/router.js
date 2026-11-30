/**
 * 路由：一句话 → 能力（Top-k）+ 缺哪些槽位。
 *
 * 为什么不用大模型直接判：先把可解释的基线上线，每个判断都能说清"因为匹配了哪句"。
 * 做法：字符二元组相似度 + 关键词命中加权；反例命中扣分；低于阈值判 no_match。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DICT_PATH = fileURLToPath(new URL('../packs/kol/dict.json', import.meta.url))
const SYN_PATH = fileURLToPath(new URL('../packs/kol/synonyms.json', import.meta.url))
const SYN = JSON.parse(readFileSync(SYN_PATH, 'utf8')).groups

/** 同义词归一：把口语词替换成规范词的重复出现，提升字面命中。 */
export function normalize (text) {
  let t = String(text).toLowerCase()
  for (const [canon, aliases] of Object.entries(SYN)) {
    for (const a of aliases) {
      if (a && t.includes(String(a).toLowerCase())) { t += ' ' + canon; break }
    }
  }
  return t
}

/** 单字集合（中文短句用）。 */
export function unigrams (text) {
  const t = String(text).toLowerCase().replace(/[\s，。！？、,.!?：:；;“”"'（）()【】\[\]]/gu, '')
  return new Set([...t])
}

export function overlap (a, b) {
  const A = unigrams(a); const B = unigrams(b)
  if (A.size === 0 || B.size === 0) return 0
  let inter = 0
  for (const g of A) if (B.has(g)) inter += 1
  return inter / Math.min(A.size, B.size)
}

/** 加载字典。 */
export function loadDict (path = DICT_PATH) {
  return JSON.parse(readFileSync(path, 'utf8')).capabilities
}

/** 字符二元组集合（中文按字、英文按词）。 */
export function grams (text) {
  const t = String(text).toLowerCase().replace(/[\s，。！？、,.!?：:；;“”"'（）()【】\[\]]/gu, '')
  const out = new Set()
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  return out
}

/** 二元组 Jaccard。 */
export function similarity (a, b) {
  const A = grams(a); const B = grams(b)
  if (A.size === 0 || B.size === 0) return 0
  let inter = 0
  for (const g of A) if (B.has(g)) inter += 1
  return inter / (A.size + B.size - inter)
}

/**
 * 路由一条话。
 * @param {string} utterance 用户原话
 * @param {Array} dict 能力字典
 * @returns {{capabilityId:string|null,candidates:Array<{id:string,score:number}>,missingSlots:string[],reason:string}}
 */
export function route (utterance, dict, opts = {}) {
  const text = normalize(utterance)
  const wSim = opts.wSim ?? 0.6
  const wKw = opts.wKw ?? 0.4
  const threshold = opts.threshold ?? 0.22
  const margin = opts.margin ?? 0.04
  const scored = []
  for (const cap of dict) {
    let best = 0
    for (const intent of cap.intents ?? []) best = Math.max(best, 0.6 * similarity(text, intent) + 0.4 * overlap(text, normalize(intent)))
    const raw = String(utterance).toLowerCase()
    const hits = (cap.keywords ?? []).filter(k => raw.includes(String(k).toLowerCase())).length
    const kwScore = Math.min(1, hits / 2)
    best = best * wSim + kwScore * wKw
    for (const neg of cap.negatives ?? []) {
      const n = similarity(text, neg)
      if (n > best) best = best - (n - best) * 0.8
    }
    scored.push({ id: cap.id, score: Math.round(best * 1000) / 1000, cap })
  }
  scored.sort((a, b) => b.score - a.score)
  let top = scored.slice(0, 3)
  const bestScore = top[0]?.score ?? 0
  const anyKeyword = top.some(t => (t.cap.keywords ?? []).some(k => String(utterance).toLowerCase().includes(String(k).toLowerCase())))
  const strongSim = (top[0]?.score ?? 0) >= 0.5
  const reason = (!anyKeyword && !strongSim) ? 'no_match' : bestScore < threshold ? 'no_match' : (top[0].score - (top[1]?.score ?? 0) < margin ? 'ambiguous' : 'matched')
  const winner = reason === 'no_match' ? null : top[0].id
  const cap = winner ? top[0].cap : null
  const missingSlots = []
  if (cap) {
    for (const [key, slot] of Object.entries(cap.slots ?? {})) {
      if (slot.required) missingSlots.push(key)
    }
  }
  return { capabilityId: winner, candidates: top.map(x => ({ id: x.id, score: x.score })), missingSlots, reason }
}
