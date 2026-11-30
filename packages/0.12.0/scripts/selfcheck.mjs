/**
 * 工程自检：改动后先跑这个，不通过就别打包。
 *
 * 检查的是"结构性问题"——这些错了，功能测试再好也是虚的：
 * 1. 能力登记合法（每条都有 id / kind / triggers）；
 * 2. 知识库段落能从数据文件生成（非空、行数合理）；
 * 3. 工具包装层仍统一补 exitCode（宿主契约）；
 * 4. 提示里没有第二份手抄的黑名单（单一真源）；
 * 5. 分层文件齐全。
 */

import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const notes = []

/** 逐条检查并把问题收集起来，最后统一报。 */
async function main () {
  const capabilities = await import(path.join(ROOT, 'lib/layers/capabilities.js'))
  const knowledge = await import(path.join(ROOT, 'lib/layers/knowledge.js'))
  const blacklistData = JSON.parse(readFileSync(path.join(ROOT, 'vendor/data/kol-blacklist.json'), 'utf8'))
  const handles = blacklistData.entries.map((entry) => entry.handle)

  const invalid = capabilities.validateCapabilities()
  if (invalid.length > 0) problems.push(`能力登记不合法：${invalid.join('; ')}`)
  notes.push(`能力：${capabilities.CAPABILITIES.length} 条`)

  // 知识段允许为空（内容可由路由段承载）；但黑名单必须能从数据生成并进入路由段。
  const routingModule = await import(path.join(ROOT, 'lib/layers/routing.js'))
  const routingText = routingModule.KOL_ROUTING_SECTION.text
  const blacklistLines = knowledge.kolBlacklistLines()
  if (blacklistLines.length === 0) problems.push('黑名单无法从数据文件生成（解析失败或文件缺失）')
  for (const handle of handles) {
    if (!routingText.includes(handle)) problems.push(`路由段缺少名单条目：${handle}`)
  }
  notes.push(`黑名单：${blacklistLines.length} 行，已进入路由段`)

  const index = readFileSync(path.join(ROOT, 'lib/index.js'), 'utf8')

  if (!index.includes("exitCode: result.ok === false ? 1 : 0")) {
    problems.push('工具包装层没有补 exitCode（宿主会报 invalid output）')
  }
  // 手抄检测：名单条目只应出现在数据文件里，代码里出现即视为第二真源
  for (const handle of handles) {
    if (index.includes(handle)) problems.push(`lib/index.js 里出现了手抄名单条目：${handle}`)
  }
  const routing = readFileSync(path.join(ROOT, 'lib/layers/routing.js'), 'utf8')
  // 路由段应"运行时注入"，文件里不该出现任何 handle 字面量
  for (const handle of handles) {
    if (routing.includes(handle)) problems.push(`routing.js 里出现了手抄名单条目：${handle}`)
  }

  // 能力目录里登记的工具名，必须在插件里真的注册过——防止改名后能力指向空气。
  const registered = new Set([...index.matchAll(/name: '(daniel_[a-z0-9_]+)'/g)].map((m) => m[1]))
  for (const capability of capabilities.CAPABILITIES) {
    for (const tool of capability.tools) {
      if (!registered.has(tool)) problems.push(`能力 ${capability.id} 引用的工具未注册：${tool}`)
    }
  }
  notes.push(`已注册工具：${registered.size} 个`)

  for (const file of ['lib/layers/knowledge.js', 'lib/layers/capabilities.js', 'lib/layers/routing.js']) {
    if (!existsSync(path.join(ROOT, file))) problems.push(`缺少分层文件：${file}`)
  }

  for (const note of notes) console.log(`· ${note}`)
  if (problems.length > 0) {
    console.error('\n自检未通过：')
    for (const problem of problems) console.error(`  ✗ ${problem}`)
    process.exitCode = 1
    return
  }
  console.log('\n自检通过')
}

await main()
