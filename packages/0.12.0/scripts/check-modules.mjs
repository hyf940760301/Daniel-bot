#!/usr/bin/env node
/**
 * 发布门禁：`packs/kol/modules.json` 必须与业务字典 `packs/kol/dict.json` 同频。
 *
 * 为什么要有这道闸：ADR-0003 规则 1 要求「每个业务节点都必须能回答它靠什么 Daniel
 * 能力完成」。dict 加节点而映射表没跟上，看板与 `kol_guide` 就会在某个节点上哑掉；
 * 这种缺口不能等到线上才发现，所以在发布前把它变成一条会红的检查。
 *
 * 检查项：
 *   ① 节点集合与 dict 双向一致（不多、不少、不重名）；
 *   ② 模块名只能落在 9 个白名单里，且每个模块都用得上／都有说明；
 *   ③ 每个节点恰好一种归属：Daniel（module/action/input/output/syncPrompt 齐）
 *      ／bot ／user ／gap（必须写 why）；
 *   ④ 节点引用的模块必须在 modules 里声明过。
 *
 * 退出码：0 通过，1 失败（错误逐条打印到 stderr）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = new URL('../', import.meta.url)
const DICT_PATH = fileURLToPath(new URL('packs/kol/dict.json', ROOT))
const MODULES_PATH = fileURLToPath(new URL('packs/kol/modules.json', ROOT))

/** 与 lib/modules.js 同一份白名单；这里直接 import，避免两处走偏。 */
const { MODULE_NAMES } = await import(new URL('../lib/modules.js', import.meta.url))

const ALLOWED = new Set(MODULE_NAMES)
const errors = []
const add = (msg) => errors.push(msg)

function readJson (path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    add(`${label} 读不了或不是合法 JSON：${e.message}`)
    return null
  }
}

const dict = readJson(DICT_PATH, 'dict.json')
const mods = readJson(MODULES_PATH, 'modules.json')
if (!dict || !mods) {
  for (const e of errors) console.error(' -', e)
  process.exit(1)
}

const dictIds = (Array.isArray(dict.capabilities) ? dict.capabilities : []).map(c => String(c && c.id))
const nodeMap = mods.nodes && typeof mods.nodes === 'object' && !Array.isArray(mods.nodes) ? mods.nodes : null
const moduleMap = mods.modules && typeof mods.modules === 'object' && !Array.isArray(mods.modules) ? mods.modules : null

if (!nodeMap) add('modules.json 缺 nodes 对象')
if (!moduleMap) add('modules.json 缺 modules 对象')
if (!Array.isArray(dict.capabilities)) add('dict.json 缺 capabilities 数组')

/* ① 节点集合双向一致 */
if (nodeMap) {
  const modIds = Object.keys(nodeMap)
  const dictSet = new Set(dictIds)
  const modSet = new Set(modIds)
  for (const id of dictIds) if (!modSet.has(id)) add(`节点 ${id} 在 dict 里有、modules.json 里没有（映射缺失）`)
  for (const id of modIds) if (!dictSet.has(id)) add(`节点 ${id} 在 modules.json 里有、dict 里没有（多余条目）`)
  if (modIds.length !== dictIds.length) add(`节点数不一致：dict ${dictIds.length}，modules ${modIds.length}`)
  if (new Set(dictIds).size !== dictIds.length) add('dict.json 有重复节点编号')
}

/* ② 模块白名单 + 定义完整性 */
if (moduleMap) {
  const names = Object.keys(moduleMap)
  for (const name of names) {
    if (!ALLOWED.has(name)) add(`模块名不在白名单：${name}（只允许 ${MODULE_NAMES.join(' / ')}）`)
    const info = moduleMap[name]
    if (!info || typeof info !== 'object') { add(`模块 ${name} 的说明不是对象`); continue }
    for (const f of ['一句话', '何时用']) {
      if (typeof info[f] !== 'string' || !info[f].trim()) add(`模块 ${name} 缺「${f}」`)
    }
  }
  for (const name of MODULE_NAMES) if (!names.includes(name)) add(`白名单模块没写进 modules.json：${name}`)
}

/* ③ 14 个节点各自恰好一种归属 */
const stats = { daniel: 0, bot: 0, user: 0, gap: 0 }
const usedModules = new Set()
if (nodeMap) {
  for (const [id, entry] of Object.entries(nodeMap)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { add(`节点 ${id} 的映射不是对象`); continue }
    const hasModule = typeof entry.module === 'string' && entry.module.trim() !== ''
    const hasActor = typeof entry.actor === 'string' && entry.actor.trim() !== ''
    const hasGap = entry.gap === true
    const kinds = [hasModule, hasActor, hasGap].filter(Boolean).length
    if (kinds === 0) { add(`节点 ${id} 没写归属（module / actor / gap 至少一个）`); continue }
    if (kinds > 1) { add(`节点 ${id} 同时写了多种归属（只能一种）`); continue }

    if (hasGap) {
      if (typeof entry.why !== 'string' || !entry.why.trim()) add(`节点 ${id} 标了 gap 却没写 why`)
      stats.gap += 1
      continue
    }
    if (hasActor) {
      if (!['bot', 'user'].includes(entry.actor)) add(`节点 ${id} 的 actor 非法：${entry.actor}（只允许 bot / user）`)
      else stats[entry.actor] += 1
      if (entry.syncPrompt !== undefined && typeof entry.syncPrompt !== 'boolean') add(`节点 ${id} 的 syncPrompt 必须是布尔值`)
      continue
    }
    // Daniel 节点
    stats.daniel += 1
    if (!ALLOWED.has(entry.module)) add(`节点 ${id} 的模块不在白名单：${entry.module}`)
    usedModules.add(entry.module)
    for (const f of ['action', 'input', 'output']) {
      if (typeof entry[f] !== 'string' || !entry[f].trim()) add(`节点 ${id}（${entry.module}）缺「${f}」`)
    }
    if (typeof entry.syncPrompt !== 'boolean') add(`节点 ${id}（${entry.module}）的 syncPrompt 必须是布尔值`)
    if (entry.modules !== undefined) {
      if (!Array.isArray(entry.modules) || entry.modules.length === 0) {
        add(`节点 ${id} 的 modules 必须是非空数组`)
      } else {
        for (const m of entry.modules) {
          if (!ALLOWED.has(m)) add(`节点 ${id} 的附加模块不在白名单：${m}`)
          usedModules.add(m)
        }
      }
    }
  }
}

/* ④ 节点引用的模块必须声明过（Brands / SOV / Intelligence 是链路外可选项，
 * 允许没有链路节点指向，但必须出现在 modules 索引里）。 */
if (moduleMap) {
  for (const m of usedModules) if (!Object.prototype.hasOwnProperty.call(moduleMap, m)) add(`节点引用了未声明的模块：${m}`)
}

if (errors.length) {
  console.error(`modules 门禁失败（${errors.length} 条）：`)
  for (const e of errors) console.error(' -', e)
  process.exit(1)
}

const total = Object.values(stats).reduce((a, b) => a + b, 0)
console.log(
  `modules 门禁通过：${total} 个节点（daniel ${stats.daniel} / bot ${stats.bot} / user ${stats.user} / gap ${stats.gap}）、` +
  `${Object.keys(moduleMap).length} 个模块（${Object.keys(moduleMap).join(' · ')}）`,
)
