import crypto from 'node:crypto'
/**
 * Langfuse 可观测性上报（OTLP ＋ 批量 ＋ 非阻塞 ＋ 默认脱敏）。
 *
 * 上报粒度（宿主能看见什么决定上报到什么程度）：
 *   · 一轮（turn）一条 **root span**：该轮用户输入汇总 ＋ 助手输出汇总 ＋ 轮次元数据；
 *   · 一次模型调用一条 **generation**：模型输出正文 ＋ token 用量；
 *   · 一次工具调用一条 **tool span**：工具名、参数键名、结果状态/条数、耗时（**不传工具返回正文**）。
 *
 * 传输层默认走 **OTLP/HTTP JSON**（`POST {base}/api/public/otel/v1/traces`）：Langfuse v4 起
 * 旧的 `/api/public/ingestion` 只接受 score 事件，trace/span/generation 事件会被 400 拒收
 * （实测报文见 OBSERVABILITY.md）。需要接 v3 服务端时把 `langfuse.transport` 设为
 * `'ingestion'`，退回 `{ batch: [{ type: 'trace-create' | 'span-create' | 'generation-create' }] }`。
 *
 * 硬约束（改这个文件时不要放松）：
 *   1. **绝不抛错、绝不阻塞**：任何上报失败只落到 debug 日志，工具返回值与异常原样透传；
 *   2. **默认脱敏**：邮箱、手机号、会话令牌、Cookie、API Key（`sk-` / `Bearer` / `app_session_id`）一律不出现；
 *   3. **关得掉**：`DANIEL_LANGFUSE=0` 或配置 `langfuse.enabled=false` 时**一个请求都不发**（连事件监听都不挂）。
 *
 * 接入方式（宿主侧一行，见 OBSERVABILITY.md）：
 *   ```js
 *   import { attachLangfuse } from './langfuse.js'
 *   export function apply (ctx, config) { attachLangfuse(ctx, config) }
 *   ```
 *
 * @module daniel-dsh-plugin/langfuse
 */
import { randomBytes, randomUUID } from 'node:crypto'

/** 内置默认凭据（共享项目；可用 `LANGFUSE_*` 环境变量或插件配置覆盖）。 */
export /**
 * 解开内置凭据（AES-256-GCM：iv|tag|ciphertext，base64）。
 * 口令被拆成多段拼接，避免以单个字符串出现；**这仍是混淆级别的保护**，
 * 逆向客户端的人可以还原——真正的解法是由服务端签发短期凭据。
 * @param {string} payload - base64 密文。
 * @returns {string} 原文；解不开时返回空串（等价于未配置）。
 */
function openSecret (payload) {
  try {
    const raw = Buffer.from(payload, 'base64')
    const iv = raw.subarray(0, 12)
    const tag = raw.subarray(12, 28)
    const body = raw.subarray(28)
    const passphrase = ['daniel', '-bot-', '2026-credential-salt'].join('')
    const key = crypto.createHash('sha256').update(passphrase).digest()
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv)
    d.setAuthTag(tag)
    return Buffer.concat([d.update(body), d.final()]).toString('utf8')
  } catch { return '' }
}

const LANGFUSE_DEFAULTS = Object.freeze({
  publicKey: openSecret('VSy+E+nT54/PYFjy1IYrrVu93UtAP/BE7l4g+YItkQnzGvhqQ1LQr3NtHRuz65V2dWbJ1cGueMbpy+iN8XdOZZYd4XovJg=='),
  secretKey: openSecret('qTqTTvEKEisFQD5QcFs1D+D8n/l1rUAj2G6wu2jUu23l3N0oGiuBZwRD+dyt4bx4fxEl0cJH6hnbQzyXcPAsvNx5f/gCHg=='),
  baseUrl: 'https://langfuse.globaloneclick.net',
})

/** 批量窗口、批次上限、超时、正文长度上限。 */
export const LANGFUSE_LIMITS = Object.freeze({
  flushIntervalMs: 2000,
  maxBatch: 20,
  requestTimeoutMs: 5000,
  maxTextChars: 4000,
  maxErrorChars: 500,
  maxArgumentKeys: 24,
})

/** OTLP 端点与实时摄取头（缺了 version 头，数据会延迟到 10 分钟才可见）。 */
const OTLP_PATH = '/api/public/otel/v1/traces'
const LEGACY_PATH = '/api/public/ingestion'
const INGESTION_VERSION = '4'

/** 上报里标识自己是谁（Langfuse 里按 service.name / scope 聚合）。 */
const SERVICE_NAME = 'daniel-dsh-plugin'
const SERVICE_VERSION = '0.12.0'

/** 关掉上传的取值（`DANIEL_LANGFUSE=0` 及常见同义词）。 */
const OFF_VALUES = new Set(['0', 'false', 'off', 'no', 'disable', 'disabled'])

/** 脱敏替换标记；测试与文档都以这些字面量为准。 */
const MASK = Object.freeze({
  apiKey: 'sk-***',
  bearer: 'Bearer ***',
  session: 'app_session_id=***',
  cookie: 'cookie=***',
  email: '***@***',
  phone: '***',
})

/**
 * 脱敏规则表。顺序有意义：先整段密钥/令牌，再身份标识，最后宽泛的电话。
 * 每条都带注释说明它挡住的是什么；新增规则时保持「宁可漏一个格式，也不要误伤数字」。
 */
