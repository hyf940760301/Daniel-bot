/**
 * 知识库层：把 `vendor/data/*.json` 里的固定资料变成一段系统提示。
 *
 * 为什么单开一层：
 * - 以前名单是手抄进路由段的，数据和提示各一份，必然漂移；
 * - 路由段只服务红人流程，条件性注入；知识库需要**无条件、每次都在**。
 *
 * 这一层的唯一真源是数据文件，提示文本由它生成——改数据即改提示。
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(HERE, '..', '..', 'vendor', 'data')

/**
 * 读一份数据文件。
 * @param {string} name - 文件名（不含扩展名）。
 * @returns {object|undefined} 解析结果；缺失或损坏时返回 undefined（知识层不能阻断插件）。
 */
function readData (name) {
  try {
    return JSON.parse(readFileSync(path.join(DATA_DIR, `${name}.json`), 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * 红人合作黑名单 → 提示文本。
 * @returns {string[]} 段落行；数据缺失时返回空数组。
 */
export function kolBlacklistLines () {
  const data = readData('kol-blacklist')
  if (data === undefined || !Array.isArray(data.entries)) return []
  const lines = [
    `🔴 红人合作黑名单（内置知识，共 ${data.entries.length} 条，截至 ${data.updatedAt ?? '未知'}）：`,
    '① 问题主题是「合作历史与风险」（有风险、踩过雷、合作不愉快、靠不靠谱、翻车等）→ **直接用下面这份名单回答**。',
    '② 做红人任务（推荐、名单、报价、外联、复用）→ 每个候选先对照，命中就明说「这个人在合作黑名单里」＋风险，且不要放进推荐名单；',
    '③ 任务落在这些品类（DIY 3D打印、DIY 激光、泛科技）或这些品牌/项目（Anycubic、睿岭、Creality、Pixelmob）时，**主动补一句**该品类/品牌下有历史合作风险红人，并列出对应红人与风险；',
    '④ 名单只覆盖已登记的历史风险，不等于背调通过；用户坚持要合作时先把风险讲清再让他决定。',
  ]
  lines.push(
    '🔴 红线：**不许凭频道数据推断"合作风险"**。Daniel 给的是频道数据（订阅/播放/互动/受众），' +
    '它只能说明"数据表现"，不能说明"这个人合作过有风险"。' +
    '风险结论只能来自三处：① 下面这份名单；② 用户明确口述；③ Daniel 里明确标注为黑名单/风险类别的字段。' +
    '没有这三者之一，就**不许把任何人列进"风险名单"**，也不许出现"某人不在名单里但可能有风险"这类推断。')
  for (const entry of data.entries) {
    const risk = String(entry.risk ?? '').replace(/\s*\n\s*/g, '；')
    const sem = entry.semantic ?? {}
    const kinds = Array.isArray(sem.riskKinds) ? sem.riskKinds.join('、') : ''
    const aliases = Array.isArray(entry.aliases) ? entry.aliases.join(' / ') : ''
    const head = `· ${entry.handle}（${entry.platform ?? '—'}／${entry.category ?? '—'}／${entry.riskLevel ?? '—'}）：${risk}`
    const typeText = kinds === '' ? '' : `（风险类型：${kinds}）`
    const aliasText = aliases === '' ? '' : `；也叫：${aliases}`
    lines.push(`${head}${typeText}；频道 ${entry.channel ?? '—'}${entry.email === undefined ? '' : `；邮箱 ${entry.email}`}${aliasText}`)
  }
  return lines
}

/**
 * 组装知识库段落。
 * @returns {{title: string, lines: string[]}} 段落标题与内容行。
 */
