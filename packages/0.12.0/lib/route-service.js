/**
 * L1/L2 合流：能确定的走词法，拿不准的才问模型。
 *
 * 为什么要合流：语义路由准，但每次调用有延迟与成本；词法对标准问法已经有 73% 命中。
 * 阈值取 0.45：低于它说明字面信号弱，交给模型。
 */
import { route, loadDict } from './router.js'
import { semanticRoute, semanticReady } from './semantic.js'

/** 词法置信阈值：高于它不调模型。 */
export const CONFIDENT = 0.45

/**
 * 智能路由。
 * @param {string} utterance 用户原话
 * @param {Array} [dict] 能力字典（默认加载 packs/kol）
 * @param {{semantic?:Function}} [deps] 便于测试注入
 * @returns {Promise<{capabilityId:string|null,candidates:Array<{id:string,score:number}>,missingSlots:string[],reason:string,source:string}>}
 */
export async function routeSmart (utterance, dict = loadDict(), deps = {}) {
  const semantic = deps.semantic ?? semanticRoute
  const l1 = route(utterance, dict)
  const top = l1.candidates[0]
  if (l1.reason === 'matched' && top && top.score >= CONFIDENT) {
    return { ...l1, source: 'lexical' }
  }
  if (!semanticReady() && !deps.semantic) return { ...l1, source: 'lexical-no-key' }
  try {
    const s = await semantic(utterance, dict)
    if (!s.ids || s.ids.length === 0) {
      return { capabilityId: null, candidates: [], missingSlots: [], reason: 'out_of_scope', source: 'semantic' }
    }
    const byId = new Map(dict.map(c => [c.id, c]))
    const candidates = s.ids.map((id, i) => ({ id, score: Math.round((1 - i * 0.1) * 100) / 100 }))
    const cap = byId.get(s.ids[0])
    const missingSlots = cap ? Object.entries(cap.slots ?? {}).filter(([, v]) => v.required).map(([k]) => k) : []
    return { capabilityId: s.ids[0], candidates, missingSlots, reason: s.ids.length > 1 ? 'ambiguous' : 'matched', source: 'semantic' }
  } catch (error) {
    return { ...l1, source: 'lexical-fallback', error: String(error && error.message ? error.message : error).slice(0, 120) }
  }
}
