#!/usr/bin/env node
/** 数据包校验：字段齐、正例≥6、反例≥3、槽位有来源、边指向真实节点。 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const dir = fileURLToPath(new URL('../packs/kol/', import.meta.url))
const dict = JSON.parse(readFileSync(dir + 'dict.json', 'utf8'))
const edges = JSON.parse(readFileSync(dir + 'edges.json', 'utf8'))
const errors = []
const ALL_NODES = (await import('../lib/kol-guide.js')).KOL_NODES.map(n => n.id)
const ids = new Set([...ALL_NODES, ...dict.capabilities.map(c => c.id)])
for (const c of dict.capabilities) {
  if (!c.id || !c.name || !c.owner) errors.push(`${c.id ?? '?'} 缺 id/name/owner`)
  if (!['bot', 'daniel', 'user', 'external', 'gap'].includes(c.owner)) errors.push(`${c.id} owner 非法：${c.owner}`)
  if ((c.intents ?? []).length < 6) errors.push(`${c.id} 正例不足 6 条`)
  if ((c.negatives ?? []).length < 3) errors.push(`${c.id} 反例不足 3 条`)
  for (const [k, v] of Object.entries(c.slots ?? {})) {
    if (!v.source) errors.push(`${c.id} 槽位 ${k} 没写来源`)
  }
  for (const d of c.depends_on ?? []) if (!ids.has(d)) errors.push(`${c.id} 依赖了不存在的节点 ${d}`)
}
for (const e of edges.edges) {
  if (!ids.has(e.from) || !ids.has(e.to)) errors.push(`边 ${e.from}→${e.to} 指向不存在的节点`)
  if (!['hard', 'soft'].includes(e.kind)) errors.push(`边 ${e.from}→${e.to} kind 非法`)
}
if (errors.length) { console.error('校验失败：'); for (const e of errors) console.error(' -', e); process.exit(1) }
console.log(`校验通过：${dict.capabilities.length} 个能力、${edges.edges.length} 条边`)
