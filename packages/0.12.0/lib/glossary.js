/**
 * 中英对照表（单一真源）：`packs/kol/glossary.json`。
 *
 * 为什么要有这一层：Daniel 系统里同一件事有中文口语名、模块英文名、CLI 命令名与接口字段名
 * 四套叫法（「声量份额」在系统里同时可能是曝光份额、SEO 排名、提及份额）。模型自己翻译会
 * 翻出系统里根本不存在的词，用户拿着结论回系统核对时对不上。所以：
 *   · 中文名只能来自系统词表（CLI schema／接口文档），系统没有的就标「未提供」，不硬编；
 *   · 字段名的唯一真源也在这张表里，工具返回的 `字段清单`／`本口径缺失` 都从它派生；
 *   · 结论里的数字必须能写成「中文名（系统字段：englishName）」，让人回系统核对。
 *
 * 纯读：只读包内 JSON，不联网、不写盘；文件坏了就返回空表，绝不抛错（降级由调用方决定）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const GLOSSARY_PATH = fileURLToPath(new URL('../packs/kol/glossary.json', import.meta.url))

/** 系统未提供中文名时的显式标注（不是硬编一个中文名，也不是留空）。 */
export const NO_CHINESE_NAME = '（系统未提供中文名）'

/** 三个必须确认口径的模块（顺序＝确认卡里的顺序）。 */
export const CALIBER_CODES = Object.freeze(['seo_sov', 'exposure_sov', 'action_center'])

/** 四个口径（含提及口径）。 */
export const ALL_CALIBER_CODES = Object.freeze([...CALIBER_CODES, 'brand_mentions', 'sov_mentions'])

let cache = null

/** 读全量词表；读不到返回空骨架（调用方按「没有词表」降级）。 */
export function loadGlossary () {
  if (cache) return cache
  try {
    const raw = JSON.parse(readFileSync(GLOSSARY_PATH, 'utf8'))
    if (raw && typeof raw === 'object' && raw.modules && typeof raw.modules === 'object') {
      cache = {
        schema: raw.schema || '',
        来源: Array.isArray(raw['词表来源']) ? raw['词表来源'] : [],
        modules: raw.modules,
        fields: Array.isArray(raw.fields) ? raw.fields : [],
        missing: raw['缺失'] && typeof raw['缺失'] === 'object' ? raw['缺失'] : {},
      }
    }
  } catch {
    // 文件缺失／JSON 坏掉：不缓存，下次还能重试
  }
  return cache ?? { schema: '', 来源: [], modules: {}, fields: [], missing: {} }
}

/** 模块条目；没有返回 null（不发明）。 */
export function moduleOf (code) {
  const key = String(code || '').trim()
  if (!key) return null
  const m = loadGlossary().modules[key]
  return m && typeof m === 'object' ? m : null
}

/** 模块是否是「必须确认口径」的三个之一。 */
export function isGatedCaliber (code) {
  return CALIBER_CODES.includes(String(code || '').trim())
}

/**
 * 用户／模型给的口径词 → 稳定代码。
 * 认不出来返回 null（**不兜底成曝光**）。
 * @param {string} value
 */
export function normalizeCaliber (value) {
  const t = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!t) return null
  const direct = {
    seo_sov: 'seo_sov', seo: 'seo_sov', seosov: 'seo_sov',
    exposure_sov: 'exposure_sov', exposure: 'exposure_sov', exposuresov: 'exposure_sov',
    action_center: 'action_center', actioncenter: 'action_center', action: 'action_center', intel: 'action_center',
    brand_mentions: 'brand_mentions', mentions: 'brand_mentions', mention: 'brand_mentions',
    sov_mentions: 'sov_mentions', sov: 'sov_mentions',
  }
  if (direct[t]) return direct[t]
  const zh = {
    seo: 'seo_sov', seo声量: 'seo_sov', 搜索排名: 'seo_sov', 关键词排名: 'seo_sov', 排名口径: 'seo_sov',
    曝光: 'exposure_sov', 曝光份额: 'exposure_sov', 播放口径: 'exposure_sov', 播放份额: 'exposure_sov', 声量份额: 'exposure_sov',
    行动中心: 'action_center', 待办: 'action_center', 内容情报: 'action_center',
    提及: 'brand_mentions', 舆情: 'brand_mentions', 口碑: 'brand_mentions',
  }
  return zh[t] || null
}

