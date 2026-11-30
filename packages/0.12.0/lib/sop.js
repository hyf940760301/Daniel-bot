/**
 * 节点 SOP 正文：14 个节点各自的「一句话／为什么现在做／怎么做／产出／谁做／坑／判断标准／耗时／模板」。
 *
 * 为什么单独一个模块：正文十万字符级，只有真要「讲清这一步怎么做」时才需要；
 * 阶段图、路由、计划只认节点编号与名字，不该每次调用都把它们拖进来。
 * 边界：只读包内 `packs/kol/sop.json`，不联网、不写盘。
 * 读不到文件或 id 不存在时一律返回 null（由调用方决定降级），**不抛错**，
 * 免得一份正文缺失把 `kol_guide` 的主返回带塌。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SOP_PATH = fileURLToPath(new URL('../packs/kol/sop.json', import.meta.url))

/** briefOf 取的精简字段（顺序即返回顺序）。 */
export const BRIEF_FIELDS = Object.freeze(['一句话', '怎么做', '产出', '谁做', '坑', '判断标准'])

/** allBrief 取的字段（顺序即返回顺序；比 briefOf 多一个「名称」）。 */
export const ALL_BRIEF_FIELDS = Object.freeze(['名称', ...BRIEF_FIELDS])

/**
 * allBrief 的条数上限：模型要看「14 步全貌」时不必把正文整段拖进上下文。
 * 只截「坑」「怎么做」这两个列表字段，单值字段保持原文（一句话／判断标准截断就失真）。
 */
export const ALL_BRIEF_LIMITS = Object.freeze({ 坑: 3, 怎么做: 5 })

/** 全量缓存；null 表示「还没成功读过」（读失败不缓存，下次还能重试）。 */
let cache = null

/**
 * 读全量 SOP。
 * @returns {Record<string, object>} 读不到时返回空对象
 */
export function loadSop () {
  if (cache) return cache
  try {
    const raw = JSON.parse(readFileSync(SOP_PATH, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) cache = raw
  } catch {
    // 文件缺失／JSON 坏掉：这次不缓存，交给调用方降级
  }
  return cache ?? {}
}

/**
 * 按节点编号取一条 SOP。
 * @param {string|number} id 节点编号，如 2.4
 * @returns {object|null}
 */
export function getSop (id) {
  const key = String(id === undefined || id === null ? '' : id).trim()
  if (!key) return null
  const all = loadSop()
  return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null
}

/**
 * 精简版：只留讲「这一步怎么做」要用的六个字段，带 id 便于对齐节点。
 * @param {string|number} id 节点编号
 * @returns {{id:string,一句话:*,怎么做:*,产出:*,谁做:*,坑:*,判断标准:*}|null}
 */
export function briefOf (id) {
  const node = getSop(id)
  if (!node || typeof node !== 'object') return null
  const out = { id: String(id).trim() }
  for (const field of BRIEF_FIELDS) {
    const v = node[field]
    // 数组复制一份，调用方改返回值不会污染缓存
    out[field] = Array.isArray(v) ? v.slice() : (v === undefined ? null : v)
  }
  return out
}

/**
 * 全量精简版：14 条一次给全，形如 `{ '1.1': {名称, 一句话, 怎么做, 产出, 谁做, 坑, 判断标准}, ... }`。
 *
 * 为什么单列一个函数：模型问「整个链路到底有哪些步」时要看全貌，逐条 briefOf 会重复读缓存；
 * 这里一次遍历把 14 条都压成精简版，并把「坑」「怎么做」截到上限，避免把正文十万字符拖进上下文。
 * 读不到文件时返回空对象（调用方按空处理，不抛错）。
 * @returns {Record<string, object>}
 */
export function allBrief () {
  const all = loadSop()
  const out = {}
  for (const id of Object.keys(all)) {
    const node = all[id]
    if (!node || typeof node !== 'object') continue
    const one = {}
    for (const field of ALL_BRIEF_FIELDS) {
      const v = node[field]
      if (Array.isArray(v)) {
        const cap = ALL_BRIEF_LIMITS[field]
        // 数组复制一份，调用方改返回值不会污染缓存
        one[field] = cap ? v.slice(0, cap) : v.slice()
      } else {
        one[field] = v === undefined ? null : v
      }
    }
    out[id] = one
  }
  return out
}
