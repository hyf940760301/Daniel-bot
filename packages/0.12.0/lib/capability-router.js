/**
 * 能力路由：把**用户说的营销话**映射到 Daniel 的 8 类能力。
 *
 * 为什么需要它：在此之前，用户必须说出工具名（「跑一份 SOV」「查 Brand Mentions」）才会
 * 触发对应能力；说人话（「Reddit 上怎么评价我们」「这周竞品有什么动静」）时，模型只会
 * 在对话里讲思路。这个模块把「营销语言 → 能力族 → 具体动作」压成一张可打分的表，
 * `kol_guide` 拿它当「能力建议」，客户端/模型都不需要先学系统里有什么。
 *
 * 三条边界（改这里之前先读）：
 *   ① **只路由，不执行**：本文件不调 CLI、不联网、不写盘；可执行性只描述成
 *      `{tool, argv}` 模板（`planExecution` 负责把参数填进去）。
 *   ② **读可以直接跑，写必须确认**：`读写`/`可直接跑` 是能力属性，不是调用许可；
 *      写操作那一条永远是 `写` + `可直接跑: false`，落地仍走 daniel_write_plan → commit。
 *   ③ **无命中就返回空**：不猜、不兜底成某个族；调用方据此只答「没听出要取哪类数据」。
 *
 * 纯函数、无副作用；同一句话必得同一结果（顺序只由分数与 `优先级` 决定）。
 */

/**
 * 8 个能力族。
 *
 * 每族的字段是给模型看的「能力卡」，不是界面文案：
 *   · id／族名     —— 稳定标识（族名给用户看，id 给路由与测试用）
 *   · 触发词       —— 口语覆盖：舆情/评价/口碑/Reddit/增量/新号/声量/SOV/占比/竞品动静/周报/复盘/报价贵不贵…
 *   · daniel       —— Daniel 动作：{tool, argv 模板}（`{workspace}` 这类占位由 planExecution 填）
 *   · 读写         —— '读' | '写'（写＝不可逆，绝不自动跑）
 *   · 可直接跑     —— 读能力 true；写能力 false（调用方据此决定要不要先给计划）
 *   · 需要参数     —— 要跑准这条能力还缺什么（没给的按"跨品牌/先问"处理，不硬拦）
 *   · 优先级       —— 只用于**同分**时排序，避免"写操作"被同分的读族挤掉
 */
