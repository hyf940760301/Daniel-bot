#!/usr/bin/env node
/**
 * 方案闸（S-GATE）检查器。
 *
 * 为什么要有它：2026-11-17 之前方案没过闸就进代码，看板 UI 被推翻 4 次。
 * 本脚本只做能机器判的事——必答节是否齐、是否带反方意见、是否写了不做什么。
 * 判不了的（判断质量）仍由独立评审做。
 *
 * 用法：node daniel-bot/app/scripts/check-design-gate.mjs <design.md>
 * 退出码：0 通过；1 缺项；2 参数错。
 */
import { readFileSync, existsSync } from 'node:fs'

const args = process.argv.slice(2)
const file = args.find(a => !a.startsWith('--'))
const typeArg = args.find(a => a.startsWith('--type='))
const type = typeArg ? typeArg.split('=')[1] : 'design'
if (!file) {
  console.error('用法：check-design-gate.mjs <design.md>')
  process.exit(2)
}
if (!existsSync(file)) {
  console.error(`找不到文件：${file}`)
  process.exit(2)
}

const text = readFileSync(file, 'utf8')

/** 根因类产物的必答项（R-GATE）：只要求把因果链和证据说清，不要求视觉规范。 */
const ROOT_CAUSE_GATES = [
  { id: 'R1', name: '症状可核', items: [
    { key: '症状清单', test: /症状|现象/ },
    { key: '可复现/可验证', test: /截图|可验证|怎么核|复现/ },
  ]},
  { id: 'R2', name: '因果链', items: [
    { key: '多层追问', test: /追问|为什么|五层|根因/ },
    { key: '根因明确', test: /根因/ },
  ]},
  { id: 'R3', name: '证据与假设分离', items: [
    { key: '证据表', test: /证据/ },
    { key: '未验证假设', test: /假设|未验证/ },
  ]},
  { id: 'R4', name: '结论可执行', items: [
    { key: '改变了什么做法', test: /改变|现在|原来/ },
    { key: '结论', test: /结论/ },
  ]},
]

/** 方案论证类（--type=solution）：要求候选、决策、覆盖、顺序、风险、反方。 */
const SOLUTION_GATES = [
  { id: 'A1', name: '问题对应', items: [
    { key: '问题与根因映射', test: /根因|对应/ },
    { key: '判据', test: /判据|怎么算解决|验证/ },
  ]},
  { id: 'A2', name: '候选与决策', items: [
    { key: '多个候选', test: /候选/ },
    { key: '决策与理由', test: /决策|选|理由/ },
    { key: '改判条件', test: /改判|改变|失效条件/ },
  ]},
  { id: 'A3', name: '可行性与风险', items: [
    { key: '量化论证', test: /像素|预算|容量|体积|成本|计算/ },
    { key: '风险与回滚', test: /风险|回滚/ },
  ]},
  { id: 'A4', name: '实施与验收', items: [
    { key: '顺序', test: /顺序|串行|先.*再/ },
    { key: '验收', test: /验收|门禁|检查/ },
  ]},
]

/** 复盘类（--type=postmortem）：时间线、红线、行为根因、可检验措施、失效条件。 */
const POSTMORTEM_GATES = [
  { id: 'M1', name: '事实', items: [
    { key: '时间线', test: /时间线|时间/ },
    { key: '可核证据', test: /证据|可核|截图/ },
  ]},
  { id: 'M2', name: '红线', items: [
    { key: '红线清单', test: /红线/ },
    { key: '逐条认错', test: /表现|认|后果/ },
  ]},
  { id: 'M3', name: '行为根因', items: [
    { key: '行为层归因', test: /行为|动机|为什么/ },
    { key: '不推给机制', test: /不推给|不是工具|行为问题/ },
  ]},
  { id: 'M4', name: '防复发', items: [
    { key: '措施可检验', test: /怎么检验|检验|可被检验/ },
    { key: '失效条件', test: /失效|如果.*仍然/ },
  ]},
]

