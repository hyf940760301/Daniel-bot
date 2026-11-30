/**
 * 导师式引导：先给三阶段全景，再问用户在哪一步，最后按那一步给下一步。
 *
 * 为什么单列一层：`kol_guide` 原来一次就把计划倒出来（旧版几十步、检索式、确认提交），
 * 用户第一次来问"我要做什么"时，拿到的是执行细节而不是路径。这里把"先看清全貌、
 * 再定位、只给当前这一段"拆成三个纯函数，工具层只负责拼装：
 *   · panorama()    三段各自做什么，以及每段里内置／Daniel／外部各能办哪些事
 *   · detectStage() 用户一句"刚开完 kickoff"落到哪一步、下一步是哪一步
 *   · stageOptions() 给模型直接念的 4–5 个选项
 *
 * 节点名与阶段名同源于 `packs/kol`（经 kol-guide.js 的 KOL_NODES／KOL_PHASES），
 * 不在这里另抄一份，避免两处数据走偏。
 */
import { KOL_NODES, KOL_PHASES } from './kol-guide.js'
import { loadDict } from './router.js'
import { getSop } from './sop.js'

/**
 * 每一段里的三类能力示例（照 §五 的归属口径：内置＝这边能闭环，Daniel＝平台数据面，
 * 外部＝得去别处办）。每个阶段给 2–3 条内置、1–2 条 Daniel、1–2 条外部，够模型讲清
 * "哪些我能做、哪些不在我手上"，又不会把全量节点念一遍。
 */
const PHASE_COPY = {
  1: {
    summary: '把这轮要什么、产品、词与渠道定下来',
    builtin: [
      '把 brief 拆成一页纸：定位、三条卖点、竞品对比、待确认问题一次列清',
      '定检索策略：品类、竞品、场景、人群、功能痛点、内容形式六组词，每组至少 5 条、每条带锚点',
    ],
    daniel: ['读品牌档案拿品类、竞品与目标市场，省一版从零写'],
    external: [
      '启动会在你那边开：目标、预算、上线日、谁批预算，会后把结论带回来',
      'TikTok、Instagram 拿不到频道数据，这两个平台只能人工看主页',
    ],
  },
  2: {
    summary: '搜出候选、补资料筛人、送审、落进库',
    builtin: [
      '补资料并按门槛筛：订阅、均播、互动、更新时间、邮箱一次补齐',
      '邮箱分可用／可疑／缺失三档，与历史名单去重：缺失的写「无公开邮箱」，不拿别的数顶',
    ],
    daniel: [
      '网红名单拉取：按品牌和竞品深搜，名单不够再按主题扩一圈',
      '写进 Daniel 名单：写之前先给你看变更清单',
    ],
    external: [
      '名单送审、签字是 leader/mentor 和你的事，我不替你判这批人认不认',
    ],
  },
  3: {
    summary: '从首封一路跟到复盘入库',
    builtin: [
      '跟进网红进度：回信按意图分流，每类给下一步（2–3 天一次跟）',
      '确认报价和条款：用均播算 CPM、按基准判贵不贵，七项逐条对齐',
      '审核 preview：五项检查给「可发／要改／不能发」；复盘出 24 小时／3 天／7 天三段数据',
    ],
    daniel: ['拉频道档案：订阅、近 28 天播放、受众画像'],
    external: [
      '发首封、寄样、建 UTM、盯发布、请款：发送、发货、建链接、付款都在你或外部伙伴那边',
    ],
  },
}

/** 节点索引（同源数据，取不到就 null）。 */
function nodeOf (id) {
  return KOL_NODES.find(n => n.id === id) || null
}

/** 阶段名。 */
function phaseName (phaseId) {
  const p = KOL_PHASES.find(x => x.id === String(phaseId))
  return p ? p.name : ''
}

/**
 * 三阶段全景。
 * @returns {Array<{id:string,name:string,summary:string,steps:string[],'节点':Array<{id:string,name:string,一句话:string|null}>,ids:string[],builtin:string[],daniel:string[],external:string[]}>}
 */
export function panorama () {
  /* 节点名以字典为准（`packs/kol/dict.json`）；字典读不到时退回阶段图里的同名表，
   * 两处都是同一批 14 个节点，这里不新造名字。 */
  let dict = []
  try { dict = loadDict() } catch { dict = [] }
  const nameById = new Map((Array.isArray(dict) ? dict : []).map(c => [c && c.id, c && c.name]))
  return KOL_PHASES.map((p) => {
    const nodes = KOL_NODES.filter(n => n.phase === p.id)
    const copy = PHASE_COPY[p.id] || { summary: '', builtin: [], daniel: [], external: [] }
    return {
      id: p.id,
      name: p.name,
      summary: copy.summary,
      steps: nodes.map(n => n.name),
      // 节点清单：名字取字典、一句话取 SOP 正文；取不到就是 null，不编
      节点: nodes.map(n => {
        const sop = getSop(n.id)
        return {
          id: n.id,
          name: nameById.get(n.id) || n.name,
          一句话: sop ? (sop['一句话'] ?? null) : null,
        }
      }),
      ids: nodes.map(n => n.id),
      builtin: [...copy.builtin],
      daniel: [...copy.daniel],
      external: [...copy.external],
    }
  })
}