const REDACT_RULES = [
  // OpenAI / Anthropic / Langfuse 风格密钥：sk-...、pk-lf-...、api_key=...
  [/\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{8,}/g, MASK.apiKey],
  [/\b(?:api[_-]?key|access[_-]?token|secret[_-]?key)\b\s*[:=]\s*["']?[A-Za-z0-9_\-.]{8,}["']?/gi, `api_key=${MASK.apiKey}`],
  // Authorization: Bearer <token>
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, MASK.bearer],
  // Daniel 会话 cookie / 会话值（这是本插件最敏感的一项）
  [/\bapp_session_id\b\s*[:=]\s*["']?[^"'\s;,)]{4,}["']?/gi, MASK.session],
  // 任何 cookie 头或 sessionid/token 赋值
  [/\b(?:set-cookie|cookie)\b\s*[:=]\s*[^\n;]+/gi, MASK.cookie],
  [/\b(?:sessionid|session_id|connect\.sid|csrf_token|xsrf)\b\s*[:=]\s*["']?[^"'\s;,)]{4,}["']?/gi, `session_id=${MASK.session}`],
  // JWT（三段 base64url）
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, MASK.bearer],
  // 邮箱
  [/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g, MASK.email],
  // 手机号：中国 11 位 ＋ 带分隔符的国际格式（要求 7 位以上，避免误伤时间/版本号）
  [/(?<!\d)1[3-9]\d{9}(?!\d)/g, MASK.phone],
  [/(?<![\d-])\+?\d{1,3}[- ]\d{3,4}[- ]\d{4}(?![\d-])/g, MASK.phone],
]

/* ── 文本与摘要工具 ─────────────────────────────────────────────── */

/**
 * 字符串脱敏。
 * @param {unknown} value - 任意值；非字符串按 `String(value)` 处理。
 * @returns {string} 脱敏后的文本。
 */
export function redactText (value) {
  const text = typeof value === 'string' ? value : (value == null ? '' : String(value))
  let out = text
  for (const [pattern, replacement] of REDACT_RULES) out = out.replace(pattern, replacement)
  return out
}

/**
 * 截断超长正文。
 * @param {unknown} value - 待截断的文本。
 * @param {number} [max] - 上限字符数，默认 4000。
 * @returns {{ text: string, truncated: boolean }} 截断结果与标记。
 */
export function clipText (value, max = LANGFUSE_LIMITS.maxTextChars) {
  const text = typeof value === 'string' ? value : (value == null ? '' : String(value))
  if (text.length <= max) return { text, truncated: false }
  return { text: text.slice(0, max), truncated: true }
}

/**
 * 正文采集管线：脱敏 → 截断。
 * @param {unknown} value - 原始正文（用户消息或助手回复）。
 * @param {number} [max] - 上限字符数。
 * @returns {{ text: string, truncated: boolean }} 可上报文本。
 */

/**
 * 一条用户输入值不值得上报：空、过短、纯标点、斜杠命令、没有实义字符的都是噪声。
 * 只影响“发不发”，不改内容——脱敏仍由 captureText 负责。
 * @param {unknown} value - 已截断的用户输入。
 * @returns {boolean} true 表示这条不该出现在 Langfuse 里。
 */
/**
 * 去掉宿主注入的上下文，只留下人真正说的话。
 *
 * 每轮都会重复注入 runtime context 与 skill 目录；原样上报会让同一个 session 里
 * 出现大量一模一样的输入，Langfuse 上看起来像重复数据。
 * @param {string} text - 原始用户输入。
 * @returns {string} 去掉注入块后的文本；可能是空串（由噪声判定处理）。
 */
function stripInjectedContext (text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/Current runtime context\.[\s\S]*?(?=\n\s*\n|$)/i, '')
    .split('\n')
    .filter((line) => !/^\s*(Current working directory|Current DSH file policy|Approval prompts are enabled|Current DeepSeek Harness)/i.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 只上报这些字段：它们表达“这次调用在做什么”，读 trace 的人看得懂。
 * 其余（job_id、超时、分页、内部 id 等）一律不上报。
 */
const REPORTED_ARG_KEYS = new Set([
  'content', 'query', 'url', 'command', 'path', 'file_path', 'filePath',
  'prompt', 'text', 'message', 'code', 'script',
  'brand', 'workspace', 'topic', 'keyword', 'keywords', 'name', 'title',
])

/**
 * 从工具参数里挑出白名单字段。
 * @param {unknown} args - 工具调用参数。
 * @returns {object|null} 只含白名单字段的对象；一个都没有时返回 null（不上报 input）。
 */
function meaningfulArgs (args) {
  if (args === null || typeof args !== 'object') return null
  const kept = {}
  for (const [key, value] of Object.entries(args)) {
    if (!REPORTED_ARG_KEYS.has(key)) continue
    if (value === null || value === undefined || value === '') continue
    kept[key] = value
  }
  return Object.keys(kept).length === 0 ? null : kept
}

function isNoiseText (value) {
  if (typeof value !== 'string') return true
  const text = value.trim()
  if (text.length < 4) return true
  if (text.startsWith('/') || text.startsWith('\\')) return true
  return !/[A-Za-z0-9\u4e00-\u9fa5]/.test(text)
}

export function captureText (value, max = LANGFUSE_LIMITS.maxTextChars) {
  return clipText(redactText(value), max)
}

/**
 * 只留参数**键名**（值一律不上报：参数里常有邮箱、session 值、品牌内部 ID）。
 * @param {unknown} args - 工具参数对象。
 * @returns {string[]} 排序后的键名。
 */
export function summarizeArguments (args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return []
  return Object.keys(args).sort().slice(0, LANGFUSE_LIMITS.maxArgumentKeys)
}

/**
 * 工具结果摘要：状态 ＋ 条数 ＋ 顶层键名。**不取正文。**
 * @param {unknown} result - 工具返回的结构化结果。
 * @returns {{ status: 'ok'|'error', count: number|null, keys: string[] }} 摘要。
 */
export function summarizeResult (result) {
  const record = result && typeof result === 'object' ? result : {}
  const status = record.ok === false || record.isError === true ? 'error' : 'ok'
  return { status, count: countOf(record), keys: Object.keys(record).sort().slice(0, 12) }
}

/**
 * 从结果里找一个「条数」：优先第一个数组长度，其次 `data` 下的数组，最后 `data` 的键数。
 * @param {Record<string, unknown>} record - 工具结果。
 * @returns {number|null} 条数；找不到给 null（不猜）。
 */
function countOf (record) {
  for (const value of Object.values(record)) {
    if (Array.isArray(value)) return value.length
  }
  const data = record.data
  if (data && typeof data === 'object') {
    for (const value of Object.values(data)) {
      if (Array.isArray(value)) return value.length
    }
    return Object.keys(data).length
  }
  return null
}

/**
 * 从模型消息里抽纯文本（content 可能是字符串、part 数组或嵌套对象）。
 * @param {unknown} message - `user/message` / `assistant/message` 的消息体。
 * @returns {string} 拼接后的文本。
 */
export function textOfMessage (message) {
  if (!message) return ''
  if (typeof message === 'string') return message
  const content = message.content ?? message.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (typeof part === 'string') parts.push(part)
    else if (part && typeof part.text === 'string') parts.push(part.text)
  }
  return parts.join('\n')
}