/** 需求台账（--type=register）：编号、状态、缺口、隐性要求、怎么用。 */
const REGISTER_GATES = [
  { id: 'T1', name: '逐条编号', items: [
    { key: '编号覆盖', test: /R\d\d/ },
    { key: '状态标记', test: /✅|🟡|❌/ },
  ]},
  { id: 'T2', name: '覆盖判定', items: [
    { key: '落在哪', test: /落在哪|落在/ },
    { key: '缺口单列', test: /缺口/ },
  ]},
  { id: 'T3', name: '隐性要求', items: [
    { key: '我的判断待确认', test: /隐性要求|我的理解/ },
  ]},
  { id: 'T4', name: '使用规则', items: [
    { key: '怎么用', test: /怎么用|交付前/ },
  ]},
]

/** 设计理念（--type=philosophy）：定位、用户、感觉、手段、不做、检验。 */
const PHILOSOPHY_GATES = [
  { id: 'P1', name: '定位', items: [
    { key: '是什么/不是什么', test: /不是|是什么/ },
    { key: '用户画像与状态', test: /用户|画像|状态/ },
  ]},
  { id: 'P2', name: '主张', items: [
    { key: '要给人什么感觉', test: /感觉|可信|清楚|克制/ },
    { key: '靠什么手段', test: /手段|做法/ },
  ]},
  { id: 'P3', name: '边界', items: [
    { key: '明确不做', test: /不做/ },
    { key: '与通用应用区别', test: /区别|独立应用/ },
  ]},
  { id: 'P4', name: '可检验', items: [
    { key: '怎么被检验', test: /检验|判定/ },
  ]},
]

/** 冻结记录（--type=freeze）：版本/hash、判据、残留处置、范围、验收方式。 */
const FREEZE_GATES = [
  { id: 'Z1', name: '冻结要素', items: [
    { key: '版本与 hash', test: /sha256|hash|版本/ },
    { key: '评审结论', test: /评审|结论/ },
    { key: '变更政策', test: /变更政策|冻结后/ },
  ]},
  { id: 'Z2', name: '判据', items: [
    { key: '可测判据表', test: /判据/ },
    { key: '阈值', test: /阈值|≥|≤/ },
  ]},
  { id: 'Z3', name: '残留处置', items: [
    { key: '残留逐条', test: /残留|F\d/ },
    { key: '缺口单列', test: /缺口|未做|不在本次/ },
  ]},
  { id: 'Z4', name: '范围与验收', items: [
    { key: '交付范围', test: /范围/ },
    { key: '验收方式', test: /验收/ },
  ]},
]

/** 每一关：必答节的判定方式（命中任一正则即算有）。 */
const GATES = [
  {
    id: 'S0',
    name: '问题定义',
    items: [
      { key: '用户原话', test: /用户原话|原话|用户说/ },
      { key: '现象与根因', test: /根因|诊断|为什么/ },
      { key: '不做什么', test: /不做什么|不在这次范围|非目标|不解决/ },
    ],
  },
  {
    id: 'S1',
    name: '信息架构',
    items: [
      { key: '用户三问', test: /3 秒|三个问题|我在哪|要回答/ },
      { key: '信息分层', test: /一级|分层|层级/ },
      { key: '与现有界面关系', test: /新增|替换|删除|与现有/ },
    ],
  },
  {
    id: 'S2',
    name: '数据契约',
    items: [
      { key: '字段与来源', test: /字段|来源|数据从哪来/ },
      { key: '传输链', test: /传到|链路|通道|客户端/ },
      { key: '空态与异常', test: /空态|异常|降级|断了/ },
    ],
  },
  {
    id: 'S3',
    name: '交互与状态',
    items: [
      { key: '状态变化', test: /状态|动作|交互/ },
      { key: '键盘与焦点', test: /键盘|Esc|焦点|Tab/ },
      { key: '失败处理', test: /失败|出错|加载/ },
    ],
  },
  {
    id: 'S4',
    name: '视觉规范',
    items: [
      { key: 'token', test: /token|--kol-|字号|间距/ },
      { key: '层级手段', test: /层级手段|靠什么区分|字重|留白/ },
      { key: '可读性', test: /行宽|行高|对比度/ },
    ],
  },
  {
    id: 'S5',
    name: '验收映射',
    items: [
      { key: '验收场景', test: /验收|场景|逐轮/ },
      { key: '自动化覆盖', test: /检查覆盖|自动化|脚本|门禁/ },
      { key: '反方意见', test: /反方|反对意见|会改变|失效条件/ },
    ],
  },
]

