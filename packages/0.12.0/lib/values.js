/**
 * 数值（CPM 基准、门槛建议值）。
 *
 * 基准是**用户自己 SOP 里的表**（《网红执行SOP》红人CPM，186–201 行）：
 *   YouTube 常规 100 / Q4 旺季 120
 *   Instagram 常规 30 / Q4 旺季 50
 *   TikTok    常规 30 / Q4 旺季 50
 * 单位：美元 / 千次播放。
 *
 * 本机文件 `~/.daniel-bot/kol-values.json` 只作**覆盖**（个别项目可按实际情况调），
 * 不存在、读不了、或某些字段没写时，一律回落到内置表，不再返回「没有基准」。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 内置 CPM 基准（SOP 原表，按字段可被本机文件覆盖）。 */
export const DEFAULT_CPM = Object.freeze({
  youtube: Object.freeze({ normal: 100, q4: 120 }),
  instagram: Object.freeze({ normal: 30, q4: 50 }),
  tiktok: Object.freeze({ normal: 30, q4: 50 }),
})

/** 本机数值文件位置。 */
export function valuesPath () {
  return process.env.DANIEL_BOT_VALUES || join(homedir(), '.daniel-bot', 'kol-values.json')
}

let cache

/** 读本机数值；没有就返回 null（内置基准在 baseOf 里兜底）。 */
export function loadValues (path = valuesPath()) {
  if (cache !== undefined && path === valuesPath()) return cache
  if (!existsSync(path)) { if (path === valuesPath()) cache = null; return null }
  try {
    const v = JSON.parse(readFileSync(path, 'utf8'))
    if (path === valuesPath()) cache = v
    return v
  } catch { return null }
}

/**
 * 取某个基准值：本机文件按字段覆盖内置表，缺字段用 SOP 的数。
 * @param {'youtube'|'instagram'|'tiktok'} platform 平台
 * @param {boolean} [q4] 是否 Q4 旺季
 * @returns {number|null} 基准值（美元/千次播放）
 */
export function baseOf (platform, q4 = false) {
  const builtin = DEFAULT_CPM[platform]
  const override = loadValues()?.cpm?.[platform]
  const p = builtin || override
    ? { ...(builtin || {}), ...(override && typeof override === 'object' ? override : {}) }
    : null
  if (!p) return null
  const v = q4 ? p.q4 : p.normal
  return Number.isFinite(v) ? v : null
}

/** 仅供测试：清缓存。 */
export function resetValuesCache () { cache = undefined }