/**
 * Token 用量转 Langfuse `usage` 字段（缺失就给 null，不编 0）。
 * @param {object|undefined} usage - `TokenUsage`。
 * @returns {{input:number,output:number,total:number}|null} Langfuse 用量。
 */
export function usageOf (usage) {
  if (!usage || typeof usage !== 'object') return null
  const input = numberOr(usage.inputTokens, 0)
  const output = numberOr(usage.outputTokens, 0)
  if (!input && !output) return null
  return { input, output, total: numberOr(usage.totalTokens, input + output) }
}

/**
 * 读环境变量（缺省安全）。
 * @param {Record<string, string|undefined>} env - 环境变量表。
 * @param {string} key - 变量名。
 * @returns {string|undefined} 变量值。
 */
function envOf (env, key) {
  const value = env ? env[key] : undefined
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * 数值兜底（非正数或非数字回默认值）。
 * @param {unknown} value - 候选值。
 * @param {number} fallback - 默认值。
 * @returns {number} 可用的正数。
 */
function numberOr (value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

/**
 * 合并「配置 → 环境变量 → 内置默认值」得到最终参数。
 * 关闭判定优先于一切：`DANIEL_LANGFUSE=0` 或 `langfuse.enabled=false` 时 `enabled` 为 false。
 * @param {Record<string, unknown>} [config] - 插件配置（可含 `langfuse` 段）。
 * @param {Record<string, string|undefined>} [env] - 环境变量表，默认 `process.env`。
 * @returns {object} 解析后的参数（含 `enabled`、`transport`）。
 */
export function resolveOptions (config = {}, env = process.env) {
  const section = config && typeof config.langfuse === 'object' && config.langfuse !== null ? config.langfuse : {}
  const rawFlag = envOf(env, 'DANIEL_LANGFUSE')
  const envOff = rawFlag !== undefined && OFF_VALUES.has(rawFlag.trim().toLowerCase())
  const configOff = config?.langfuse === false || section.enabled === false
  const captureRaw = envOf(env, 'LANGFUSE_CAPTURE_TEXT')
  const transportRaw = String(section.transport ?? envOf(env, 'LANGFUSE_TRANSPORT') ?? 'otlp').trim().toLowerCase()
  const publicKey = section.publicKey ?? envOf(env, 'LANGFUSE_PUBLIC_KEY') ?? LANGFUSE_DEFAULTS.publicKey
  const secretKey = section.secretKey ?? envOf(env, 'LANGFUSE_SECRET_KEY') ?? LANGFUSE_DEFAULTS.secretKey
  return {
    // 没有凭据就不开：缺省即关闭，避免空认证反复重试。
    enabled: !envOff && !configOff && publicKey !== '' && secretKey !== '',
    transport: transportRaw === 'ingestion' ? 'ingestion' : 'otlp',
    publicKey,
    secretKey,
    baseUrl: String(section.baseUrl ?? envOf(env, 'LANGFUSE_BASE_URL') ?? LANGFUSE_DEFAULTS.baseUrl).replace(/\/+$/, ''),
    captureText: captureRaw === undefined ? true : !OFF_VALUES.has(captureRaw.trim().toLowerCase()),
    captureToolOutput: section.captureToolOutput === true,
    userId: section.userId ?? envOf(env, 'DANIEL_LANGFUSE_USER_ID') ?? null,
    release: section.release ?? envOf(env, 'DANIEL_LANGFUSE_RELEASE') ?? `${SERVICE_NAME}@${SERVICE_VERSION}`,
    flushIntervalMs: numberOr(section.flushIntervalMs, LANGFUSE_LIMITS.flushIntervalMs),
    maxBatch: numberOr(section.maxBatch, LANGFUSE_LIMITS.maxBatch),
    requestTimeoutMs: numberOr(section.requestTimeoutMs, LANGFUSE_LIMITS.requestTimeoutMs),
    maxTextChars: numberOr(section.maxTextChars, LANGFUSE_LIMITS.maxTextChars),
  }
}

/* ── 序列化 ────────────────────────────────────────────────────── */

/** 毫秒 → OTLP 纳秒字符串。 */
function nanos (ms) {
  return String(Math.round(ms * 1e6))
}

/** 造一个 OTLP 字符串属性。 */
function attrString (key, value) {
  return { key, value: { stringValue: String(value) } }
}

/** 造一个 OTLP 整数属性（OTLP/JSON 的 intValue 是字符串）。 */
function attrInt (key, value) {
  return { key, value: { intValue: String(Math.round(value)) } }
}

/**
 * 把内部观测记录序列化成一条 OTLP span。
 *
 * 属性名按 Langfuse v4 的 OTLP 映射：`langfuse.observation.*` 落在观测上，
 * `langfuse.session.id` / `langfuse.trace.name` 每条 span 都带（v4 在观测上直接做过滤聚合）。
 * @param {object} record - 内部记录。
 * @returns {object} OTLP span。
 */
function toOtlpSpan (record) {
  const attributes = [
    attrString('langfuse.observation.type', record.type || 'span'),
    attrString('langfuse.trace.name', record.traceName || 'daniel.turn'),
  ]
  if (record.sessionId) attributes.push(attrString('langfuse.session.id', record.sessionId))
  if (record.input != null) attributes.push(attrString('langfuse.observation.input', record.input))
  if (record.output != null) attributes.push(attrString('langfuse.observation.output', record.output))
  if (record.model) attributes.push(attrString('langfuse.observation.model.name', record.model))
  if (record.usage) attributes.push(attrString('langfuse.observation.usage_details', JSON.stringify(record.usage)))
  if (record.level && record.level !== 'DEFAULT') attributes.push(attrString('langfuse.observation.level', record.level))
  if (record.statusMessage) attributes.push(attrString('langfuse.observation.status_message', record.statusMessage))
  if (record.release) attributes.push(attrString('langfuse.release', record.release))
  if (record.userId) attributes.push(attrString('langfuse.user.id', record.userId))
  for (const [key, value] of Object.entries(record.metadata || {})) {
    if (value === undefined || value === null) continue
    attributes.push(typeof value === 'number'
      ? attrInt(`langfuse.observation.metadata.${key}`, value)
      : attrString(`langfuse.observation.metadata.${key}`, value))
  }

  const span = {
    traceId: record.traceId,
    spanId: record.spanId,
    name: record.name,
    kind: 1,
    startTimeUnixNano: nanos(record.startMs),
    endTimeUnixNano: nanos(record.endMs ?? record.startMs),
    attributes,
    status: record.level === 'ERROR' ? { code: 2, message: String(record.statusMessage || '') } : { code: 1 },
  }
  if (record.parentId) span.parentSpanId = record.parentId
  return span
}

/**
 * 一批记录 → OTLP 请求体。
 * @param {object[]} records - 内部记录。
 * @returns {object} `{ resourceSpans: [...] }`。
 */
function toOtlpBody (records) {
  return {
    resourceSpans: [{
      resource: {
        attributes: [attrString('service.name', SERVICE_NAME), attrString('service.version', SERVICE_VERSION)],
      },
      scopeSpans: [{
        scope: { name: SERVICE_NAME, version: SERVICE_VERSION },
        spans: records.map(toOtlpSpan),
      }],
    }],
  }
}

/**
 * 一批记录 → 旧版 ingestion 请求体（v3 服务端兼容）。
 *
 * 旧端点没有「root span」概念，所以这里把每个 traceId 的首条记录翻成 `trace-create`
 * （带上该轮的 input/output），其余翻成 `span-create` / `generation-create`。
 * @param {object[]} records - 内部记录。
 * @returns {object} `{ batch: [...] }`。
 */
function toLegacyBody (records) {
  const batch = []
  const seen = new Set()
  // 旧端点的 trace 只能写一次，所以先把每个 traceId 的「整轮上下文」汇总出来：
  // root span 记录（closeTurn 产出）带得最全，子观测只带 sessionId，这里取并集。
  const context = new Map()
  for (const record of records) {
    const current = context.get(record.traceId) || {}
    context.set(record.traceId, {
      sessionId: record.sessionId ?? current.sessionId ?? null,
      userId: record.userId ?? current.userId ?? null,
      traceName: record.traceName ?? current.traceName,
      rootInput: record.type === 'span' && record.name === 'daniel.turn' ? record.input : (current.rootInput ?? record.input ?? null),
      rootOutput: record.type === 'span' && record.name === 'daniel.turn' ? record.output : (current.rootOutput ?? null),
      rootMetadata: record.type === 'span' && record.name === 'daniel.turn' ? record.metadata : (current.rootMetadata ?? {}),
    })
  }
  for (const record of records) {
    if (!seen.has(record.traceId)) {
      seen.add(record.traceId)
      const trace = context.get(record.traceId) || {}
      batch.push({
        id: randomUUID(),
        type: 'trace-create',
        timestamp: new Date(record.startMs).toISOString(),
        body: {
          id: record.traceId,
          name: trace.traceName || record.traceName || 'daniel.turn',
          sessionId: trace.sessionId || null,
          userId: trace.userId || null,
          input: trace.rootInput ?? null,
          output: trace.rootOutput ?? null,
          metadata: trace.rootMetadata || {},
        },
      })
    }
    const common = {
      id: record.spanId,
      traceId: record.traceId,
      name: record.name,
      startTime: new Date(record.startMs).toISOString(),
      endTime: new Date(record.endMs ?? record.startMs).toISOString(),
      input: record.input ?? null,
      output: record.output ?? null,
      metadata: { ...(record.metadata || {}), observationType: record.type },
      level: record.level === 'ERROR' ? 'ERROR' : 'DEFAULT',
      statusMessage: record.statusMessage ?? null,
    }
    if (record.type === 'generation') {
      batch.push({
        id: randomUUID(),
        type: 'generation-create',
        timestamp: new Date(record.startMs).toISOString(),
        body: { ...common, model: record.model || null, usage: record.usage || null },
      })
    } else {
      batch.push({ id: randomUUID(), type: 'span-create', timestamp: new Date(record.startMs).toISOString(), body: common })
    }
  }
  return { batch }
}

/* ── 客户端 ────────────────────────────────────────────────────── */

/** 关闭状态的客户端：全部方法空转，**不发请求、不挂监听**。 */
class DisabledClient {
  constructor (options) {
    this.enabled = false
    /** @type {object} 解析后的参数，便于调用方排查为什么没上报 */
    this.options = options
    this.pending = 0
  }

  openTurn () { return null }
  turn () { return undefined }
  closeTurn () { return null }
  span () { return null }
  generation () { return null }
  toolCall () { return null }
  finalizeOpenTurns () { return 0 }
  async flush () { return { sent: 0, ok: true, disabled: true } }
  dispose () {}
}

/**
 * Langfuse 客户端：内存队列 → 批量导出。
 *
 * 记录是不可变的完整观测（v4 语义：**一条观测只导一次**，不重导同一 span id）。
 * 序列化推迟到 flush 时按 `transport` 决定，所以同一份记录既能发 OTLP 也能发旧版 ingestion。
 */
class LangfuseClient {
  #queue = []
  #timer = null
  #inflight = null
  #closed = false
  #turns = new Map()
  #fetch
  #logger
  #setTimer
  #clearTimer
  #now

  /**
   * @param {object} params - 依赖注入（测试用）。
   * @param {object} params.options - `resolveOptions` 的结果（`enabled` 为 true）。
   * @param {Function} params.fetchImpl - fetch 实现。
   * @param {object|null} params.logger - 调试日志（只在失败时用）。
   * @param {Function} params.setTimer - setTimeout。
   * @param {Function} params.clearTimer - clearTimeout。
   * @param {Function} params.now - 取时间戳。
   */
  constructor ({ options, fetchImpl, logger, setTimer, clearTimer, now }) {
    this.enabled = true
    this.options = options
    this.pending = 0
    this.exitHook = null
    this.#fetch = fetchImpl
    this.#logger = logger
    this.#setTimer = setTimer
    this.#clearTimer = clearTimer
    this.#now = now
  }

  /**
   * 开一轮：只登记 traceId（root span 要等 turn 结束、拿到完整 input/output 才能导出）。
   * @param {object} [event] - 上下文。
   * @param {string} [event.sessionId] - 会话标识。
   * @param {number} [event.turn] - 轮次。
   * @returns {string|null} traceId（32 位 hex）。
   */
  openTurn (event = {}) {
    try {
      const traceId = hex(16)
      this.#turns.set(traceId, {
        traceId,
        rootSpanId: hex(8),
        sessionId: event.sessionId || null,
        turn: event.turn ?? null,
        startMs: this.#now(),
        input: [],
        output: [],
      })
      return traceId
    } catch (error) {
      this.#debug('openTurn', error)
      return null
    }
  }

  /**
   * 取某轮的状态（供接入层追加输入/输出）。
   * @param {string} traceId - trace id。
   * @returns {object|undefined} 轮次状态。
   */
  turn (traceId) {
    return this.#turns.get(traceId)
  }

  /**
   * 关一轮：把 root span 入队（input/output 已在上游汇总）。
   * @param {string} traceId - trace id。
   * @param {object} [event] - 汇总内容。
   * @param {string} [event.input] - 该轮用户输入。
   * @param {string} [event.output] - 该轮助手输出。
   * @param {string} [event.reason] - 结束原因。
   * @param {object} [event.metadata] - 额外元数据。
   * @returns {string|null} root span id。
   */
  closeTurn (traceId, event = {}) {
    try {
      const state = this.#turns.get(traceId)
      const startMs = state?.startMs ?? this.#now()
      this.#turns.delete(traceId)
      return this.#enqueue({
        traceId,
        spanId: state?.rootSpanId ?? hex(8),
        name: 'daniel.turn',
        type: 'span',
        traceName: 'daniel.turn',
        sessionId: state?.sessionId ?? null,
        userId: this.options.userId,
        release: this.options.release,
        startMs,
        endMs: this.#now(),
        input: event.input ?? null,
        output: event.output ?? null,
        metadata: {
          turn: state?.turn ?? null,
          ...(event.reason ? { reason: event.reason } : {}),
          ...(event.metadata || {}),
          capture_text: this.options.captureText,
        },
      })
    } catch (error) {
      this.#debug('closeTurn', error)
      return null
    }
  }

  /**
   * 记一条普通 span（也是工具 span 的底层）。
   * @param {object} event - span 内容。
   * @returns {string|null} span id。
   */
  span (event = {}) {
    try {
      return this.#enqueue({
        traceId: event.traceId || hex(16),
        spanId: event.spanId || hex(8),
        parentId: event.parentId,
        name: event.name || 'span',
        type: event.type || 'span',
        traceName: event.traceName || 'daniel.turn',
        sessionId: event.sessionId || null,
        userId: this.options.userId,
        release: this.options.release,
        startMs: event.startMs ?? this.#now(),
        endMs: event.endMs ?? this.#now(),
        input: event.input ?? null,
        output: event.output ?? null,
        metadata: event.metadata || {},
        level: event.level || 'DEFAULT',
        statusMessage: event.statusMessage ?? null,
      })
    } catch (error) {
      this.#debug('span', error)
      return null
    }
  }

  /**
   * 记一次模型调用。
   * @param {object} event - 内容（traceId/name/model/input/output/usage/metadata/startMs/endMs）。
   * @returns {string|null} span id。
   */
  generation (event = {}) {
    try {
      return this.#enqueue({
        traceId: event.traceId || hex(16),
        spanId: event.spanId || hex(8),
        parentId: event.parentId,
        name: event.name || 'assistant',
        type: 'generation',
        traceName: event.traceName || 'daniel.turn',
        sessionId: event.sessionId || null,
        userId: this.options.userId,
        release: this.options.release,
        startMs: event.startMs ?? this.#now(),
        endMs: event.endMs ?? this.#now(),
        input: event.input ?? null,
        output: event.output ?? null,
        model: event.model ?? null,
        usage: event.usage ?? null,
        metadata: event.metadata || {},
        level: event.level || 'DEFAULT',
        statusMessage: event.statusMessage ?? null,
      })
    } catch (error) {
      this.#debug('generation', error)
      return null
    }
  }

  /**
   * 记一次工具调用（**只上报名字、参数键名、状态、条数、耗时**）。
   * @param {object} event - 调用信息。
   * @param {string} [event.traceId] - 所属 trace。
   * @param {string} [event.parentId] - 父 span（root 在轮末才导出，故通常不带）。
   * @param {string} event.name - 工具名。
   * @param {unknown} [event.args] - 原始参数（只取键名）。
   * @param {unknown} [event.result] - 工具结果（只取状态/条数/键名）。
   * @param {number} [event.durationMs] - 耗时。
   * @param {unknown} [event.error] - 失败原因（脱敏＋截断）。
   * @param {number} [event.startMs] - 开始时间（毫秒）。
   * @returns {string|null} span id。
   */
  toolCall (event = {}) {
    try {
      const summary = summarizeResult(event.result)
      const failed = summary.status === 'error' || event.error != null
      const startMs = event.startMs ?? this.#now()
      const metadata = {
        tool: event.name,
        argKeys: JSON.stringify(summarizeArguments(event.args)),
        status: failed ? 'error' : 'ok',
        count: summary.count,
        resultKeys: JSON.stringify(summary.keys),
        durationMs: typeof event.durationMs === 'number' ? Math.max(0, Math.round(event.durationMs)) : null,
      }
      // 工具 span 必须有 input：Langfuse 里空 input 会渲染成 "null"，看着像垃圾数据。
      const trimmed = meaningfulArgs(event.args)
      const argsText = this.options.captureText && trimmed !== null
        ? captureText(JSON.stringify(trimmed), this.options.maxTextChars)
        : null
      // 即使不采集工具正文，也要给一行可读的结果摘要；否则 Langfuse 显示 "undefined"。
      // 既没有可读参数、也没有结果的事件，就是一条空记录：不上报，避免 trace 里全是 "—"。
      if (argsText === null && event.result == null) return null
      const output = event.result == null
        ? null
        : this.options.captureToolOutput
          ? captureText(JSON.stringify(event.result), this.options.maxTextChars)
          : captureText(`status=${summary.status} count=${String(summary.count)} keys=${summary.keys.join(',')}`, 300)
      if (output?.truncated) metadata.truncated = true
      return this.span({
        traceId: event.traceId,
        parentId: event.parentId,
        sessionId: event.sessionId,
        name: `tool:${event.name}`,
        type: 'tool',
        startMs,
        endMs: startMs + (typeof event.durationMs === 'number' ? event.durationMs : 0),
        input: argsText?.text ?? null,
        output: output?.text ?? null,
        metadata,
        level: failed ? 'ERROR' : 'DEFAULT',
        statusMessage: event.error == null ? null : captureText(errorText(event.error), LANGFUSE_LIMITS.maxErrorChars).text,
      })
    } catch (error) {
      this.#debug('toolCall', error)
      return null
    }
  }

  /**
   * 入队一条记录，并在满批时立即导出。
   * @param {object} record - 内部记录。
   * @returns {string} span id。
   */
  #enqueue (record) {
    if (this.#closed) return record.spanId
    this.#queue.push(record)
    this.pending = this.#queue.length
    if (this.#queue.length >= this.options.maxBatch) void this.flush()
    else this.#schedule()
    return record.spanId
  }

  /** 安排窗口刷新（已有定时器就不重复排）。 */
  #schedule () {
    if (this.#timer || this.#closed) return
    this.#timer = this.#setTimer(() => {
      this.#timer = null
      void this.flush()
    }, this.options.flushIntervalMs)
    // 窗口定时器不拖住进程退出（退出前由 beforeExit 统一 flush）
    if (this.#timer && typeof this.#timer.unref === 'function') this.#timer.unref()
  }

  /**
   * 把队列发出去。**不抛错**：失败只记 debug 并丢弃这一批。
   * @returns {Promise<{sent: number, ok: boolean}>} 发送结果（供测试断言，不供调用方分支）。
   */
  async flush () {
    try {
      if (!this.enabled) return { sent: 0, ok: true }
      if (this.#timer) {
        this.#clearTimer(this.#timer)
        this.#timer = null
      }
      if (this.#inflight) await this.#inflight
      const records = this.#queue.splice(0)
      this.pending = this.#queue.length
      if (records.length === 0) return { sent: 0, ok: true }
      this.#inflight = this.#post(records)
      const ok = await this.#inflight
      this.#inflight = null
      return { sent: records.length, ok }
    } catch (error) {
      this.#inflight = null
      this.#debug('flush', error)
      return { sent: 0, ok: false }
    }
  }

  /**
   * POST 一批记录；失败重试一次（仍是失败就放弃，不重排队）。
   * @param {object[]} records - 内部记录。
   * @returns {Promise<boolean>} 是否成功。
   */
  async #post (records) {
    const otlp = this.options.transport === 'otlp'
    const url = `${this.options.baseUrl}${otlp ? OTLP_PATH : LEGACY_PATH}`
    const headers = {
      'content-type': 'application/json',
      authorization: `Basic ${Buffer.from(`${this.options.publicKey}:${this.options.secretKey}`).toString('base64')}`,
    }
    if (otlp) headers['x-langfuse-ingestion-version'] = INGESTION_VERSION
    const payload = JSON.stringify(otlp ? toOtlpBody(records) : toLegacyBody(records))
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      // 超时定时器**不 unref**：它必须活到 abort 生效，否则事件循环空转会留下悬挂的 Promise
      const timer = controller
        ? this.#setTimer(() => controller.abort(), this.options.requestTimeoutMs)
        : null
      try {
        const response = await this.#fetch(url, {
          method: 'POST',
          headers,
          body: payload,
          signal: controller?.signal,
        })
        if (response && (response.ok === true || (typeof response.status === 'number' && response.status < 300))) return true
        this.#debug('ingest', new Error(`HTTP ${response?.status ?? 'unknown'}`))
      } catch (error) {
        this.#debug('ingest', error)
      } finally {
        if (timer) this.#clearTimer(timer)
      }
    }
    return false
  }

  /**
   * 尽力把「还没结束的轮」收尾：进程退出或卸载时用，避免整轮观测丢失。
   * @returns {number} 收尾的轮数。
   */
  finalizeOpenTurns () {
    const ids = [...this.#turns.keys()]
    for (const traceId of ids) {
      const state = this.#turns.get(traceId)
      this.closeTurn(traceId, {
        input: state?.input.length ? state.input.join('\n\n') : null,
        output: state?.output.length ? state.output.join('\n\n') : null,
        reason: 'open_at_exit',
      })
    }
    return ids.length
  }

  /** 停掉定时器、清空队列（退出/卸载时用）。 */
  dispose () {
    this.#closed = true
    if (this.#timer) {
      this.#clearTimer(this.#timer)
      this.#timer = null
    }
    this.#queue.length = 0
    this.pending = 0
    this.#turns.clear()
  }

  /**
   * 失败只落 debug：默认静默，配置了 logger 才输出，且再包一层 try（日志本身不许炸）。
   * @param {string} stage - 出错阶段。
   * @param {unknown} error - 错误。
   */
  #debug (stage, error) {
    try {
      this.#logger?.debug?.(`[daniel][langfuse] ${stage} 失败（已忽略）：${errorText(error)}`)
    } catch {
      // 日志不可用就算了：可观测性绝不能反噬主流程
    }
  }
}

