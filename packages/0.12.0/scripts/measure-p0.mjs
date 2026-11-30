/**
 * P0 回答质量 · 证据采集（只读：不联网、不写业务落点、不改包内数据）
 *
 * 四段证据对应本票四件事（A-answer-quality 审计 P0-1…P0-4）：
 *   ① 「回答纪律」字数 —— 任一工具返回里的这条纪律必须 ≤80 字，且不含固定小标题；
 *   ② `daniel_brands_list` 返回体总字数 —— 用**真 `runDaniel` 路径 ＋ 假 CLI**（临时 python 入口）
 *      跑一次，避免"手拼 clean()"把结论做得太好看；同时给出 trace=off／summary 两个口径；
 *   ③ 6 条真实问句的「回答提示」分流表 —— 洞察类不得出现「哪一步」；
 *   ④ `kol_guide` 返回里业务判据字数占比 —— 宽口径（审计口径：下一节点详情＋判据）与
 *      严口径（只数带判断的子字段）各打一遍，前后可比。
 *
 * 跑法（仓库根或包内均可）：
 *   node scripts/measure-p0.mjs
 * 输出为纯文本，直接贴进回报。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

/** 审计实测用的 6 条问句（覆盖洞察 4 条＋红人链路 2 条） */
const QUESTIONS = [
  { q: '这品牌声量怎么样', kind: '洞察' },
  { q: 'Reddit 上怎么评价我们', kind: '洞察' },
  { q: '帮我看看这个红人的频道数据怎么样', kind: '红人' },
  { q: '这个报价贵不贵', kind: '洞察' },
  { q: '帮我找20个做智能眼镜测评的红人', kind: '红人' },
  { q: '最近竞品有什么动静', kind: '洞察' },
]

/** 判据字段（宽口径＝审计口径：整块「下一节点详情」＋「判据」） */
const CRITERIA_FIELDS = ['下一节点详情', '判据']
/** 严口径：下一节点详情里真正带判断的子字段（不含一句话/产出/谁做/耗时） */
const CRITERIA_SUBFIELDS = ['为什么现在做', '怎么做', '坑', '判断标准']

function registerTools (config = {}) {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { python: 'python3', timeoutMs: 20000, trace: 'off', ...config })
  return Object.fromEntries(got.map(t => [t.name, t]))
}

/** 假 CLI 入口：只回一份最小的品牌清单，让 brands_list 走真子进程路径 */
function withFakeCli () {
  const dir = mkdtempSync(join(tmpdir(), 'daniel-measure-'))
  const entry = join(dir, 'fake_daniel.py')
  writeFileSync(entry, [
    'import json, sys',
    'print(json.dumps({',
    '  "ok": True,',
    '  "data": {"count": 1, "indexBuiltAt": "2026-11-18T10:00:00Z",',
    '           "brands": [{"id": "3690002", "name": "Halliday", "workspaceName": "jack"}]}',
    '}))',
    '',
  ].join('\n'))
  return { dir, entry, dispose: () => rmSync(dir, { recursive: true, force: true }) }
}

const len = (v) => (typeof v === 'string' ? v.length : JSON.stringify(v === undefined ? null : v).length)
const sum = (o) => Object.values(o).reduce((n, v) => n + len(v), 0)

function line (s = '') { console.log(s) }

/* ── ① 回答纪律 + ② brands_list 体积 ─────────────────────── */
const fake = withFakeCli()
try {
  const tools = registerTools({ entry: fake.entry })
  const list = await tools.daniel_brands_list.execute({ workspace: 90002 }, {})
  const summaryText = JSON.stringify(list)
  line('① 「回答纪律」字数')
  line(`   任一工具返回（brands_list）：${len(list['回答纪律'])} 字`)
  line(`   内容：${list['回答纪律']}`)
  const hasTemplate = /下一步：|业务思路：|自我检讨：|- 模块名|单独一行/.test(String(list['回答纪律']))
  line(`   含固定格式指令：${hasTemplate ? '是（不合格）' : '否'}`)
  line()
  line('② brands_list 返回体总字数（真 runDaniel ＋ 假 CLI，1 个品牌）')
  line(`   trace=off（本脚本注册档位）：${summaryText.length} 字`)
  const withTrace = registerTools({ entry: fake.entry, trace: 'summary' })
  const sumOut = await withTrace.daniel_brands_list.execute({ workspace: 90002 }, {})
  line(`   trace=summary（运行时默认档）：${JSON.stringify(sumOut).length} 字`
    + `（其中 trace ${len(sumOut.trace)} 字）`)
  line()
} finally {
  fake.dispose()
}

/* ── ③ 6 问分流表 ────────────────────────────────────────── */
const tools = registerTools()
const guide = tools.kol_guide
line('③ 「回答提示」按问题类型分流（6 条问句）')
line('   问句｜类型｜能力建议｜含「哪一步」｜回答提示')
const FAMILY = { 'kol-chain': '红人', 'brand-insight': '洞察', mentions: '洞察', sov: '洞察', report: '洞察', pricing: '洞察', increment: '红人', write: '写' }
for (const { q, kind } of QUESTIONS) {
  const out = await guide.execute({ question: q, workspace: 90002 }, {})
  const d = out.data
  const ids = (d['能力建议'] || []).map(c => c.id)
  const family = ids.length ? (FAMILY[ids[0]] || '无') : '无'
  const hint = String(d['回答提示'] || '')
  line(`   ${q}｜${kind}/${family}｜${ids.join('+') || '（无命中）'}｜${hint.includes('哪一步') ? '是' : '否'}｜${hint}`)
}
line()

/* ── ④ kol_guide 判据占比 ───────────────────────────────── */
line('④ kol_guide 业务判据字数占比')
for (const { q } of [QUESTIONS[4], QUESTIONS[0]]) {
  const out = await guide.execute({ question: q, workspace: 90002 }, {})
  const d = out.data
  const total = sum(d)
  /* 宽口径：整块「下一节点详情」＋整块「判据」（与审计 §2.2 的算法一致，前后可比）
   * 严口径：「下一节点详情」只数带判断的子字段（不含一句话/产出/谁做），「判据」整块算 */
  let wide = 0
  let strict = 0
  for (const f of CRITERIA_FIELDS) if (d[f] !== undefined) wide += len(d[f])
  const detail = d['下一节点详情']
  if (detail && typeof detail === 'object') {
    for (const k of CRITERIA_SUBFIELDS) if (detail[k] !== undefined) strict += len(detail[k])
  } else if (detail !== undefined) strict += len(detail)
  if (d['判据'] !== undefined) strict += len(d['判据'])
  line(`   问句：${q}`)
  line(`     总字数（字段值合计）${total}｜宽口径判据 ${wide}（${(wide / total * 100).toFixed(1)}%）｜严口径判据 ${strict}（${(strict / total * 100).toFixed(1)}%）`)
  line(`     字段：${Object.keys(d).map(k => `${k}=${len(d[k])}`).join('、')}`)
}
