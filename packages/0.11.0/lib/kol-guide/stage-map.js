/**
 * 红人线阶段图：3 阶段 34 个节点。
 *
 * 为什么单独一个文件：引导、状态、文案都依赖这张表；把它抽出来，改结构只改这里。
 * 归属只有三种：bot（Bot 能完整产出）、handoff（Bot 给做法，动作在外部）、gap（没有依据）。
 */

/** @typedef {'bot'|'handoff'|'gap'} Ownership */

/**
 * @typedef {object} Node
 * @property {string} id      节点编码，如 2.4
 * @property {string} phase   所属阶段编号 1|2|3
 * @property {string} name    节点名
 * @property {Ownership} own  归属
 * @property {string} [note]  需要注意的一句话
 */

/** 阶段定义。 */
export const PHASES = [
  { id: '1', name: '搜索前准备', hint: '动手找之前，先把产品、目标、词表定下来' },
  { id: '2', name: '找红人', hint: '检索、富化、筛选、交付、落库' },
  { id: '3', name: '红人建联', hint: '从第一封信到复盘入库' },
]

/** @type {Node[]} */
export const NODES = [
  { id: '1.1', phase: '1', name: 'Kickoff 会', own: 'handoff', note: '产出在会议里，不在 Bot 里' },
  { id: '1.2', phase: '1', name: '拆产品信息', own: 'bot' },
  { id: '1.3', phase: '1', name: 'FAB 轻量版', own: 'bot' },
  { id: '1.4', phase: '1', name: '定目标与预算', own: 'bot' },
  { id: '1.5', phase: '1', name: '定检索策略', own: 'bot' },
  { id: '1.6', phase: '1', name: '确认渠道范围', own: 'gap', note: 'TT / Ins 接不进来' },

  { id: '2.1', phase: '2', name: '深度检索', own: 'bot' },
  { id: '2.2', phase: '2', name: '开放扩圈', own: 'bot' },
  { id: '2.3', phase: '2', name: '富化', own: 'bot' },
  { id: '2.4', phase: '2', name: '门槛筛选', own: 'bot' },
  { id: '2.5', phase: '2', name: '去重', own: 'bot' },
  { id: '2.6', phase: '2', name: '名单交付', own: 'bot' },
  { id: '2.7', phase: '2', name: '落库 Daniel', own: 'bot' },
  { id: '2.8', phase: '2', name: '内审', own: 'handoff', note: 'leader 自己审，Bot 只准备材料' },
  { id: '2.9', phase: '2', name: '邮箱有效性', own: 'bot' },

  { id: '3.1', phase: '3', name: '写首封', own: 'bot' },
  { id: '3.2', phase: '3', name: '批量发送', own: 'handoff', note: '在 Nox 或邮箱里发，Bot 不代发' },
  { id: '3.3', phase: '3', name: '跟进 bump', own: 'bot' },
  { id: '3.4', phase: '3', name: '回信处理', own: 'bot' },
  { id: '3.5', phase: '3', name: '报价判断', own: 'bot' },
  { id: '3.6', phase: '3', name: '条款确认', own: 'bot' },
  { id: '3.7', phase: '3', name: '砍价', own: 'bot' },
  { id: '3.8', phase: '3', name: 'CRM 提报', own: 'handoff', note: '去 CRM 提交，Bot 给清单' },
  { id: '3.9', phase: '3', name: '出合同', own: 'bot' },
  { id: '3.10', phase: '3', name: '合同签署', own: 'handoff', note: '找负责人签名' },
  { id: '3.11', phase: '3', name: '寄样', own: 'handoff', note: '仓库发货，Bot 记单号' },
  { id: '3.12', phase: '3', name: 'guideline', own: 'bot' },
  { id: '3.13', phase: '3', name: '样机问题', own: 'handoff', note: '技术同学答复，24 小时内' },
  { id: '3.14', phase: '3', name: 'preview 审核', own: 'bot' },
  { id: '3.15', phase: '3', name: 'UTM / 短链', own: 'handoff', note: '在 Nox 短链管理里建' },
  { id: '3.16', phase: '3', name: '发布跟进', own: 'handoff', note: '网红发布，Bot 提醒' },
  { id: '3.17', phase: '3', name: '复盘', own: 'bot' },
  { id: '3.18', phase: '3', name: '请款', own: 'handoff', note: '飞书审批里走' },
  { id: '3.19', phase: '3', name: '入库复用', own: 'bot' },
]

/** 按 id 取节点。 */
export function nodeOf(id) {
  return NODES.find(n => n.id === id)
}

/** 按阶段分组。 */
export function nodesByPhase() {
  return PHASES.map(p => ({ ...p, nodes: NODES.filter(n => n.phase === p.id) }))
}

/** 归属统计。 */
export function ownershipStats() {
  const out = { bot: 0, handoff: 0, gap: 0 }
  for (const n of NODES) out[n.own] += 1
  return out
}
