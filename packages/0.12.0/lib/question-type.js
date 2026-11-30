/**
 * 问题类型分类层：先判「用户问的是哪一类事」，再决定要不要问阶段。
 *
 * 为什么要有这一层：旧版 `kol_guide` 把所有红人相关请求都当成同一条 14 步流程，
 * 用户只是问「看竞品视频表现」，Bot 也弹「你在哪一步」＋五个合作阶段选项。
 * 分类层把 12 类问题拆开，只有推进流程（flow）与立项（kickoff）才需要阶段；
 * 其余类型（数据洞察、找人、报价、写操作…）一律不问阶段，直接按该类输出形态作答。
 *
 * 实现约束：
 *   · 纯函数，不读文件、不联网、不写盘；
 *   · 规则以关键词为主，带否定词（「不找人」「先不看竞品」不能命中对应类型）；
 *   · 同句命中多类时按优先级取前者（write > execution > insight > flow）；
 *   · 判不出来时默认「不问阶段」，并只给一句带猜测的澄清。
 *
 * 12 类常量同时导出，测试可直接复用，不在测试里另抄一份类型表。
 *
 * insight 再分四档口径（seo_sov／exposure_sov／action_center／brand_mentions）：
 * 判不清时返回 `需要澄清: true` 与 `澄清问题`，**绝不默认曝光口径** —— 三个模块的
 * 数字不能互相替代（见 `INSIGHT_CALIBERS` 与 `packs/kol/glossary.json`）。
 */

import { CALIBER_QUESTION } from './caliber.js'

/** 优先级：数字越大越优先。要求 write > execution > insight > flow；
 * 其余类型插在中间，保证「先看竞品再找人」这类矛盾句落到 search。
 * 数值只用于同句排序，不是业务口径。 */
const P = Object.freeze({
  write: 100,
  execution: 96,
  retro: 93,
  pricing: 92,
  outreach: 90,
  method: 88,
  search: 86,
  insight: 84,
  kickoff: 80,
  flow: 78,
  lookup: 76,
  brief: 74,
})

/* ── insight 的四档口径（P0，2026-11-22）────────────────────────────────
 *
 * 为什么必须再分一层：用户说「声量份额」时，系统里至少有三个不同数字：
 *   · seo_sov      —— 关键词检索排名（seoSov.*：weekOf／bestRank／rank）；
 *   · exposure_sov —— 视频播放份额（exposureSov.*／dashboard.getSovOverview：share／viewCount）；
 *   · action_center—— 行动中心（actionCenter.*：待办／关键词／选题／审核单）。
 * 旧版一句「声量」就默认按曝光口径取数，答出来的数字看着对、其实答的是另一个问题。
 * 现在：命中多类或只有泛词 → `洞察口径: null` ＋ `需要澄清: true`，**不默认曝光**。
 *
 * 判据按用户裁决的口径词：
 *   「SEO／关键词排名／搜索量」→ seo_sov；「播放／观看／视频数／份额」→ exposure_sov；
 *   「待办／选题／审核／行动」→ action_center；「提及／舆情／口碑」→ brand_mentions。
 */
export const INSIGHT_CALIBERS = Object.freeze([
  {
    id: 'seo_sov',
    名称: 'SEO 声量份额',
    判据: '出现「SEO／关键词排名／搜索排名／搜索量／排名」→ 搜索排名口径',
    signals: [
      /seo/i,
      /搜索排名|检索排名|自然排名|关键词排名|排名.{0,6}关键词|关键词.{0,6}排名|搜索量/,
      /排名/,
    ],
  },
  {
    id: 'exposure_sov',
    名称: '曝光声量份额',
    判据: '出现「播放／观看／视频数／播放量／份额／占比」→ 视频播放口径',
    signals: [
      /播放|观看|视频数|播放量|曝光份额|曝光量|声量份额|份额|占比|覆盖率|大盘/,
      /视频表现|播放表现|观看数/,
    ],
  },
  {
    id: 'action_center',
    名称: '行动中心',
    判据: '出现「待办／选题／审核／行动（中心）」→ 行动中心口径',
    signals: [
      /待办|选题|审核|行动中心|审核单|内容审核|行动清单|建议做什么|要做的事/,
    ],
  },
  {
    id: 'brand_mentions',
    名称: '品牌提及',
    判据: '出现「提及／舆情／口碑／评论／帖子／Reddit」→ 提及口径',
    signals: [
      /提及|mention|舆情|口碑|评论|评价|讨论|帖子|reddit|voc/i,
    ],
  },
])