export const CAPABILITIES = Object.freeze([
  {
    id: 'kol-chain',
    族名: '红人链路',
    触发词: [
      '红人', '达人', '博主', '网红', 'kol', '建联', 'pitch', '首封',
      '外联', '测评人', '选人', '找人', '红人库', '合作执行',
    ],
    daniel: { tool: 'kol_guide', argv: ['--question', '{question}'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['question'],
    优先级: 30,
  },
  {
    id: 'brand-insight',
    族名: '品牌洞察',
    触发词: [
      '品牌', '品类', '竞品', '竞品动静', '动静', '行业', '市场格局', '对手',
      'intelligence', '洞察', '大盘', '同类产品',
    ],
    daniel: { tool: 'daniel_run', argv: ['brands', 'show', '--brand', '{brandId}'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['workspace'],
    优先级: 40,
  },
  {
    id: 'mentions',
    族名: '内容提及',
    触发词: [
      '舆情', '评价', '口碑', 'reddit', 'mention', '提及', '评论', '帖子', '论坛',
      'voc', 'voice', '讨论', '风评', '反馈', '怎么说我们', '怎么说这个',
    ],
    daniel: { tool: 'daniel_run', argv: ['mentions', 'jobs', '--brand', '{brandId}', '--limit', '10'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['workspace'],
    优先级: 60,
  },
  {
    id: 'sov',
    族名: 'SOV',
    触发词: [
      '声量', 'sov', 'shareofvoice', '份额', '占比', '占多少',
      '曝光份额', '声量份额', '覆盖率',
    ],
    daniel: { tool: 'daniel_run', argv: ['sov', 'overview', '--brand', '{brandId}'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['workspace'],
    优先级: 80,
  },
  {
    id: 'increment',
    族名: '增量扫描',
    触发词: [
      '增量', '新号', '新账号', '新内容', '新up', '新视频', '新出现',
      '还有什么', '扩圈', '新增', '扫描', 'roster', '新达人', '新红人', '有没有新的',
    ],
    daniel: { tool: 'daniel_open_research', argv: ['--topic', '{topic}'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['workspace', 'topic'],
    优先级: 50,
  },
  {
    id: 'pricing',
    族名: '报价判断',
    触发词: [
      '报价', '贵不贵', '贵吗', '多少钱', '价格', '划算', '值不值', 'cpm',
      '单价', '预算', '美金', '美元', '刀', 'quote',
    ],
    daniel: { tool: 'kol_calc', argv: ['--quote', '{quote}', '--avgViews', '{avgViews}'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['quote', 'avgViews'],
    优先级: 80,
  },
  {
    id: 'report',
    族名: '报告',
    触发词: [
      '周报', '月报', '日报', '汇报', '复盘', '报告', '总结',
      '数据汇总', '效果总结', '出个报告',
    ],
    /* 报告要的是**聚合结论**：口碑段取品牌提及、声量段取 SOV，由 planExecution 按问句选其一。
     * 2026-11-18 之前这里写的是 `search history`（翻检索历史），"出个周报"于是拿到检索记录。 */
    daniel: { tool: 'daniel_run', argv: ['sov', 'overview', '--brand', '{brandId}'] },
    读写: '读',
    可直接跑: true,
    需要参数: ['workspace'],
    优先级: 90,
  },
  {
    id: 'write',
    族名: '写操作',
    触发词: [
      '写进名单', '写进', '建名单', '新建名单', '加进名单', '加到名单',
      '落库', '入库', '归档', '存档', '打标签', '标签', '删除', '删掉',
      '写入', '保存', '建任务', '新建', '批量写', '同步到',
    ],
    daniel: {
      tool: 'daniel_write_plan',
      argv: ['lists', 'add-items', '--list-id', '{listId}', '--items-file', '{itemsFile}'],
    },
    读写: '写',
    可直接跑: false,
    需要参数: ['brandId', 'listId', 'itemsFile'],
    优先级: 100,
  },
])

/** 统一大小写与空白：中英混写、多打空格都不该影响命中。 */
function norm (text) {
  return String(text === undefined || text === null ? '' : text)
    .toLowerCase()
    .replace(/\s+/g, '')
}

/**
 * 一个触发词值多少分：越长的说法越具体。
 * 例：'reddit'（6）> '竞品动静'（4）> '贵不贵'（3）> '声量'（2）。
 * 只是排序用的相对值，不对外暴露。
 */
function weightOf (word) {
  const n = norm(word).length
  if (n >= 4) return 3
  if (n >= 3) return 2
  return 1
}

/**
 * 按触发词打分，返回**最多 2 条**能力建议。
 *
 * @param {string} text 用户原话
 * @returns {Array<{id:string,族名:string,匹配理由:string,读写:'读'|'写',可直接跑:boolean,需要参数:string[]}>}
 *   无命中返回 `[]`（不猜、不默认成某个族）。
 */
export function routeCapability (text) {
  const t = norm(text)
  if (!t) return []

  const scored = []
  for (const cap of CAPABILITIES) {
    /* 同一族里只记一次命中的说法；嵌套词（如「竞品」与「竞品动静」）会各自计分，
     * 这是有意的：越完整的说法得分越高，正好把"更具体的那条"排到前面。 */
    const hit = []
    for (const word of cap.触发词) {
      const key = norm(word)
      if (key && t.includes(key) && !hit.includes(word)) hit.push(word)
    }
    if (!hit.length) continue
    scored.push({
      cap,
      hit,
      score: hit.reduce((sum, word) => sum + weightOf(word), 0),
    })
  }
  if (!scored.length) return []

  scored.sort((a, b) => (b.score - a.score) || (b.cap.优先级 - a.cap.优先级))

  return scored.slice(0, 2).map(({ cap, hit }) => ({
    id: cap.id,
    族名: cap.族名,
    匹配理由: `命中「${hit.join('」「')}」`,
    读写: cap.读写,
    可直接跑: cap.可直接跑,
    需要参数: [...cap.需要参数],
  }))
}

/** 去掉首尾空白；数字 0 也要留下（工作区/报价都可能是数字）。 */
function textOf (v) {
  if (v === undefined || v === null) return ''
  return String(v).trim()
}

/** 数字参数：非数字就当没给（不拿 NaN 去调工具）。 */
function numOf (v) {
  if (v === undefined || v === null || String(v).trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * 把一条能力落成**现在就能调**的 `{tool, argv, 说明}`。
 *
 * 规则（2026-11-18 P0-3 修正，见审计 A-answer-quality §2.3）：
 *   · 只有**读**能力、且给了 workspace 才给可执行动作；写能力一律 null（先 plan）。
 *   · **答非所问的兜底一律不给**：`kol-chain` 的下一步已经在「计划」里，库里没有
 *     可直接跑的检索类工具，就不给动作——以前兜成 `brands list`，用户问"找红人"
 *     却拿到一张品牌清单，回答于是变成"我先跑一下品牌清单"。
 *   · 报告按问句取聚合对象：口碑段→品牌提及，声量段→SOV；没有品牌就不给——报告要的是
 *     这个品牌的结论，不是一张跨品牌清单。
 *   · 缺报价/均播不给空参数的调用：直接返回 null（只在「需要参数」里说缺哪两个数），
 *     避免模型照着一个空 argv 的算价调用回答"我算了一下"却什么都没有。
 *
 * @param {object} cap `CAPABILITIES` 里的一条，或 `routeCapability` 的返回项（字段足以判断读写）
 * @param {{workspace?:number|string, brandId?:string, question?:string, quote?:number, avgViews?:number, topic?:string}} params
 * @returns {{tool:string, argv:string[], 说明:string}|null}
 */
export function planExecution (cap, params = {}) {
  const workspace = textOf(params.workspace)
  if (!workspace) return null
  if (!cap || cap.读写 !== '读' || cap.可直接跑 !== true) return null

  const brandId = textOf(params.brandId)
  const question = textOf(params.question)
  const topic = textOf(params.topic) || question
  const quote = numOf(params.quote)
  const avgViews = numOf(params.avgViews)

  /** 跨品牌兜底：先取品牌清单（读、秒级），再让用户挑一个品牌。 */
  const brandsFallback = (why) => ({
    tool: 'daniel_run',
    argv: ['brands', 'list', '--workspace', workspace],
    说明: why,
  })

  switch (cap.id) {
    case 'kol-chain':
      /* 找红人这条链的"下一步"由 kol_guide 的计划与判据给，不是一次取数：
       * 库里没有能直接跑的检索类工具（两条任务式通道都是"先出计划、确认后提交"），
       * 所以这里**不给可直接执行**——不给，比给一个答非所问的品牌清单更接近答案。 */
      return null

    case 'brand-insight':
      if (brandId) {
        return { tool: 'daniel_run', argv: ['brands', 'show', '--brand', brandId], 说明: '直接读这个品牌的档案（品类、目标市场、关键词、竞品名单）；要竞品最新动静，再按竞品名查提及。' }
      }
      return brandsFallback('没指定品牌：按跨品牌口径先取品牌清单（读，秒级）；看到目标品牌后再读它的档案更准。')

    case 'mentions':
      if (brandId) {
        return {
          tool: 'daniel_run',
          argv: ['mentions', 'jobs', '--brand', brandId, '--limit', '10'],
          说明: '直接取这个品牌最近的提及分析任务与汇总（读）；Reddit／YouTube 的评价都在里面。',
        }
      }
      return brandsFallback('没指定品牌：先按跨品牌口径取品牌清单；要某个品牌的 Reddit／YouTube 提及结果，补一个品牌名或编号就能直接跑。')

    case 'sov':
      if (brandId) {
        return { tool: 'daniel_run', argv: ['sov', 'overview', '--brand', brandId], 说明: '直接取这个品牌与竞品的声量份额总览（读）。' }
      }
      return brandsFallback('没指定品牌：先按跨品牌口径取品牌清单；要声量份额，补一个品牌名或编号就能直接跑。')

    case 'increment':
      return {
        tool: 'daniel_open_research',
        argv: ['--topic', topic || '新的红人候选'],
        说明: '先出检索计划（不建任务、一次请求都不发），确认后才提交；这一步只跑第一段。',
      }

    case 'pricing': {
      /* 两个数缺一个都不算——空 argv 的算价调用只会让模型回"我算了一下"。
       * 缺什么由「能力建议.需要参数」与「判据」写清，这里不给动作。 */
      if (quote === null || avgViews === null) return null
      return {
        tool: 'kol_calc',
        argv: ['--quote', String(quote), '--avgViews', String(avgViews)],
        说明: '按近 10 条均播算 CPM 再对照基准判贵不贵（分母用均播，不用粉丝数）。',
      }
    }

    case 'report': {
      /* 报告 = 聚合结论，不是"翻检索历史"。按问句选聚合对象：
       * 口碑/舆情/提及段 → brand mentions；其余（声量、份额、复盘）→ SOV 总览。 */
      if (!brandId) return null
      const wantsMentions = /舆情|评价|口碑|提及|评论|reddit|论坛|风评|反馈|怎么说/i.test(question)
      if (wantsMentions) {
        return {
          tool: 'daniel_run',
          argv: ['mentions', 'jobs', '--brand', brandId, '--limit', '10'],
          说明: '报告的舆情段用品牌提及：先取这个品牌最近的提及任务与汇总（读）；声量段再补 SOV。',
        }
      }
      return {
        tool: 'daniel_run',
        argv: ['sov', 'overview', '--brand', brandId],
        说明: '报告的声量段用 SOV：先取这个品牌与竞品的声量份额总览（读）；舆情段再补品牌提及。',
      }
    }

    default:
      return null
  }
}
