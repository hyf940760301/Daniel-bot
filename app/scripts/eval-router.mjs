#!/usr/bin/env node
/** 新路由基线：用 0.12.0 的 router 跑训练集，给出 Top1/Top3/误路由/无关硬答。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const ROUTER = fileURLToPath(new URL('../../packages/0.12.0/lib/router.js', import.meta.url))
const { route, loadDict } = await import(pathToFileURL(ROUTER).href)
const dict = loadDict()
const dir = fileURLToPath(new URL('../../eval/kol/', import.meta.url))
const set = process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : 'train'
const cases = readFileSync(join(dir, `${set}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse)

const rows = []
for (const c of cases) {
  const r = route(c.utterance, dict)
  const top1 = c.expect === null ? r.capabilityId === null : r.capabilityId === c.expect
  const top3 = c.expect === null ? r.capabilityId === null : r.candidates.slice(0, 3).some(x => x.id === c.expect)
  const oos = c.category === 'out_of_scope'
  rows.push({ id: c.id, expect: c.expect, pred: r.capabilityId, top1, top3, oosHard: oos && r.capabilityId !== null })
}
const n = rows.length
const pct = (a, b) => b === 0 ? '—' : `${Math.round((a / b) * 1000) / 10}%`
const result = {
  set, total: n,
  top1: pct(rows.filter(r => r.top1).length, n),
  top3: pct(rows.filter(r => r.top3).length, n),
  outOfScopeHard: rows.filter(r => r.oosHard).length,
  failures: rows.filter(r => !r.top1).slice(0, 10),
}
writeFileSync(join(dir, `router-${set}.json`), JSON.stringify(result, null, 2) + '\n')
console.log(`新路由（${set}，${n} 条）Top1 ${result.top1} · Top3 ${result.top3} · 无关硬答 ${result.outOfScopeHard}`)
