/**
 * 节点 SOP 接入 · 单测（node:test；不联网、不写盘）
 *
 * 验收四件事：
 *   ① `packs/kol/sop.json` 是 14 键的扁平表，字段齐全，id 与字典完全一致、名称与字典一致；
 *   ② `lib/sop.js` 的 loadSop／getSop／briefOf 行为：精简版只带约定的六个字段，未知 id 返回 null；
 *   ③ `kol_guide` 返回里的 `下一节点详情`：首轮（默认起点 1.1）有内容，带 stage=刚开完 kickoff 时是 1.2；
 *   ④ `全景` 每段的 `节点` 清单：名字来自字典、一句话来自 SOP，两边都不另编。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadSop, getSop, briefOf, BRIEF_FIELDS } from '../lib/sop.js'
import { KOL_NODES } from '../lib/kol-guide.js'
import { panorama } from '../lib/mentor.js'
import { loadDict } from '../lib/router.js'
import { apply } from '../lib/index.js'

const SOP = JSON.parse(readFileSync(fileURLToPath(new URL('../packs/kol/sop.json', import.meta.url)), 'utf8'))
const DICT = loadDict()
const DICT_IDS = DICT.map(c => c.id)
const DICT_NAMES = new Map(DICT.map(c => [c.id, c.name]))

/** 每个节点都必须有的八项（模板／名称不是每个节点都有）。 */
const CORE_FIELDS = ['一句话', '为什么现在做', '怎么做', '产出', '谁做', '坑', '判断标准', '耗时']

/** 注册全部工具，取 kol_guide（假 ctx，不碰网络与本地状态库）。 */
function kolGuide () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { trace: 'off' })
  const t = got.find(x => x.name === 'kol_guide')
  assert.ok(t, 'kol_guide 没注册上')
  return t
}

test('sop.json：14 键，id 与字典完全一致（双向不多不少）', () => {
  const ids = Object.keys(SOP)
  assert.equal(ids.length, 14, `应有 14 个节点，实际 ${ids.length}`)
  assert.deepEqual([...ids].sort(), [...DICT_IDS].sort(), 'sop 的 id 集合必须与 dict 一致')
  assert.deepEqual(ids, DICT_IDS, 'sop.json 的键顺序与 dict 的节点顺序一致')
})

test('sop.json：字段齐全、类型正确、名称与字典一致', () => {
  for (const id of DICT_IDS) {
    const node = SOP[id]
    assert.ok(node && typeof node === 'object', `${id} 缺条目`)
    for (const f of CORE_FIELDS) {
      assert.ok(node[f] !== undefined && node[f] !== null && node[f] !== '', `${id} 缺「${f}」`)
    }
    assert.ok(Array.isArray(node['怎么做']) && node['怎么做'].length > 0, `${id} 怎么做 应是非空数组`)
    assert.ok(Array.isArray(node['坑']) && node['坑'].length > 0, `${id} 坑 应是非空数组`)
    for (const f of ['一句话', '为什么现在做', '产出', '谁做', '判断标准', '耗时']) {
      assert.equal(typeof node[f], 'string', `${id} ${f} 应是字符串`)
      assert.ok(node[f].trim().length > 0, `${id} ${f} 不能是空白`)
    }
    if (node['模板'] !== undefined) {
      assert.equal(typeof node['模板'], 'string', `${id} 模板 应是字符串`)
      assert.ok(node['模板'].trim().length > 0, `${id} 模板 不能是空白`)
    }
    // 名称：有就与字典一致；这里要求 14 个都有，免得 sop 与 dict 两套显示名
    assert.equal(node['名称'], DICT_NAMES.get(id), `${id} 名称应与 dict 一致`)
  }
})

test('sop.js：loadSop 返回 14 条；getSop 命中／未命中都按约定返回', () => {
  const all = loadSop()
  assert.equal(Object.keys(all).length, 14)
  assert.deepEqual(getSop('1.1'), SOP['1.1'])
  assert.equal(getSop('2.2')['名称'], '补资料并按门槛筛')
  assert.equal(getSop('9.9'), null)
  assert.equal(getSop(''), null)
  assert.equal(getSop(undefined), null)
})

