#!/usr/bin/env node
/**
 * 路由基线跑分：用现有 kol-guide 的 locateNode 跑评测集，给出改造前的数字。
 *
 * 为什么要它：没有基线，六周后无法证明"变准了"。
 * 当前实现只返回**单一答案**，所以 Top3 与 Top1 相同——这不是 bug，是现状；
 * 输出里会明确写出来，避免误读。
 *
 * 用法：node daniel-bot/app/scripts/eval-baseline.mjs [--set train|holdout] [--out path]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const GUARD = fileURLToPath(new URL('../../packages/0.11.0/lib/kol-guide.js', import.meta.url))
const { locateNode } = await import(pathToFileURL(GUARD).href)

const args = process.argv.slice(2)
const si = args.indexOf('--set')
const set = si >= 0 ? args[si + 1] : 'train'
const oi = args.indexOf('--out')
const dir = fileURLToPath(new URL('../../eval/kol/', import.meta.url))
const file = join(dir, `${set}.jsonl`)
const out = oi >= 0 ? args[oi + 1] : join(dir, `baseline-${set}.json`)

if (!existsSync(file)) {
  console.error(`找不到评测集：${file}`)
  process.exit(2)
}

const cases = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
const rows = []
for (const c of cases) {
  const hit = locateNode(c.utterance)
  const pred = hit ? hit.id : null
  const top1 = c.expect === null ? pred === null : pred === c.expect
  const acceptable = top1 || (c.alt && pred === c.alt)
  const oos = c.category === 'out_of_scope'
  rows.push({ id: c.id, category: c.category, expect: c.expect, pred, top1, acceptable, oosHardAnswer: oos && pred !== null })
}

const n = rows.length
const pct = (a, b) => b === 0 ? '—' : `${Math.round((a / b) * 1000) / 10}%`
const byCat = {}
for (const r of rows) {
  byCat[r.category] ??= { n: 0, hit: 0 }
  byCat[r.category].n += 1
  if (r.acceptable) byCat[r.category].hit += 1
}
const result = {
  set, total: n,
  top1: pct(rows.filter(r => r.top1).length, n),
  acceptable: pct(rows.filter(r => r.acceptable).length, n),
  outOfScopeHardAnswer: rows.filter(r => r.oosHardAnswer).length,
  byCategory: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, `${v.hit}/${v.n}`])),
  note: '当前实现只返回单一答案，Top3 与 Top1 相同；本表不含 Top3。',
  failures: rows.filter(r => !r.acceptable).map(r => ({ id: r.id, cat: r.category, expect: r.expect, pred: r.pred })),
}
writeFileSync(out, JSON.stringify(result, null, 2) + '\n')
console.log(`基线跑分（${set}，${n} 条）`)
console.log(`  Top1 命中：${result.top1}`)
console.log(`  含 alt 的可接受率：${result.acceptable}`)
console.log(`  无关问题被硬答：${result.outOfScopeHardAnswer} 条`)
console.log(`  分类：${JSON.stringify(result.byCategory)}`)
console.log(`  失败前 8：${JSON.stringify(result.failures.slice(0, 8))}`)
console.log(`  明细：${out}`)