const { resolve: resolvePath } = await import('node:path')
const ROOTS = ['daniel-bot/packages/0.12.0', 'daniel-bot/app', '/Users/huyifan/Desktop/DeepSeek Harness/build/vnext/packages/client/ui-capability-map']
// 只检查"已存在"的引用；标了（新建/待建）的跳过——计划中的文件允许先写进验收映射
const cited = [...text.matchAll(/([\w./-]*(?:tests?\/[\w.-]+\.(?:spec|test)\.(?:tsx?|mjs|js)))`?(（(?:新建|待建)[^）]*）)?/g)]
  .filter(m => !m[2])
  .map(m => m[1])
const missing = [...new Set(cited)].filter(rel => !ROOTS.some(root => existsSync(resolvePath(root, rel)) || existsSync(resolvePath(root, rel.replace(/^tests\//, '')))))

const rows = []
let failed = 0

const ACTIVE = type === 'rootcause' ? ROOT_CAUSE_GATES : type === 'solution' ? SOLUTION_GATES : type === 'postmortem' ? POSTMORTEM_GATES : type === 'register' ? REGISTER_GATES : type === 'philosophy' ? PHILOSOPHY_GATES : type === 'freeze' ? FREEZE_GATES : GATES
for (const gate of ACTIVE) {
  for (const item of gate.items) {
    const ok = item.test.test(text)
    if (!ok) failed += 1
    rows.push({ gate: gate.id, name: gate.name, key: item.key, ok })
  }
}

// 反方意见至少 2 条：数一下"反方"小节里的条目符号
const reverse = ['rootcause','solution','postmortem','register','philosophy','freeze'].includes(type) ? null : text.match(/\n##[^#\n]*反方[\s\S]*?(?=\n##(?!#)|$)/)
const reverseCount = reverse ? (reverse[0].match(/^###\s+/gm) ?? []).length : 0
const reverseOk = ['rootcause','solution','postmortem','register','philosophy','freeze'].includes(type) ? true : reverseCount >= 2

console.log(`方案闸检查：${file}`)
console.log('')
for (const r of rows) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.gate} ${r.name} · ${r.key}`)
}
console.log('')
// 论证类额外要求写清"为什么不是别的方案"
if (type === 'solution') {
  const alt = /为什么不是|排除|不选|候选 [A-Z甲]/.test(text)
  console.log(`${alt ? 'PASS' : 'FAIL'} A2 写清为什么不是别的方案`)
  if (!alt) failed += 1
}

if (type === 'postmortem') {
  const assume = /##[^#\n]*(失效|风险|假设)/.test(text)
  console.log(`${assume ? 'PASS' : 'FAIL'} M4 写了失效条件或未验证假设`)
  if (!assume) failed += 1
}

if (type === 'rootcause') {
  // 根因类不要求反方小节，但要求把未验证假设单列
  const assume = /##[^#\n]*假设/.test(text)
  console.log(`${assume ? 'PASS' : 'FAIL'} R3 未验证假设单列`)
  if (!assume) failed += 1
} else if (!['solution','postmortem','register','philosophy','freeze'].includes(type) && !reverse) {
  console.log('FAIL S5 反方意见 · 没有「反方意见」小节')
} else if (!reverseOk) {
  console.log(`FAIL S5 反方意见 · 只有 ${reverseCount} 条，至少 2 条`)
} else {
  console.log(`PASS S5 反方意见 · ${reverseCount} 条`)
}

if (type === 'design') {
  if (missing.length === 0) {
    console.log(`PASS S5 引用的测试文件都存在 · ${new Set(cited).size} 个`)
  } else {
    console.log(`FAIL S5 引用了不存在的测试文件：${missing.join('、')}`)
    failed += missing.length
  }
}

const failedTotal = failed + (reverseOk ? 0 : 1)
console.log('')
const label = type === 'rootcause' ? '根因闸' : type === 'solution' ? '论证闸' : type === 'postmortem' ? '复盘闸' : type === 'register' ? '台账闸' : type === 'philosophy' ? '理念闸' : type === 'freeze' ? '冻结闸' : '方案闸'
console.log(failedTotal === 0 ? `RESULT: PASS ${label}` : `RESULT: FAIL ${label} · 缺 ${failedTotal} 项，补完再审`)
process.exit(failedTotal === 0 ? 0 : 1)