/** 口径 id → 定义。 */
export const INSIGHT_CALIBER_BY_ID = Object.freeze(
  Object.fromEntries(INSIGHT_CALIBERS.map((c) => [c.id, c])),
)

/** 只有泛词（声量／SOV／趋势／报告…）时，仍必须问一句再取数。 */
const INSIGHT_GENERIC_SIGNAL = /声量|sov|share of voice|洞察|趋势|监控|动静|报告|分析|数据/i

/** 口径不明时的问句（与 `lib/caliber.js` 的确认卡同一句，避免两处措辞漂移）。 */
export const CALIBER_CLARIFY = CALIBER_QUESTION

/**
 * 判这句话说的是哪个洞察口径。
 *
 * @param {string} text 已归一化（小写、空白合并）的文本
 * @returns {{code:string|null, 名称:string, hits:Array<{id:string,hit:string}>, 需要澄清:boolean, 依据:string}}
 */
export function classifyInsightCaliber (text) {
  const t = String(text || '')
  let hits = []
  for (const def of INSIGHT_CALIBERS) {
    for (const re of def.signals) {
      const hit = firstHit(t, re)
      if (hit) {
        hits.push({ id: def.id, 名称: def.名称, hit })
        break
      }
    }
  }
  /* 「SEO」是显式模块名：写了它就不再因为同一句里的「份额」判成曝光；
   * 「曝光」同理。只有「关键词排名 + 份额」这种各说一半的才是真歧义（必须问）。 */
  const ids = new Set(hits.map((h) => h.id))
  if (ids.has('seo_sov') && ids.has('exposure_sov')) {
    if (/seo/i.test(t) && !/曝光/.test(t)) hits = hits.filter((h) => h.id !== 'exposure_sov')
    else if (/曝光/.test(t) && !/seo/i.test(t)) hits = hits.filter((h) => h.id !== 'seo_sov')
  }
  if (hits.length === 1) {
    return {
      code: hits[0].id,
      名称: hits[0].名称,
      hits,
      需要澄清: false,
      依据: `命中「${hits[0].hit}」→ ${hits[0].名称}`,
    }
  }
  if (hits.length > 1) {
    return {
      code: null,
      名称: '',
      hits,
      需要澄清: true,
      依据: `同时命中 ${hits.map((h) => `「${h.hit}」→${h.名称}`).join('、')}：两个口径的数字不能互相替代，必须先问清看哪个`,
    }
  }
  if (INSIGHT_GENERIC_SIGNAL.test(t)) {
    const hit = firstHit(t, INSIGHT_GENERIC_SIGNAL)
    return {
      code: null,
      名称: '',
      hits: [],
      需要澄清: true,
      依据: `只命中泛词「${hit}」：没有说是搜索排名、播放份额还是行动中心，不能默认按曝光口径答`,
    }
  }
  return { code: null, 名称: '', hits: [], 需要澄清: false, 依据: '没有出现任何口径词' }
}

/**
 * 12 类问题：id、名称、是否适用阶段、输出形态、判据信号、优先级。
 *
 * `适用阶段: '是'` 只有 flow / kickoff 两类；其余一律 `'否'`——它们要的是结论、
 * 动作或交付物，不是「你在哪一步」。
 */
