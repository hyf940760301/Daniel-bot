/**
 * 能力层：对外承诺"能做什么"，一条一个能力。
 *
 * **真源在运行时**：路由用的 `lib/capability-router.js`（8 个能力族）才是实际执行依据；
 * 本文件只做两件事——给它补上面向模型的意图/反例/前置，并把"知识型能力"（黑名单）并进来。
 * 这样提示词与运行时看的是同一批 id，不会出现"两边各一套"。
 */

import { CAPABILITIES as FAMILIES } from '../capability-router.js'

/** 每个运行时能力族补的说明（缺一条测试会红）。 */
const FAMILY_NOTES = {
  'kol-chain': {
    intent: '围绕红人合作的全链路：找人、筛人、报价、建联、复盘、路径规划',
    output: '名单 / 判断 / 动作建议',
    anti: ['问"这个品牌声量多少"→ sov', '问"能不能帮我发邮件"→ 写操作'],
    preconditions: ['已登录 Daniel'],
  },
  'brand-insight': {
    intent: '看品牌与竞品在市场上的表现、口碑、讨论热度',
    output: '趋势 / 结论 / 图表',
    anti: ['问"有哪些品牌"→ 品牌与工作区', '问"红人报价"→ 红人链路'],
    preconditions: ['已登录 Daniel', '有品牌'],
  },
  mentions: {
    intent: '看某个品牌/关键词被谁提到、在哪提到、说了什么',
    output: '提及清单 / 原声摘录',
    anti: ['问"份额占比"→ sov', '问"红人档案"→ 红人链路'],
    preconditions: ['已登录 Daniel'],
  },
  sov: {
    intent: '算本品与其已登记竞品集的声量/曝光份额（一次出齐）',
    output: '份额表格：本品 + 全部登记竞品，按市场给占比、播放、视频数',
    anti: [
      '问"某个竞品单独表现"→ mentions（可以只切竞品列表）',
      '问"大家都在说什么"→ mentions',
      '问"这周有什么新动静"→ increment',
    ],
    preconditions: ['已登录 Daniel', '有品牌', '该品牌已登记竞品集与品类关键词'],
  },
  increment: {
    intent: '看增量与新号：最近新增的提及、新出现的账号、竞品最新动作',
    output: '增量清单 / 新号列表',
    anti: ['问"总体份额"→ sov'],
    preconditions: ['已登录 Daniel'],
  },
  pricing: {
    intent: '看红人或竞品的报价与价格带，判断价格是否合理',
    output: '报价清单 / 判断',
    anti: ['问"合同条款"→ 合同法务', '问"这个人数据如何"→ 红人链路'],
    preconditions: ['已登录 Daniel'],
  },
  report: {
    intent: '把一段时间的数据整理成可汇报的报告/周报',
    output: '报告结构 + 数据',
    anti: ['问单个数字 → 对应取数能力'],
    preconditions: ['已登录 Daniel'],
  },
  write: {
    intent: '任何会改数据或发出去的动作：先出计划，人确认后才执行',
    output: '计划（影响范围/对象）→ 确认 → 执行结果',
    anti: ['只读查询 → 对应读能力'],
    preconditions: ['已登录 Daniel', '用户明确同意'],
  },
}

/** 知识型能力（不依赖 Daniel 接口，只靠内置资料）。 */
const KNOWLEDGE_CAPABILITIES = [
  {
    id: 'kol-blacklist',
    name: '红人合作黑名单',
    kind: 'knowledge',
    weight: 1.5,
    intent: '识别有历史合作风险的红人，并在相关任务里提前提醒',
    output: '名单 + 每个人的风险原因与历史项目',
    anti: ['问"这个红人数据怎么样"→ 红人链路', '问"这个人报价多少"→ pricing'],
    preconditions: [],
    knowledge: ['kol-blacklist'],
    tools: [],
    signals: ['黑名单', '风险红人', '有风险', '踩雷', '踩过雷', '坑过', '翻车', '拖稿', '欠稿', '失联', '不回信息', '合作不愉快', '避雷', '靠不靠谱'],
    summary: '内置资料，直接答；任务里命中候选就提醒。',
  },
]

/**
 * 运行时能力族 → 面向模型的能力描述。
 * @returns {object[]}
 */
