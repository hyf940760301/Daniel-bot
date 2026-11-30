/**
 * 红人线阶段图：3 阶段 14 个节点。
 *
 * 为什么单独一个文件：引导、状态、文案都依赖这张表；把它抽出来，改结构只改这里。
 * 归属只有四种：daniel（Daniel 的平台能力直接办）、bot（我写我算）、user（你去办）、gap（没有依据）。
 *
 * 与 `lib/kol-guide.js` 的 KOL_NODES 同源同序（那边是工具出口用的紧凑版），
 * 两处改一处就要同时改另一处。
 */

/** @typedef {'daniel'|'bot'|'user'|'gap'} Ownership */

/**
 * @typedef {object} Node
 * @property {string} id      节点编码，如 2.2
 * @property {string} phase   所属阶段编号 1|2|3
 * @property {string} name    节点名
 * @property {Ownership} own  归属
 * @property {string} [note]  需要注意的一句话
 */

/** 阶段定义。 */
export const PHASES = [
  { id: '1', name: '搜索前准备', hint: '动手找之前，先把这轮要什么、产品、词与渠道定下来' },
  { id: '2', name: '找红人', hint: '检索、补资料筛人、送审、写进 Daniel 名单' },
  { id: '3', name: '红人建联', hint: '从第一封信到复盘入库' },
]

/** @type {Node[]} */
export const NODES = [
  { id: '1.1', phase: '1', name: '开启动会，定这轮要什么', own: 'user', note: '产出在会议里，你把结论带回来' },
  { id: '1.2', phase: '1', name: '把 brief 拆成一页纸', own: 'bot' },
  { id: '1.3', phase: '1', name: '定检索策略和渠道范围', own: 'gap', note: 'TT/IG 拿不到频道数据，只能人工看主页' },

  { id: '2.1', phase: '2', name: '找候选名单', own: 'daniel', note: '品牌深搜 + 名单外扩圈，两步确认后才跑' },
  { id: '2.2', phase: '2', name: '补全资料、按门槛筛、去重', own: 'bot', corpus: 'kol-screening' },
  { id: '2.3', phase: '2', name: '交一份待审名单', own: 'user', note: '名单我整理，认不认这批人、签字是你的事' },
  { id: '2.4', phase: '2', name: '写进 Daniel 名单', own: 'daniel', note: '写前给变更清单，写完回读' },

  { id: '3.1', phase: '3', name: '发首封', own: 'user', note: '信我写；发出去在 Nox 或邮箱里，由你发', corpus: 'kol-outreach' },
  { id: '3.2', phase: '3', name: '跟进与回信', own: 'bot', corpus: 'kol-outreach' },
  { id: '3.3', phase: '3', name: '谈价与条款', own: 'bot', corpus: 'kol-negotiation' },
  { id: '3.4', phase: '3', name: '立项与合同', own: 'user', note: '提报与签署你去办，合同稿我出' },
  { id: '3.5', phase: '3', name: '寄样与拍摄要求', own: 'gap', note: '仓库发货、换机返修、技术答复在外部' },
  { id: '3.6', phase: '3', name: '审稿与上线', own: 'gap', note: 'UTM/短链要你或广告同事建，发布要人去盯' },
  { id: '3.7', phase: '3', name: '复盘、请款与入库', own: 'gap', note: '请款走飞书审批，付款在财务' },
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
  const out = { bot: 0, daniel: 0, user: 0, gap: 0 }
  for (const n of NODES) out[n.own] += 1
  return out
}