/**
 * 「本次口径」：结论／图表都要引用这一块。
 * @param {string} code
 * @returns {object|null}
 */
export function caliberBrief (code) {
  const m = moduleOf(code)
  if (!m) return null
  const out = {
    代码: String(code),
    中文名: m['中文名'] || NO_CHINESE_NAME,
    英文名: String(m['英文名'] || ''),
    命令名: String(m['命令名'] || ''),
    系统字段: String(m['系统字段'] || ''),
  }
  if (m['中文名缺失'] === true) {
    out['中文名缺失'] = true
    out['中文说明'] = String(m['中文说明'] || '')
  }
  if (m['中文名来源']) out['中文名来源'] = String(m['中文名来源'])
  if (Array.isArray(m['别名']) && m['别名'].length) out['别名'] = m['别名'].slice()
  return out
}

/** 字段条目里是否属于某口径（含「系统是否提供」判断）。 */
function fieldBelongsTo (field, code) {
  return field && field['系统是否提供'] === true && Array.isArray(field['口径']) && field['口径'].includes(code)
}

/**
 * 本口径**接口确实返回**的字段清单（按词表顺序、按英文名去重）。
 * @param {string} code
 * @returns {Array<{中文名:string, 系统字段:string, 引用写法:string}>}
 */
export function fieldListOf (code) {
  const seen = new Set()
  const out = []
  for (const f of loadGlossary().fields) {
    if (!fieldBelongsTo(f, code)) continue
    const en = String(f['英文名'] || '')
    if (!en || seen.has(en)) continue
    seen.add(en)
    out.push({
      中文名: String(f['中文名'] || ''),
      系统字段: en,
      引用写法: String(f['引用写法'] || `${f['中文名']}（系统字段：${en}）`),
    })
  }
  return out
}

/**
 * 本口径**系统当前没返回**的项（逐项来自接口核对，不是空话）。
 * @param {string} code
 * @returns {Array<{项:string, 系统字段:string, 说明:string}>}
 */
export function missingOf (code) {
  const raw = loadGlossary().missing[String(code)]
  if (!Array.isArray(raw)) return []
  return raw.map((x) => ({
    项: String(x['项'] || ''),
    系统字段: String(x['系统字段'] || ''),
    说明: String(x['说明'] || ''),
  }))
}

/** 缺失项原始条目（含「查过哪些路由／依据」——给测试与审计用）。 */
export function missingEvidenceOf (code) {
  const raw = loadGlossary().missing[String(code)]
  return Array.isArray(raw) ? raw : []
}

/** 词表里的字段条目（按中文名／英文名／同义字段查）。 */
export function fieldOf (name) {
  const key = String(name || '').trim()
  if (!key) return null
  const lower = key.toLowerCase()
  for (const f of loadGlossary().fields) {
    const names = [f['中文名'], f['英文名'], ...(Array.isArray(f['同义字段']) ? f['同义字段'] : [])]
      .filter(Boolean).map((s) => String(s).toLowerCase())
    if (names.includes(lower)) return f
  }
  return null
}

/** 某个系统字段名是否在词表里（工具返回的字段都必须过这一关）。 */
export function hasField (englishName) {
  const key = String(englishName || '').trim().toLowerCase()
  if (!key) return false
  return loadGlossary().fields.some((f) => String(f['英文名'] || '').toLowerCase() === key)
}

/** 词表里所有系统字段名（测试用：断言工具输出没有表外字段）。 */
export function allFieldNames () {
  return loadGlossary().fields.map((f) => String(f['英文名'] || '')).filter(Boolean)
}

/** 模块层的英文名（给「系统字段：englishName」这类引用兜底）。 */
export function englishOf (code) {
  const m = moduleOf(code)
  return m ? String(m['英文名'] || '') : ''
}
