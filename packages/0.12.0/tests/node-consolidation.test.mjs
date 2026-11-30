/**
 * 节点合并（34 → 14）的收口测试：结构、命名、旧编号折算、依赖边闭合。
 *
 * 四件事：
 *   ① 14 个节点、三段 3/4/7，节点编号与名字与 dict 一致；
 *   ② 名称是「动词＋对象」，不含内部缩写（FAB／UTM／bump）；guideline／preview 属 SOP 原话，允许；
 *   ③ 旧编号（如 3.12）经 `kol_guide` 折算到新编号，并在返回里带「（已合并到 X.Y）」；
 *   ④ 依赖边闭合：边的两端都在节点表里、depends_on 不悬空、硬边无环、从 1.1 都能走到。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { KOL_NODES, KOL_PHASES } from '../lib/kol-guide.js'
import { apply } from '../lib/index.js'

const DIR = fileURLToPath(new URL('../packs/kol/', import.meta.url))
const DICT = JSON.parse(readFileSync(DIR + 'dict.json', 'utf8')).capabilities
const EDGES = JSON.parse(readFileSync(DIR + 'edges.json', 'utf8')).edges
const SOP = JSON.parse(readFileSync(DIR + 'sop.json', 'utf8'))
const IDS = new Set(KOL_NODES.map(n => n.id))

/** 用假 ctx 注册全部工具，取 kol_guide。 */
function kolGuide () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { trace: 'off' })
  const t = got.find(x => x.name === 'kol_guide')
  assert.ok(t, 'kol_guide 没注册上')
  return t
}

test('14 个节点：三段 3/4/7，dict／sop／阶段图三处编号一致', () => {
  assert.equal(KOL_NODES.length, 14)
  assert.deepEqual(KOL_PHASES.map(p => KOL_NODES.filter(n => n.phase === p.id).length), [3, 4, 7])
  assert.deepEqual(KOL_NODES.map(n => n.id), DICT.map(c => c.id), '阶段图与 dict 的节点顺序一致')
  assert.deepEqual(Object.keys(SOP), DICT.map(c => c.id), 'sop 与 dict 的节点顺序一致')
  for (const c of DICT) {
    const node = KOL_NODES.find(n => n.id === c.id)
    assert.ok(node, `阶段图缺节点 ${c.id}`)
    assert.equal(node.name, c.name, `${c.id} 的名称与 dict 不一致`)
    assert.equal(SOP[c.id]['名称'], c.name, `${c.id} 的 SOP 名称与 dict 不一致`)
  }
})

test('名称：动词＋对象，不含内部缩写 FAB／UTM／bump', () => {
  // 只禁内部缩写；guideline / preview / KOL list 是 SOP 原话，业务同事日常在用。
  const banned = ['fab', 'utm', 'bump']
  for (const c of DICT) {
    const lower = c.name.toLowerCase()
    for (const word of banned) assert.ok(!lower.includes(word), `${c.id} 名称含「${word}」：${c.name}`)
    // KOL 是 SOP 原话里的说法（「KOL list 内部审核」），允许；其它连续大写仍禁。
    assert.ok(!/[A-Z]{2,}/.test(c.name.replace(/KOL/g, '')), `${c.id} 名称含英文缩写：${c.name}`)
  }
})

test('旧编号折算：3.12 折到 3.5 并在返回里带「（已合并到 3.5）」', async () => {
  const guide = kolGuide()
  const out = await guide.execute({ question: '红人下一步做什么', from: '3.12' }, {})
  assert.equal(out.ok, true)
  const notes = out.data['旧编号折算']
  assert.ok(Array.isArray(notes) && notes.length === 1, '旧编号必须出现在「旧编号折算」里')
  assert.equal(notes[0]['旧编号'], '3.12')
  assert.equal(notes[0]['新编号'], '3.5')
  assert.match(notes[0]['说明'], /已合并到 3\.5/)
  // 计划确实从新编号起，而不是从折不到的 3.12 掉回 1.1
  assert.equal(out.data['计划']['起点'], '3.5')
  assert.equal(out.data['下一节点']['id'], '3.5')

  // 新编号不受影响：不带旧编号时不出这个键
  const clean = await guide.execute({ question: '红人下一步做什么', from: '2.1' }, {})
  assert.equal('旧编号折算' in clean.data, false)
  assert.equal(clean.data['计划']['起点'], '2.1')
})

test('依赖边闭合：两端都在节点里、depends_on 不悬空、硬边无环、从 1.1 都走得到', () => {
  const hard = EDGES.filter(e => e.kind === 'hard')
  assert.ok(EDGES.length >= 16 && EDGES.length <= 18, `边数应落在 16–18，实际 ${EDGES.length}`)
  for (const e of EDGES) {
    assert.ok(IDS.has(e.from), `边 ${e.from}→${e.to} 的起点不存在`)
    assert.ok(IDS.has(e.to), `边 ${e.from}→${e.to} 的终点不存在`)
    assert.ok(typeof e.note === 'string' && e.note.trim().length > 5, `边 ${e.from}→${e.to} 没写清为什么依赖`)
    assert.ok(['hard', 'soft'].includes(e.kind), `边 ${e.from}→${e.to} 的 kind 非法`)
  }
  for (const c of DICT) {
    for (const d of c.depends_on ?? []) assert.ok(IDS.has(d), `${c.id} 依赖了不存在的节点 ${d}`)
  }

  // 硬边无环（拓扑排序走不通就是有环）
  const indeg = new Map([...IDS].map(id => [id, 0]))
  for (const e of hard) indeg.set(e.to, indeg.get(e.to) + 1)
  const queue = [...indeg].filter(([, n]) => n === 0).map(([id]) => id)
  const seen = new Set()
  while (queue.length) {
    const id = queue.pop()
    if (seen.has(id)) continue
    seen.add(id)
    for (const e of hard.filter(x => x.from === id)) {
      indeg.set(e.to, indeg.get(e.to) - 1)
      if (indeg.get(e.to) === 0) queue.push(e.to)
    }
  }
  assert.equal(seen.size, IDS.size, `硬边有环：只排出 ${seen.size}/${IDS.size} 个节点`)

  // 每个节点都要能从 1.1 沿硬边走到（没有孤岛）
  const reach = new Set(['1.1'])
  const stack = ['1.1']
  while (stack.length) {
    const id = stack.pop()
    for (const e of hard.filter(x => x.from === id)) {
      if (!reach.has(e.to)) { reach.add(e.to); stack.push(e.to) }
    }
  }
  const orphans = [...IDS].filter(id => !reach.has(id))
  assert.deepEqual(orphans, [], `这些节点从 1.1 走不到：${orphans.join('、')}`)
})