export const QUESTION_TYPES = Object.freeze([
  {
    id: 'flow',
    名称: '推进流程',
    适用阶段: '是',
    输出形态: '路径卡＋当前步动作',
    优先级: P.flow,
    判据: '「要启动／下一步／卡在哪／接下来做什么／从哪开始／进度走到哪」这类推进问题',
    signals: [
      /下一步|接下来(?:做|该|要|干)|卡在哪|卡住|卡在|推进|从哪(?:儿)?开始|该做什么|要做什么|怎么做下去|走到哪|进度|要启动|启动(?!会)/,
    ],
  },
  {
    id: 'kickoff',
    名称: '立项',
    适用阶段: '是',
    输出形态: '项目卡＋五个数',
    优先级: P.kickoff,
    判据: '「有个 X 项目做红人／新项目／立项／kickoff／启动会」这类从零起项目的问题',
    signals: [
      /kick[\s-]?off|启动会|开工会|立项|新项目|开个新项目/,
      /(?:有个|一个|这个|新的?).{0,8}项目.{0,20}(?:红人|达人|kol|推广|营销|投放|campaign)/i,
      /(?:红人|达人|kol|推广|营销|投放).{0,20}(?:项目|立项)/i,
    ],
  },
  {
    id: 'brief',
    名称: '拆 brief',
    适用阶段: '否',
    输出形态: '一页纸＋检索词矩阵',
    优先级: P.brief,
    判据: '「贴 brief／拆一下／整理产品信息／卖点／一页纸／检索词」这类拆解与整理问题',
    signals: [
      /brief|一页纸|品牌方.{0,4}(?:给|发|提供)|产品资料|产品信息|卖点|检索词|检索词矩阵|搜索矩阵|词表|拆一下|整理一下|整理信息|资料整理/i,
    ],
  },
  {
    id: 'search',
    名称: '找人 / 筛选',
    适用阶段: '否',
    输出形态: '计划→确认→名单＋逐条结论',
    优先级: P.search,
    判据: '「找…红人／按条件筛／粉丝多少到多少／拉名单／候选人」这类发现与筛选问题',
    signals: [
      /(?:找|搜|筛|拉|挖|选).{0,10}(?:红人|达人|博主|网红|频道|候选|名单|kol)/i,
      /(?:筛选|筛|挑).{0,8}(?:红人|达人|博主|网红|候选)/,
      /按条件筛|粉丝.{0,6}(?:多少|到|万|k)|订阅.{0,6}(?:多少|到|万)/i,
      /找人|帮我找|想找|要找/,
    ],
  },
  {
    id: 'outreach',
    名称: '建联 / 邮件',
    适用阶段: '否',
    输出形态: '逐封草稿＋变量',
    优先级: P.outreach,
    判据: '「写首封／跟进／回信／邀约／pitch 邮件」这类对外沟通问题',
    signals: [
      /首封|第一封|邮件|pitch|外联|建联|follow[\s-]?up|跟进|回信|邀约|re:/i,
    ],
  },
  {
    id: 'pricing',
    名称: '报价 / 谈判',
    适用阶段: '否',
    输出形态: '单一结论价＋CPM＋条款',
    优先级: P.pricing,
    判据: '「报价／贵不贵／砍价／还价／条款／预算／单价」这类价格与谈判问题',
    signals: [
      /报价|报个价|多少钱|贵不贵|贵吗|太贵|便宜|砍价|还价|压价|谈判|谈价|条款|划算|值不值|预算|单价|价格/,
      /cpm.{0,8}(?:多少|高|低|贵|合理|合适)|(?:算|测).{0,4}cpm/i,
    ],
  },
  {
    id: 'execution',
    名称: '执行 / 寄样 / 审稿',
    适用阶段: '否',
    输出形态: '清单＋卡点',
    优先级: P.execution,
    判据: '「寄样／样品／审 preview／粗剪／上线／发布／UTM／短链／回收」这类执行问题',
    signals: [
      /寄样|寄出|寄送|样品|样机|发货|收货|审稿|审\s*preview|preview|粗剪|成片|上线|发布|拍摄|guideline|拍摄要求|utm|短链|追踪链接|回收/,
      /送审|送去审|审核(?!单)|内审|发出去|发出|发掉/,
    ],
  },
  {
    id: 'retro',
    名称: '复盘 / 请款',
    适用阶段: '否',
    输出形态: '结论＋数据＋回写建议',
    优先级: P.retro,
    判据: '「效果怎么样／复盘／请款／结算／ROI／投放效果」这类收尾问题',
    signals: [
      /复盘|效果怎么样|效果如何|效果好不好|效果咋样|请款|付款|结算|数据回收|投放效果|roi|回报|投产比|表现怎么样|结果怎么样/i,
    ],
  },
  {
    id: 'insight',
    名称: '数据洞察',
    适用阶段: '否',
    输出形态: '结论→数据→图→表',
    优先级: P.insight,
    判据: '「声量／SOV／提及／竞品视频表现／趋势／舆情／口碑／份额／报告」这类数据问题',
    signals: [
      /声量|sov|share of voice|份额|提及|mention|品牌提及|舆情|口碑|评论|评价|热度|趋势|trend|大盘|竞品|视频表现|播放表现|受众画像|洞察|报告|周报|日报|分析|监控|话题|动静|关键词排名|搜索排名|检索排名|搜索量|待办|选题|审核单|行动中心/i,
    ],
  },
  {
    id: 'lookup',
    名称: '信息查询',
    适用阶段: '否',
    输出形态: '档案摘要＋缺什么',
    优先级: P.lookup,
    判据: '「这个红人怎么样／档案里有什么／频道数据／受众／订阅粉丝」这类查档案问题',
    signals: [
      /档案|主页|频道数据|这个红人|这个人|靠不靠谱|靠谱吗|怎么样|什么水平|受众|订阅数|粉丝数|邮箱|联系方式|查一下|查查|看看这个|是谁/,
    ],
  },
  {
    id: 'write',
    名称: '写操作',
    适用阶段: '否',
    输出形态: '先计划→确认→执行→回读',
    优先级: P.write,
    判据: '「建名单／写进 Daniel／打标签／归档／删除」这类会改动系统的问题',
    signals: [
      /写进|写入|落库|存进|存到|加到名单|加进名单|加入名单|添加到名单|建(?:个|一个)?名单|新建名单|打标签|加标签|归档|删除|删掉|移除|更新品牌资料|改字段|保存到|同步到\s*Daniel/i,
    ],
  },
  {
    id: 'method',
    名称: '方法 / 口径',
    适用阶段: '否',
    输出形态: '判据＋步骤，不套流程',
    优先级: P.method,
    判据: '「怎么背调／pitch 怎么写／CPM 怎么算／判断标准／口径」这类方法问题',
    signals: [
      /怎么(?:写|算|背调|拆|筛|判断|评估|定|看)|如何(?:写|算|拆|筛|判断|评估|定|看)/,
      /怎么(?:做|弄|搞)(?:背调|筛选|选人|报价|预算|检索)/,
      /(?:pitch|邮件|cpm|报价|背调|sov|声量|检索词|选人|筛人|预算|话术).{0,10}(?:怎么写|怎么算|怎么定|怎么报|标准|判据|方法|口径|流程|公式|算法)/i,
      /方法论|怎么判断|判断标准|口径是什么|算法是什么|公式|基准怎么/,
    ],
  },
])