test('sop.js：briefOf 只带精简六个字段（＋id），未知节点为 null', () => {
  assert.deepEqual([...BRIEF_FIELDS], ['一句话', '怎么做', '产出', '谁做', '坑', '判断标准'])
  const b = briefOf('3.7')
  assert.ok(b, '3.7 应该有精简版')
  assert.equal(b.id, '3.7')
  for (const f of BRIEF_FIELDS) {
    assert.ok(b[f] !== undefined && b[f] !== null && b[f] !== '', `briefOf 缺「${f}」`)
    assert.deepEqual(b[f], SOP['3.7'][f], `${f} 应与 sop.json 原文一致`)
  }
  // 精简版不该把长字段整段拖进来
  assert.ok(!('为什么现在做' in b))
  assert.ok(!('耗时' in b))
  assert.ok(!('模板' in b))
  // 返回的数组是副本，改它不污染缓存
  b['怎么做'].push('被测试改过')
  assert.notDeepEqual(loadSop()['3.7']['怎么做'], b['怎么做'])

  assert.equal(briefOf('9.9'), null)
  assert.equal(briefOf(''), null)
})

test('全景：每段的 节点 清单齐全，名字取字典、一句话取 SOP', () => {
  const p = panorama()
  const seen = []
  for (const phase of p) {
    assert.ok(Array.isArray(phase['节点']), `${phase.name} 缺 节点`)
    assert.equal(phase['节点'].length, phase.ids.length, `${phase.name} 节点数与 ids 对不上`)
    for (const n of phase['节点']) {
      seen.push(n.id)
      assert.equal(n.name, DICT_NAMES.get(n.id), `${n.id} 名字应取字典`)
      assert.equal(n['一句话'], SOP[n.id]['一句话'], `${n.id} 一句话应取 SOP`)
      assert.equal(typeof n['一句话'], 'string')
      assert.ok(n['一句话'].trim().length > 0)
    }
  }
  assert.equal(seen.length, 14, '三段加起来的节点数应为 14')
  assert.deepEqual([...seen].sort(), [...DICT_IDS].sort())
})

test('kol_guide 不带 stage：下一节点详情 有内容（默认起点 1.1）', async () => {
  const out = await kolGuide().execute(
    { question: '目前 Halliday 这个项目可能要开启红人的合作，所以我要做什么呢？' },
    {},
  )
  assert.equal(out.ok, true)
  const d = out.data
  assert.equal(d.下一节点.id, '1.1', '一句"要做点合作"默认落在起点 1.1')
  const detail = d['下一节点详情']
  assert.ok(detail, '首轮必须有 下一节点详情')
  assert.equal(detail.id, '1.1')
  for (const f of BRIEF_FIELDS) {
    assert.ok(detail[f] !== undefined && detail[f] !== null && detail[f] !== '', `下一节点详情 缺「${f}」`)
  }
  assert.deepEqual(detail['怎么做'], SOP['1.1']['怎么做'])
  // 既有字段一个不少
  for (const k of ['全景', '阶段选项', '调用提示', '识别到的阶段', '下一节点', '计划', '候选', '缺槽位', '判断来源', '归属统计', '缺口', '回答提示']) {
    assert.ok(k in d, `缺既有字段 ${k}`)
  }
})

test('kol_guide 带 stage=刚开完 kickoff：下一节点详情 是 1.2', async () => {
  const out = await kolGuide().execute({ question: '红人这块现在要做什么', stage: '刚开完 kickoff' }, {})
  assert.equal(out.ok, true)
  const d = out.data
  assert.equal(d.下一节点.id, '1.2')
  assert.equal(d.下一节点.name, '把 brief 拆成一页纸')
  assert.ok(d['下一节点详情'], '带 stage 时必须有 下一节点详情')
  assert.equal(d['下一节点详情'].id, '1.2')
  assert.equal(d['下一节点详情']['一句话'], SOP['1.2']['一句话'])
  assert.deepEqual(d['下一节点详情']['坑'], SOP['1.2']['坑'])
  // 计划仍然只从 1.2 起，1.1 不出现
  assert.ok(Array.isArray(d.计划.节点))
  assert.ok(d.计划.节点.some(n => n.id === '1.2'))
  assert.ok(!d.计划.节点.some(n => n.id === '1.1'))
})

test('dict 名称已改，且阶段图显示名与 dict 同步', () => {
  assert.equal(DICT_NAMES.get('2.2'), '补资料并按门槛筛')
  assert.equal(DICT_NAMES.get('2.3'), 'KOL list 内部审核')
  assert.equal(DICT_NAMES.get('2.4'), '写进 Daniel 名单')
  assert.equal(DICT_NAMES.get('3.4'), '合同与内部立项')
  // 代码里写死的显示名（KOL_NODES）不能落在旧名上，否则同一个返回里会出现两种叫法
  for (const id of DICT_IDS) {
    const node = KOL_NODES.find(n => n.id === id)
    assert.ok(node, `阶段图缺节点 ${id}`)
    assert.equal(node.name, DICT_NAMES.get(id), `${id} 的显示名与 dict 不一致`)
  }
})
