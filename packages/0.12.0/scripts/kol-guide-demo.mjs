#!/usr/bin/env node
/**
 * 红人线引导引擎演示：不连网，用固定输入证明行为。
 * 跑法：node scripts/kol-guide-demo.mjs
 */
import { readFileSync } from 'node:fs'
import { nodesByPhase, ownershipStats, nodeOf } from '../lib/kol-guide/stage-map.js'
import { locate, plan, cpm, judgeCpm, budgetCheck, dailyTarget, writeIntent, gaps, failure } from '../lib/kol-guide/engine.js'
import { buildPlan, loadEdges } from '../lib/planner.js'

const S = ownershipStats()
console.log('阶段图：3 阶段 / 14 节点 →', `能闭环 ${S.bot} · 走 Daniel ${S.daniel} · 你亲自办 ${S.user} · 没有依据 ${S.gap}`)
for (const p of nodesByPhase()) console.log(`  ${p.name}：${p.nodes.length} 个节点`)

const ask = '如果我想给我的这个项目找红人，我要怎么做呢'
const hit = locate(ask)
console.log(`\n用户：「${ask}」`)
console.log(`定位：第 ${hit.phase} 阶段 · ${hit.id} ${hit.name}`)

const dict = JSON.parse(readFileSync(new URL('../packs/kol/dict.json', import.meta.url), 'utf8')).capabilities
const built = buildPlan({ goal: '2.4', dict, edges: loadEdges() })
console.log('\n分层计划：'); for (const l of built.layers) console.log(`  L${l.index}: ${l.nodes.join(' ')}`)
const p = plan('1.2', '2.4')
console.log(`\n这一轮计划（${p.length} 步）：`)
for (const step of p) console.log(`  ${step.id} ${step.name} [${step.own}]`)

console.log('\n预算对齐：')
const b = budgetCheck({ count: 20, budget: 20000, quote: 2000 })
console.log(`  ${b.note}；按 ${'20'} 条算，这个报价 ${b.fits ? '能覆盖' : '超了'}`)
for (const o of b.options) console.log(`  · ${o}`)

console.log('\n报价判断：')
const c = cpm(2000, 20000)
const j = judgeCpm(c.cpm, 'youtube')
console.log(`  CPM = 2000 ÷ 20000 × 1000 = ${c.cpm}；${j.advice}`)

console.log('\n每日发送量：')
console.log(`  ${dailyTarget(10, 0.1).note}：${dailyTarget(10, 0.1).daily} 封/天`)
console.log(`  ${dailyTarget(10, 0).note}`)

console.log('\n写库前变更清单：')
const w = writeIntent({ brand: 'Halliday', brandId: '3690002', listName: 'Halliday-KOL-11-13', count: 14, fields: ['频道', '订阅数', '国家', '档位', '邮箱'] })
console.log(`  目标：${w.target}｜品牌：${w.brand}｜人数：${w.count}`)
for (const s of w.willNotChange) console.log(`  · ${s}`)

console.log('\n缺口：', gaps().map(g => `${g.id} ${g.name}（${g.note}）`).join('；'))
console.log('失败提示样例：', failure('empty', { market: 'US', cond: 'US/CA/GB · 粉丝 1w–50w · 互动 ≥1.5%' }))