/** id → 类型定义。 */
export const QUESTION_TYPE_BY_ID = Object.freeze(
  Object.fromEntries(QUESTION_TYPES.map(t => [t.id, t])),
)

/** 否定词：紧贴在信号前面时才取消命中（「不找人」「先不看竞品」「还没报价」）。 */
const NEGATION = /(?:不|没|没有|别|勿|无需|不用|不必|暂不|先不|不要|不是|不考虑|不打算)\s*$/

/** 判不出来时的澄清：只问一句，且带猜测，不用阶段卡代替。 */
export const FALLBACK_CLARIFY = '你是想先看数据结论，还是先看怎么找红人？'

/** 看起来像在说当前阶段（给 `hint.stage` 兜底用）。 */
const STAGE_LIKE = /还没|尚未|kick[\s-]?off|启动会|刚开完|已经在?找|找到候选|有候选|首封|发出|回信|报价|合同|寄样|发布|复盘|不确定|不知道/

/** 这句话在陈述「我已经到哪一步了」（不是让我写邮件/找人的动作请求）。 */
const STAGE_STATEMENT = /已经(?:发出|发过|发了|开完|在找|找到|收到|回信|报价|谈价|签约|寄样|发布|上线|复盘|请款|开始|做了)|(?:刚|才)(?:开完|发出|找到|收到)|还没(?:开始|发|找|报价|寄样|发布|复盘)/

