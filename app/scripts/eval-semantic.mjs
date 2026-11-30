#!/usr/bin/env node
/** L2 语义路由评测：调模型在 34 候选里选，算 Top1/Top3/无关硬答。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const ROUTER = fileURLToPath(new URL('../../packages/0.12.0/lib/router.js', import.meta.url))
const SEM = fileURLToPath(new URL('../../packages/0.12.0/lib/semantic.js', import.meta.url))
const { loadDict } = await import(pathToFileURL(ROUTER).href)
const { semanticRoute, semanticReady } = await import(pathToFileURL(SEM).href)

if (!semanticReady()) {
  console.error('缺少模型凭据：export DEEPSEEK_API_KEY=... 后再跑')
  process.exit(2)
}
const dict = loadDict()
const dir = fileURLToPath(new URL('../../eval/kol/', import.meta.url))
const set = process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : 'train'
const limit = process.argv.includes('--limit') ? Number(process.argv[process.argv.indexOf('--limit') + 1]) : Infinity
const cases = readFileSync(join(dir, `${set}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse).slice(0, limit)

let t1 = 0; let t3 = 0; let oos = 0; let err = 0
const rows = []
const queue = [...cases]
async function worker () {
  while (queue.length) {
    const c = queue.shift()
    try {
      const r = await semanticRoute(c.utterance, dict)
      const hit1 = c.expect === null ? r.ids.length === 0 : r.ids[0] === c.expect
      const hit3 = c.expect === null ? r.ids.length === 0 : r.ids.includes(c.expect)
      if (hit1) t1++
      if (hit3) t3++
      if (c.category === 'out_of_scope' && r.ids.length > 0) oos++
      rows.push({ id: c.id, expect: c.expect, ids: r.ids, reason: r.reason, hit1, hit3 })
    } catch (e) { err++; rows.push({ id: c.id, error: String(e.message).slice(0, 120) }) }
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
const n = cases.length
const pct = x => `${Math.round((x / n) * 1000) / 10}%`
const result = { set, total: n, top1: pct(t1), top3: pct(t3), outOfScopeHard: oos, errors: err, rows }
writeFileSync(join(dir, `semantic-${set}.json`), JSON.stringify(result, null, 2) + '\n')
console.log(`语义路由（${set}，${n} 条）Top1 ${result.top1} · Top3 ${result.top3} · 无关硬答 ${oos} · 失败 ${err}`)
