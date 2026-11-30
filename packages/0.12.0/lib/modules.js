/**
 * 「节点 → Daniel 能力」映射：读 `packs/kol/modules.json`，把 14 个业务节点各自
 * 靠什么完成，压成一句可回答的话（ADR-0003：Daniel 是基座，不是并列入口）。
 *
 * 四种归属只有一种真相，不允许含糊：
 *   · daniel —— 靠 Daniel 某个模块（module/action/input/output/syncPrompt 必须齐）
 *   · bot    —— 我写／我算，不需要 Daniel
 *   · user   —— 纯用户动作（开会、送审、去 CRM 提报、找负责人签名……）
 *   · gap    —— 无系统能力（必须写 why）
 *
 * 边界：只读包内 JSON，不联网、不写盘；文件缺失或坏掉时返回空表、绝不抛错，
 * 免得一份映射缺失把 `kol_guide` 主返回带塌（降级由调用方决定）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MODULES_PATH = fileURLToPath(new URL('../packs/kol/modules.json', import.meta.url))

/** 允许出现的 Daniel 模块名（与 ADR-0003 基座层一致，不在表里的一律算错）。 */
export const MODULE_NAMES = Object.freeze([
  'Brands',
  'Saved Lists',
  'Deep Research',
  'Open Research',
  'KOL Profile',
  'Brand Mentions',
  'SOV',
  'Intelligence',
  'Creator Tracker',
])

/** 全量缓存；null 表示还没成功读过（读失败不缓存，下次还能重试）。 */
let cache = null

/**
 * 读全量映射。
 * @returns {{modules: Record<string, {一句话?: string, 何时用?: string}>, nodes: Record<string, object>}}
 *   读不到时返回 `{ modules: {}, nodes: {} }`
 */
export function loadModules () {
  if (cache) return cache
  try {
    const raw = JSON.parse(readFileSync(MODULES_PATH, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.nodes && typeof raw.nodes === 'object') {
      cache = {
        modules: raw.modules && typeof raw.modules === 'object' ? raw.modules : {},
        nodes: raw.nodes,
      }
    }
  } catch {
    // 文件缺失／JSON 坏掉：这次不缓存，交给调用方降级
  }
  return cache ?? { modules: {}, nodes: {} }
}

/** 节点编号归一化（允许传数字，如 2.7）。 */
function keyOf (id) {
  return String(id === undefined || id === null ? '' : id).trim()
}

/**
 * 取一条原始映射。
 * @param {string|number} nodeId 节点编号
 * @returns {object|null}
 */
export function rawOf (nodeId) {
  const key = keyOf(nodeId)
  if (!key) return null
  const { nodes } = loadModules()
  return Object.prototype.hasOwnProperty.call(nodes, key) ? nodes[key] : null
}

/** 是不是 Daniel 支撑的条目。 */
function isDaniel (entry) {
  return Boolean(entry && typeof entry === 'object' && typeof entry.module === 'string' && entry.module.trim())
}

/**
 * 这个节点用到哪些 Daniel 模块（Daniel 节点返回数组；其余返回空数组）。
 * 3.19 同时用 Saved Lists 与 Creator Tracker，所以返回数组而不是单值。
 * @param {string|number} nodeId 节点编号
 * @returns {string[]}
 */
export function modulesOf (nodeId) {
  const entry = rawOf(nodeId)
  if (!isDaniel(entry)) return []
  const list = Array.isArray(entry.modules) && entry.modules.length ? entry.modules : [entry.module]
  return list.map(m => String(m)).filter(Boolean)
}

/**
 * 这个节点的主 Daniel 模块名（非 Daniel 节点返回 null）。
 * @param {string|number} nodeId 节点编号
 * @returns {string|null}
 */
export function moduleOf (nodeId) {
  const entry = rawOf(nodeId)
  return isDaniel(entry) ? String(entry.module) : null
}

/**
 * 节点归属，给 `kol_guide` 直接讲给用户的一层。
 *
 * @param {string|number} nodeId 节点编号
 * @returns {{kind:'daniel'|'bot'|'user'|'gap', nodeId:string, [k:string]: any}}
 *   daniel: { kind, nodeId, module, modules, action, input, output, syncPrompt }
 *   bot:    { kind, nodeId, note }
 *   user:   { kind, nodeId, note, syncPrompt? }
 *   gap:    { kind, nodeId, why }
 */
export function backingOf (nodeId) {
  const id = keyOf(nodeId)
  const entry = rawOf(id)
  if (!entry || typeof entry !== 'object') {
    // 映射表里没有这一条 = 答不出「靠什么完成」，按缺口处理（ADR-0003 规则 1）。
    return { kind: 'gap', nodeId: id, why: '映射表里没有这个节点，需要补映射' }
  }
  if (entry.gap === true || entry.gap === 'true') {
    return { kind: 'gap', nodeId: id, why: String(entry.why || '无系统能力') }
  }
  if (isDaniel(entry)) {
    const modules = modulesOf(id)
    return {
      kind: 'daniel',
      nodeId: id,
      module: String(entry.module),
      modules,
      action: entry.action ? String(entry.action) : '',
      input: entry.input ? String(entry.input) : '',
      output: entry.output ? String(entry.output) : '',
      syncPrompt: entry.syncPrompt === true,
    }
  }
  if (entry.actor === 'user') {
    return {
      kind: 'user',
      nodeId: id,
      note: entry.note
        ? `user — ${String(entry.note)}`
        : 'user — 这件事得你自己办，系统只给结论与清单',
      ...(entry.syncPrompt === true ? { syncPrompt: true } : {}),
    }
  }
  if (entry.actor === 'bot') {
    return { kind: 'bot', nodeId: id, note: 'bot — 我写／我算，不需要 Daniel' }
  }
  // 既不是 Daniel，也没写 actor：同样按缺口处理，不猜。
  return { kind: 'gap', nodeId: id, why: '映射条目没写清归属（module / actor / gap 都没有）' }
}

/**
 * 基座能力只读索引（9 条）：`kol_guide` 的「基座能力」直接用这一份。
 * 顺序＝modules.json 里模块的声明顺序，便于人看。
 * @returns {Array<{name:string, 一句话:string, 何时用:string}>}
 */
export function modulesIndex () {
  const { modules } = loadModules()
  return Object.entries(modules).map(([name, info]) => ({
    name,
    一句话: info && info['一句话'] ? String(info['一句话']) : '',
    何时用: info && info['何时用'] ? String(info['何时用']) : '',
  }))
}

/** 只读测试／门禁用：清掉缓存，重新读盘。 */
export function resetModulesCache () {
  cache = null
}
