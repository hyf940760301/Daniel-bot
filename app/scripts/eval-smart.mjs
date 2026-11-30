#!/usr/bin/env node
/** 合流路由评测：L1 高置信不调模型，低置信才调；统计来源分布与指标。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const SVC = fileURLToPath(new URL('../../packages/0.12.0/lib/route-service.js', import.meta.url))
const { routeSmart } = await import(pathToFileURL(SVC).href)
const dir = fileURLToPath(new URL('../../eval/kol/', import.meta.url))
const set = process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : 'train'
const cases = readFileSync(join(dir, `${set}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse)
const rows = []; let t1 = 0; let t3 = 0; let oos = 0; const sources = {}
const queue = [...cases]
async function worker () {
  while (queue.length) {
    const c = queue.shift()
    const r = await routeSmart(c.utterance)
    sources[r.source] = (sources[r.source] ?? 0) + 1
    const hit1 = c.expect === null ? r.capabilityId === null : r.capabilityId === c.expect
    const hit3 = c.expect === null ? r.capabilityId === null : r.candidates.some(x => x.id === c.expect)
    if (hit1) t1++; if (hit3) t3++
    if (c.category === 'out_of_scope' && r.capabilityId !== null) oos++
    rows.push({ id: c.id, expect: c.expect, got: r.capabilityId, source: r.source, hit1, hit3 })
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
const n = cases.length
const pct = x => `${Math.round((x / n) * 1000) / 10}%`
const result = { total: n, top1: pct(t1), top3: pct(t3), outOfScopeHard: oos, sources, rows }
writeFileSync(join(dir, `smart-${set}.json`), JSON.stringify(result, null, 2) + '\n')
console.log(`合流路由（train，${n} 条）Top1 ${result.top1} · Top3 ${result.top3} · 无关硬答 ${oos} · 来源 ${JSON.stringify(sources)}`)