function fromFamilies () {
  const missing = []
  const list = (FAMILIES ?? []).map((family) => {
    const notes = FAMILY_NOTES[family.id]
    if (notes === undefined) missing.push(family.id)
    return {
      id: family.id,
      name: family.族名,
      kind: 'tool',
      intent: notes?.intent ?? '',
      output: notes?.output ?? '',
      anti: notes?.anti ?? [],
      preconditions: notes?.preconditions ?? [],
      knowledge: [],
      tools: [],
      signals: family.触发词 ?? [],
      summary: notes?.intent ?? '',
    }
  })
  if (missing.length > 0) console.log(`[daniel] 能力族缺少说明：${missing.join(', ')}`)
  return list
}

/** @type {object[]} */
export const CAPABILITIES = Object.freeze([...fromFamilies(), ...KNOWLEDGE_CAPABILITIES])

/**
 * 校验能力登记。
 * @param {object[]} [list]
 * @returns {string[]}
 */
export function validateCapabilities (list = CAPABILITIES) {
  const problems = []
  const ids = new Set()
  for (const capability of list) {
    if (!capability.id) { problems.push('缺少 id'); continue }
    if (ids.has(capability.id)) problems.push(`id 重复：${capability.id}`)
    ids.add(capability.id)
    if (!['knowledge', 'tool', 'mixed'].includes(capability.kind)) problems.push(`${capability.id} 的 kind 非法`)
    if (!Array.isArray(capability.signals) || capability.signals.length === 0) problems.push(`${capability.id} 缺少触发信号`)
    if (!Array.isArray(capability.anti) || capability.anti.length === 0) problems.push(`${capability.id} 缺少反例`)
    if (typeof capability.intent !== 'string' || capability.intent === '') problems.push(`${capability.id} 缺少意图`)
    if (typeof capability.output !== 'string' || capability.output === '') problems.push(`${capability.id} 缺少产出描述`)
    if (!Array.isArray(capability.preconditions)) problems.push(`${capability.id} 的 preconditions 必须是数组`)
  }
  return problems
}

/**
 * 生成能力目录提示段。
 * @returns {string[]}
 */
export function capabilityCatalogLines () {
  const lines = [
    '【能力目录】按用户真正想要的结果选能力；拿不准就问，不要猜。',
    '【通用原则】① 依据只来自提示里的资料或 Daniel 接口；两者都没有就说没有，不要四处搜索。',
    '② 读能力直接跑；写操作先给计划、等人确认。③ 数字不编：取不到就说取不到，不给估计值。',
    '④ 数据表现不等于历史评价：频道数据只能说明表现，不能推出"合作过有问题"。',
    '⑤ 说法用标准词：不用内部代号，也不自造词（如"松法""宽法"）。',
    'SOV 口径：**一次就是本品 + 该品牌已登记的全部竞品**。不要为竞品单独建品牌、不要按"每家单独跑"绕路、也不要因为"要对比 5 个品牌"就判定为跨品牌或权限问题。',
    '依据只能来自：本提示给出的资料，或 Daniel 接口取到的数据；两者都没有就说没有。',
  ]
  for (const capability of CAPABILITIES) {
    lines.push(`· ${capability.name}：${capability.intent}｜产出：${capability.output}`)
    lines.push(`  不是它：${capability.anti.join('；')}`)
    if (capability.preconditions.length > 0) lines.push(`  前置：${capability.preconditions.join('、')}`)
  }
  return lines
}

/**
 * 注册能力目录。
 * @param {object} ctx
 * @returns {boolean}
 */
export function registerCapabilityCatalog (ctx) {
  try {
    const problems = validateCapabilities()
    if (problems.length > 0) {
      console.log(`[daniel] capability catalog invalid: ${problems.join('; ')}`)
      return false
    }
    const sp = ctx && ctx.systemPrompt
    if (!sp || typeof sp.section !== 'function') {
      console.log('[daniel] capability catalog 未注册：宿主没有提供 systemPrompt.section')
      return false
    }
    const lines = capabilityCatalogLines()
    sp.section({ name: 'daniel:capabilities', order: 30, text: lines })
    if (process.env['DANIEL_DEBUG_PROMPT'] === '1') {
      console.log(`[daniel] capability catalog: ${String(lines.length)} lines`)
    }
    return true
  } catch (error) {
    console.log(`[daniel] capability catalog 注册失败: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
