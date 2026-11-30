/**
 * L2 语义路由：把候选节点交给模型选。
 *
 * 为什么需要：词法路由在同义改写（46%）与模糊需求（18%）上到顶，且无法区分
 * "租房合同"和"红人合同"——这需要上下文语义，不是参数能调的。
 *
 * 设计：只在 L1 低置信时调用；模型只做"从给定候选里选"，不允许编新编号。
 */
const ENDPOINT = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/chat/completions'
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat'

/** 是否具备调用条件。 */
export function semanticReady () {
  return Boolean(process.env.DEEPSEEK_API_KEY || process.env.DSH_LLM_API_KEY)
}

function key () {
  return process.env.DEEPSEEK_API_KEY || process.env.DSH_LLM_API_KEY
}

/** 候选清单压成一行一个，省 token 也少歧义。 */
export function catalog (dict) {
  return dict.map(c => `${c.id} | ${c.name} | ${(c.keywords ?? []).slice(0, 6).join(',')}`).join('\n')
}

/**
 * 让模型在候选中选 top3。
 * @param {string} utterance 用户原话
 * @param {Array} dict 能力字典
 * @param {{timeoutMs?:number}} [opts] 超时
 * @returns {Promise<{ids:string[],missing:string[],reason:string,raw?:string}>}
 */
export async function semanticRoute (utterance, dict, opts = {}) {
  if (!semanticReady()) throw new Error('没有模型凭据：设置 DEEPSEEK_API_KEY 或 DSH_LLM_API_KEY')
  const system = [
    '你是 KOL 红人业务的路由分类器。',
    '下面每行是一个能力：编号 | 名称 | 关键词。',
    '任务：判断用户这句话最可能落在哪 1–3 个能力上。',
    '硬规则：',
    '1) 只能从给定编号里选，不许编造；',
    '2) 如果这句话与红人业务无关（天气、写代码、订票、租房合同、法律条款翻译等），返回空数组；',
    '3) 如果信息不足但有业务意图，选最接近的并列出缺少的关键信息；',
    '4) 只要不是无关问题，**必须给 2–3 个候选**，按可能性从高到低排，第一个是首选；只给 1 个视为不合格；',
    '5) 一句话里有多步的，选用户"当下要动手"的那一步，不要选前置准备；',
    '6) 只输出 JSON：{"ids":["2.1"],"missing":["市场"],"reason":"一句话"}。',
    '',
    catalog(dict),
  ].join('\n')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000)
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: utterance },
        ],
      }),
    })
    if (!res.ok) throw new Error(`模型返回 ${res.status}`)
    const data = await res.json()
    const text = data.choices?.[0]?.message?.content ?? '{}'
    const parsed = JSON.parse(text)
    const valid = new Set(dict.map(c => c.id))
    const ids = (parsed.ids ?? []).filter(id => valid.has(id)).slice(0, 3)
    return { ids, missing: parsed.missing ?? [], reason: parsed.reason ?? '', raw: text }
  } finally {
    clearTimeout(timer)
  }
}