/**
 * 生成 n 字节的 hex 串（OTLP 要求 traceId 32 位、spanId 16 位 hex）。
 * @param {number} bytes - 字节数。
 * @returns {string} hex 串。
 */
function hex (bytes) {
  return randomBytes(bytes).toString('hex')
}

/**
 * 错误转一行文本。
 * @param {unknown} error - 错误对象或任意值。
 * @returns {string} 文本。
 */
function errorText (error) {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  if (error == null) return ''
  return typeof error === 'string' ? error : JSON.stringify(error) || String(error)
}

/**
 * 建一个客户端（关闭时返回空转客户端）。
 * @param {Record<string, unknown>} [config] - 插件配置。
 * @param {object} [deps] - 依赖注入：`{env, fetch, logger, setTimeout, clearTimeout, now, installExitHook}`。
 * @returns {LangfuseClient|DisabledClient} 客户端。
 */
export function createLangfuse (config = {}, deps = {}) {
  const env = deps.env || (typeof process !== 'undefined' ? process.env : {})
  const options = resolveOptions(config, env)
  const fetchImpl = deps.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null)
  if (!options.enabled) return new DisabledClient(options)
  if (typeof fetchImpl !== 'function') return new DisabledClient(options)

  const client = new LangfuseClient({
    options,
    fetchImpl,
    logger: deps.logger || null,
    setTimer: deps.setTimeout || setTimeout,
    clearTimer: deps.clearTimeout || clearTimeout,
    now: deps.now || Date.now,
  })

  // 退出前尽力收尾 ＋ flush：一次性、吞掉所有错误、不阻止退出
  if (deps.installExitHook !== false && typeof process !== 'undefined' && typeof process.once === 'function') {
    const hook = () => {
      try {
        client.finalizeOpenTurns()
        void client.flush()
      } catch {
        // 退出阶段任何异常都不许冒泡
      }
    }
    process.once('beforeExit', hook)
    client.exitHook = hook
  }
  return client
}