/**
 * 精简全景：只留「这一段做什么 ＋ 这一段有哪几步」。
 *
 * 为什么 `kol_guide` 默认用这一份（审计 P0-4）：完整版每段还带 14 条一句话＋
 * builtin／daniel／external 示例，实测 2365 字，占一次返回的 43%；而模型回答
 * 「现在做什么」只需要段与步——具体某一步靠什么完成，由「节点能力」按当前节点说，
 * 不必把三段的能力清单整张摊开（那会诱导模型播报能力菜单）。
 * 完整版 `panorama()` 保持原样（看板／演示仍可用），这里只做投影，不改数据源。
 * @returns {Array<{id:string,name:string,summary:string,steps:string[]}>}
 */
export function panoramaCompact () {
  return panorama().map(({ id, name, summary, steps }) => ({ id, name, summary, steps: steps.slice() }))
}

/** 识别不出来的说法：先不猜，把选项再问一遍。 */
const UNCERTAIN = /不确定|不知道|不清楚|说不好|没想好|没头绪|看情况|不太明白|不懂/

/** 还没起步。放在 kickoff 之前判，免得"还没开始，kickoff 也没开"被当成已经开完。 */
const NOT_STARTED = /还没开始|尚未开始|未开始|没开始|还没动|还没弄|还没做|还没开|从零开始|刚起步|刚刚起步/

/** kickoff 会。 */
const KICKOFF = /kick[\s-]?off|kickoff|启动会|开工会|刚开完会|开完会/

/** 已经发出首封（"首封怎么写"这类问法不带发出动作，不算）。 */
const FIRST_MAIL = /首封|第一封|first\s*(mail|email)/i
const SENT_VERB = /发出|发过|发了|发出去|发完|寄出|已发|刚发/
const SENT_MAIL = /(发出|发过|发了|寄出).{0,4}(邮件|信)/

/** 已经在找人。 */
const FINDING = /已经在?找|正在找|在找人|在筛|开始找人|开始找红人|找了一轮|找了(一批|一轮)|有候选|看候选|手上有候选/

/** 已经到后面的节点（回信／报价／合同／寄样／发布／复盘）。 */
const LATER = [
  [/收到回信|回信了|对方回了|收到回复|回复了/, '3.2'],
  [/报价|谈价|砍价|还价/, '3.3'],
  [/合同|签约|签署|立项|提报/, '3.4'],
  [/寄样|样品/, '3.5'],
  [/发布|上线/, '3.6'],
  [/复盘|请款|入库/, '3.7'],
]

/**
 * 造一个识别结果。
 * @param {string} stageId 阶段编号
 * @param {string} nodeId 当前节点
 * @param {string} situation 用户那句话的意思
 * @param {{status?:string,done?:string[],doing?:string,next?:string}} opts 细节
 * @returns {{stage:number,nodeId:string,label:string,situation:string,done:string[],doing?:string,next:object}|null}
 */
function mk (stageId, nodeId, situation, opts = {}) {
  const node = nodeOf(nodeId)
  const next = nodeOf(opts.next || nodeId)
  if (!node || !next) return null
  const status = opts.status || '进行中'
  return {
    stage: Number(stageId),
    nodeId,
    label: `${phaseName(stageId)} · ${node.id} ${node.name}（${status}）`,
    situation,
    done: Array.isArray(opts.done) ? opts.done.slice() : [],
    ...(opts.doing ? { doing: opts.doing } : {}),
    next,
  }
}

/**
 * 把一句话映射到"现在在哪一步、下一步去哪"。
 *
 * 覆盖的说法：
 *   · 还没开始 / 还没动 / 从零开始 → 1.1（还没过）
 *   · 刚开完 kickoff / kickoff 刚过 → 1.1 已完成，下一步 1.2
 *   · 已经在找人 / 正在找 / 手上有候选 → 2.1（进行中）
 *   · 已发出首封 / 首封发完了 → 3.1 已完成，下一步 3.2
 *   · 已经收到回信 / 在谈报价 / 合同 / 寄样 / 发布 / 复盘 → 3.2 / 3.3 / 3.4 / 3.5 / 3.6 / 3.7
 *   · 不确定 / 不知道 / 说不清 → null（不猜，回去问选项）
 *
 * @param {string} text 用户原话或阶段选项文案
 * @returns {{stage:number,nodeId:string,label:string,situation:string,done:string[],doing?:string,next:object}|null}
 */
