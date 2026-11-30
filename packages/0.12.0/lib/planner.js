/**
 * 计划引擎：从目标节点 + 依赖边算出这一轮要做什么，分几层，能跳到哪。
 *
 * 三条规则（来自 L0 契约）：
 * ① 只读字典与边，不读业务数据；
 * ② 完成/跳过只由用户动作决定，引擎只标 ready；
 * ③ 重算只做加减，不改已完成步骤的编号。
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** 读默认依赖边（packs/kol）。 */
export function loadEdges () {
  const p = fileURLToPath(new URL('../packs/kol/edges.json', import.meta.url))
  return JSON.parse(readFileSync(p, 'utf8')).edges
}

/** 边索引：from → to[] */
function outEdges (edges) {
  const map = new Map()
  for (const e of edges) {
    if (e.kind !== 'hard') continue
    if (!map.has(e.from)) map.set(e.from, [])
    map.get(e.from).push(e.to)
  }
  return map
}

/** 入边索引：to → from[] */
function inEdges (edges) {
  const map = new Map()
  for (const e of edges) {
    if (e.kind !== 'hard') continue
    if (!map.has(e.to)) map.set(e.to, [])
    map.get(e.to).push(e.from)
  }
  return map
}

/** 从终点回溯出所有前置（硬边闭包）。 */
export function closure (targetId, edges) {
  const inMap = inEdges(edges)
  const seen = new Set()
  const stack = [targetId]
  while (stack.length) {
    const id = stack.pop()
    if (seen.has(id)) continue
    seen.add(id)
    for (const prev of inMap.get(id) ?? []) stack.push(prev)
  }
  return seen
}

/**
 * 生成计划。
 * @param {{goal:string, dict:Array, edges:Array, done?:string[], skip?:string[], have?:string[]}} input 目标与上下文
 * @returns {{nodes:Array<{id:string,name:string,owner:string,ready:boolean,reason?:string}>, layers:Array<{index:number,nodes:string[]}>}}
 */
export function buildPlan ({ goal, dict, edges, done = [], skip = [], have = [] }) {
  const byId = new Map(dict.map(c => [c.id, c]))
  const ids = closure(goal, edges)
  const doneSet = new Set(done)
  const skipSet = new Set([...skip, ...have])
  const inMap = inEdges(edges)
  const nodes = []
  for (const id of ids) {
    const cap = byId.get(id)
    if (!cap) continue
    if (skipSet.has(id)) continue
    const deps = (inMap.get(id) ?? []).filter(d => ids.has(d))
    const unmet = deps.filter(d => !doneSet.has(d))
    const produces = Array.isArray(cap.produces) ? cap.produces.join('、') : cap.produces
    nodes.push({
      id,
      name: cap.name,
      owner: cap.owner,
      ready: unmet.length === 0,
      ...(produces ? { produces } : {}),
      ...(unmet.length ? { reason: `等 ${unmet.join('、')}` } : {}),
    })
  }
  return { nodes, layers: layerize(nodes, edges) }
}

/** 按硬边分层：层号 = 最长前置链。 */
export function layerize (nodes, edges) {
  const inMap = inEdges(edges)
  const order = new Map(nodes.map((n, i) => [n.id, i]))
  const level = new Map()
  const visit = (id) => {
    if (level.has(id)) return level.get(id)
    const deps = (inMap.get(id) ?? []).filter(d => order.has(d))
    const v = deps.length === 0 ? 0 : Math.max(...deps.map(visit)) + 1
    level.set(id, v)
    return v
  }
  for (const n of nodes) visit(n.id)
  const byLevel = new Map()
  for (const n of nodes) {
    const l = level.get(n.id)
    if (!byLevel.has(l)) byLevel.set(l, [])
    byLevel.get(l).push(n.id)
  }
  return [...byLevel.entries()].sort((a, b) => a[0] - b[0]).map(([index, ids]) => ({ index, nodes: ids }))
}

/**
 * 重算：对比上一版，给出增删，不动已完成。
 * @param {{nodes:Array}} prev 上一版
 * @param {{nodes:Array}} next 新版
 * @returns {{version:number, added:string[], removed:string[]}}
 */
export function diffPlans (prev, next, prevVersion = 1) {
  const a = new Set((prev?.nodes ?? []).map(n => n.id))
  const b = new Set(next.nodes.map(n => n.id))
  return {
    version: prevVersion + 1,
    added: [...b].filter(id => !a.has(id)),
    removed: [...a].filter(id => !b.has(id)),
  }
}

/** 判定 ready 集：前置全完成的待办。 */
export function readySet (nodes, done = []) {
  const doneSet = new Set(done)
  return nodes.filter(n => !doneSet.has(n.id) && n.ready).map(n => n.id)
}