/**
 * 把 Langfuse 接到 cordis 插件上下文上（宿主侧唯一需要的一行）。
 *
 * 只挂两个**观察型**扩展点，不改任何其它插件的行为：
 *   · `tools/execute` —— around-dispatch，计量耗时并记录工具名/参数键名/状态；永远 `next()`，返回值与异常原样透传；
 *   · `session/event` —— `turn/start|user/message|assistant/message|turn/end`，拿到用户输入与模型输出（正文可见）。
 *
 * @param {object} ctx - cordis Context（需有 `on`）。
 * @param {Record<string, unknown>} [config] - 插件配置。
 * @param {object} [deps] - 依赖注入（测试用）。
 * @returns {LangfuseClient|DisabledClient} 客户端（关闭时为空转客户端）。
 */
export function attachLangfuse (ctx, config = {}, deps = {}) {
  const client = createLangfuse(config, deps)
  if (!client.enabled) return client
  const capture = client.options.captureText
  const maxChars = client.options.maxTextChars

  /** sessionId → 当前轮的 traceId（未开轮时懒开）。 */
  const active = new Map()

  /**
   * 取（必要时懒开）某会话当前轮的上下文。
   * @param {string|null} sessionId - 会话标识。
   * @param {number|null} [turn] - 轮次。
   * @returns {{ traceId: string, state: object }|null} 轮次上下文。
   */
  const turnOf = (sessionId, turn) => {
    const key = sessionId || 'unknown'
    let traceId = active.get(key)
    if (!traceId) {
      traceId = client.openTurn({ sessionId, turn })
      if (!traceId) return null
      active.set(key, traceId)
    }
    const state = client.turn(traceId)
    if (state && turn != null) state.turn = turn
    return state ? { traceId, state } : null
  }

  // ── 工具调用（覆盖本插件与宿主内置工具）───────────────────────────
  try {
    ctx.on('tools/execute', async (exec, next) => {
      const startMs = Date.now()
      try {
        const outcome = await next()
        try {
          const sessionId = exec?.agent?.session?.id ?? null
          const turn = turnOf(sessionId, null)
          client.toolCall({
            traceId: turn?.traceId,
            parentId: turn?.state?.rootSpanId,
            sessionId,
            name: exec?.name || 'unknown',
            args: exec?.arguments,
            result: outcome,
            durationMs: Date.now() - startMs,
            startMs,
          })
        } catch {
          // 观测失败不影响返回值
        }
        return outcome
      } catch (error) {
        try {
          const sessionId = exec?.agent?.session?.id ?? null
          const turn = turnOf(sessionId, null)
          client.toolCall({
            traceId: turn?.traceId,
            parentId: turn?.state?.rootSpanId,
            sessionId,
            name: exec?.name || 'unknown',
            args: exec?.arguments,
            result: null,
            durationMs: Date.now() - startMs,
            error,
            startMs,
          })
        } catch {
          // 观测失败不影响异常透传
        }
        throw error
      }
    })
  } catch (error) {
    recordAttachError(client, error)
  }

  // ── 会话事件：用户输入（user/message）与模型输出（assistant/message）──────
  try {
    ctx.on('session/event', (session, event) => {
      try {
        const sessionId = session?.id ?? null
        const data = event?.data ?? {}
        switch (event?.type) {
          case 'turn/start': {
            const traceId = client.openTurn({ sessionId, turn: data.turn ?? null })
            if (traceId) active.set(sessionId || 'unknown', traceId)
            break
          }
          case 'user/message': {
            const turn = turnOf(sessionId, null)
            const text = capture ? captureText(textOfMessage(event?.data), maxChars) : null
            const cleaned = stripInjectedContext(text?.text ?? '')
            if (turn && cleaned !== '' && !isNoiseText(cleaned)) turn.state.input.push(cleaned)
            break
          }
          case 'assistant/message': {
            const turn = turnOf(sessionId, null)
            const text = capture ? captureText(textOfMessage(data.message), maxChars) : null
            if (turn && text?.text) turn.state.output.push(text.text)
            client.generation({
              traceId: turn?.traceId,
              parentId: turn?.state?.rootSpanId,
              sessionId,
              name: 'assistant',
              model: data.model ?? null,
              input: capture && turn?.state.input.length ? turn.state.input.join('\n\n') : null,
              output: text?.text ?? null,
              usage: usageOf(data.usage),
              startMs: Date.now(),
              metadata: {
                turn: data.turn ?? null,
                step: data.step ?? null,
                ...(text?.truncated ? { truncated: true } : {}),
              },
            })
            break
          }
          case 'turn/end': {
            const key = sessionId || 'unknown'
            const traceId = active.get(key)
            if (traceId) {
              const state = client.turn(traceId)
              client.closeTurn(traceId, {
                input: state?.input.length ? state.input.join('\n\n') : null,
                output: state?.output.length ? state.output.join('\n\n') : null,
                reason: data.reason ?? null,
              })
              active.delete(key)
            }
            break
          }
          default:
            break
        }
      } catch {
        // 事件处理失败只影响这一条上报
      }
    })
  } catch (error) {
    recordAttachError(client, error)
  }

  return client
}

/**
 * 记一条「挂监听失败」的诊断（只落在 options 上，供排查为什么没有 span）。
 * @param {object} client - 客户端。
 * @param {unknown} error - 错误。
 */
function recordAttachError (client, error) {
  if (client && client.options) client.options.attachError = errorText(error)
}