export function detectStage (text) {
  const t = String(text === undefined || text === null ? '' : text).trim().toLowerCase()
  if (!t) return null

  // ① 自己说不清：先不猜。
  if (UNCERTAIN.test(t)) return null

  // ② 还没起步（含"kickoff 还没开"）。
  if (NOT_STARTED.test(t)) {
    return mk('1', '1.1', '还没开始', { status: '还没开始', next: '1.1' })
  }

  // ③ 首封已发出：3.1 过了，下一步 3.2。
  if ((FIRST_MAIL.test(t) && SENT_VERB.test(t)) || SENT_MAIL.test(t)) {
    return mk('3', '3.1', '已发出首封', { status: '已完成', done: ['3.1'], next: '3.2' })
  }

  // ④ 已经走到后面的节点（报价／合同／寄样／发布／复盘）。
  for (const [re, id] of LATER) {
    if (re.test(t)) return mk('3', id, '已经在红人建联的后半程', { doing: id, next: id })
  }

  // ⑤ 已经在找人：当前就在 2.1。
  if (FINDING.test(t)) {
    return mk('2', '2.1', '已经在找人', { doing: '2.1', next: '2.1' })
  }

  // ⑥ kickoff 开完了：1.1 过了，下一步 1.2。
  if (KICKOFF.test(t)) {
    return mk('1', '1.1', '刚开完 kickoff', { status: '已完成', done: ['1.1'], next: '1.2' })
  }

  return null
}

/**
 * 阶段选项（给模型直接念，4–5 条；用户回答可以原样回传给 detectStage）。
 * @returns {string[]}
 */
export function stageOptions () {
  return [
    '还没开始，kickoff 也没开',
    '刚开完 kickoff，brief 还没拆',
    '已经在找人，手上有候选',
    '已发出首封，在等回信',
    '不太确定，先带我理一遍',
  ]
}

/**
 * `kol_guide` 返回顶层「调用提示」的两种措辞。
 *
 * 为什么单列成常量：实测模型会在路径还没确认时跳过 `kol_guide`，直接调
 * `daniel_deep_research` 出检索计划和 5 分钟确认（用户问"下一步呢"就发生了）。
 * 这两句跟着每一轮返回走，把"本轮能不能调检索类工具"写成硬约束；点名工具比
 * 只写"先别急"更难被模型忽略。措辞与 detectStage 的判定无关，只由"问没问出阶段"决定。
 */
export const CALL_HINTS = Object.freeze({
  NO_STAGE: '先问用户当前阶段；本轮不要调用检索类工具（daniel_deep_research／daniel_open_research／daniel_deep_research_commit／daniel_open_research_commit）',
  WITH_STAGE: '按『下一节点』给 2–3 个具体动作；用户没说开始找人前，不要调用检索类工具（daniel_deep_research／daniel_open_research／daniel_deep_research_commit／daniel_open_research_commit）',
  /* 洞察类（SOV／提及／竞品洞察／报告／报价）：要的是数据结论，不是路径。
   * 2026-11-18 P0-2：这类问句不能再被「本轮不许取数」卡住——那正是回答只剩菜单的原因。
   * 只放开**读**取数；写操作仍走 write_plan → commit。
   * 2026-11-19：「先问阶段」四个字本身也是阶段卡的话术，改成「不要问阶段」。 */
  INSIGHT: '这句话要的是数据结论，不是路径：有「可直接执行」就照它取数（只读），没有再问缺哪几个数；不要问阶段，也不要出检索计划。',
  /* 非阶段类（找人／报价／建联／执行／复盘／查询／写操作／方法）：这类问题不需要阶段。
   * 不是「先别问」，而是根本不该出现阶段卡：直接按问题类型给结果或计划。 */
  NO_STAGE_NEEDED: '这句话不需要阶段：按问题类型直接给结果（找人先给筛选计划等确认；报价给单一结论价；写操作先计划等确认；数据问题直接取数），不要问阶段，也不要给阶段选项。',
  /* 判不出类型：默认也不问阶段，但只能问一句带猜测的澄清，不能顺手开跑或弹阶段卡。 */
  CLARIFY: '这句话类型不明：只问一句带猜测的澄清（例如「你是想先看数据结论，还是先看怎么找红人？」），不要取数、不要问阶段、不要出阶段选项。',
})