/** 归一化：去首尾空白、合并空白字符（保留中文原样）。 */
function normalize (text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * 在文本里找一条非否定的命中。
 * @param {string} text 归一化后的文本
 * @param {RegExp} re 信号
 * @returns {string} 命中的原文片段；没有（或全部被否定）返回空串
 */
function firstHit (text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`
  const scan = new RegExp(re.source, flags)
  let m
  while ((m = scan.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 6), m.index)
    const negated = NEGATION.test(before)
    if (!negated) return m[0]
    if (m.index === scan.lastIndex) scan.lastIndex += 1
  }
  return ''
}

/** 收集命中的类型（每类只留第一条命中证据）。 */
function collectHits (text) {
  const hits = []
  for (const def of QUESTION_TYPES) {
    for (const re of def.signals) {
      const hit = firstHit(text, re)
      if (hit) {
        hits.push({ def, hit })
        break
      }
    }
  }
  return hits.sort((a, b) => b.def.优先级 - a.def.优先级)
}

/** 组装返回值（只带约定的四个字段；兜底时多两个可选字段）。 */
function resultOf (def, 依据, extra = {}) {
  return {
    id: def.id,
    名称: def.名称,
    适用阶段: def.适用阶段,
    依据,
    ...extra,
  }
}

/**
 * insight 的附加字段：四档口径 + 「需要澄清」标记。
 *
 * @param {string} text 归一化后的用户原话
 * @param {string} base 现有依据
 * @returns {object} 要并进 resultOf 的字段
 */
function insightCaliberExtra (text, base) {
  const c = classifyInsightCaliber(text)
  if (c.code) {
    return {
      依据: `${base}；洞察口径：${c.依据}`,
      洞察口径: c.code,
      口径名称: c.名称,
      需要澄清: false,
    }
  }
  if (c.需要澄清) {
    return {
      依据: `${base}；${c.依据}`,
      洞察口径: null,
      口径名称: '',
      需要澄清: true,
      澄清问题: CALIBER_CLARIFY,
      口径候选: c.hits.length
        ? c.hits.map((h) => ({ 口径: h.id, 名称: h.名称 }))
        : INSIGHT_CALIBERS.filter((x) => x.id !== 'brand_mentions')
          .map((x) => ({ 口径: x.id, 名称: x.名称 })),
      澄清依据: c.依据,
    }
  }
  return { 需要澄清: false }
}

/**
 * 判一句话属于 12 类中的哪一类。
 *
 * @param {string} question 用户原话
 * @param {{stage?:string, from?:string, to?:string, type?:string}|string} [hint]
 *   可选提示：`stage` 是用户说的阶段原话，`from`／`to` 是调用方明确给的节点，
 *   `type` 是显式指定（只在调用方已经知道类型时用）。传字符串等价于 `{ stage }`。
 * @returns {{id:string, 名称:string, 适用阶段:'是'|'否', 依据:string, 默认?:boolean, 澄清?:string,
 *   洞察口径?:string|null, 口径名称?:string, 需要澄清?:boolean, 澄清问题?:string, 澄清依据?:string,
 *   口径候选?:Array<{口径:string, 名称:string}>}}
 */
export function classifyQuestion (question, hint) {
  const text = normalize(question)
  const h = typeof hint === 'string'
    ? { stage: hint }
    : (hint && typeof hint === 'object' ? hint : {})
  const stageHint = String(h.stage || '').trim()
  const fromHint = String(h.from || '').trim()

  // ① 调用方显式指定类型：直接采用，但仍把依据写清楚。
  if (h.type && QUESTION_TYPE_BY_ID[h.type]) {
    const def = QUESTION_TYPE_BY_ID[h.type]
    return resultOf(def, `调用方指定为「${def.名称}」`)
  }

  // ①b 调用方给了起点，而这句话在陈述「已经到哪一步」：按推进流程处理。
  //     这类问句的主语是进度，不是「写封邮件／找个人」的内容请求；落到 outreach/search
  //     会把 from 提供的起点丢掉（实测：「已经发出首封了」+ from=3.2）。
  if (fromHint && STAGE_STATEMENT.test(text)) {
    const def = QUESTION_TYPE_BY_ID.flow
    return resultOf(def, `这句话在说当前阶段，且调用方给了起点 ${fromHint}，按「推进流程」处理`)
  }

  // ② 关键词：同句命中多类时按优先级取第一。
  const hits = collectHits(text)
  if (hits.length) {
    const top = hits[0]
    const more = hits.slice(1, 3).map(x => `「${x.hit}」→${x.def.名称}`)
    const 依据 = [
      `命中「${top.hit}」→ ${top.def.名称}`,
      ...(more.length ? [`同句还命中 ${more.join('、')}，按优先级取「${top.def.名称}」`] : []),
    ].join('；')
    // insight 再分四档口径：能判就带上；判不清就标「需要澄清」——**绝不默认曝光**。
    if (top.def.id === 'insight') {
      return resultOf(top.def, 依据, insightCaliberExtra(text, 依据))
    }
    return resultOf(top.def, 依据)
  }

  // ③ 没有关键词，但调用方给了阶段／起点：按推进流程处理（这时阶段是已知的）。
  if ((stageHint && STAGE_LIKE.test(stageHint)) || fromHint) {
    const def = QUESTION_TYPE_BY_ID.flow
    const why = stageHint ? `调用方给了阶段「${stageHint}」` : `调用方给了起点 ${fromHint}`
    return resultOf(def, `没命中类型关键词，但${why}，按「推进流程」处理`)
  }

  // ④ 判不出来：默认与 insight 同级——不问阶段，只允许问一句带猜测的澄清。
  const def = QUESTION_TYPE_BY_ID.insight
  return resultOf(
    def,
    '没听出明确类型，默认按「不问阶段」处理，只问一句带猜测的澄清',
    { 默认: true, 澄清: FALLBACK_CLARIFY },
  )
}
