#!/usr/bin/env node
/**
 * 交付自检单（Delivery Check）。
 *
 * 为什么要有它：11-16~11-18 的复盘里，四类错误反复出现——
 *   1. 范围靠感觉（E1：全应用 UI 只改了自己的包）；
 *   2. 声明靠自述（E2：写了"已修"，实测没改）；
 *   3. 门禁只用最省事的一条命令（E3：包级 tsc 绿，根工程红）；
 *   4. 验收到最后自己改口径（E6）。
 *
 * 这个脚本把"改了哪些包 + 每条门禁的真实输出"变成一张可贴的交付单，
 * 避免再用口述代替证据。
 *
 * 用法：
 *   node daniel-bot/app/scripts/delivery-check.mjs --src "/Users/huyifan/Desktop/DeepSeek Harness/build/vnext" \
 *     [--patch daniel-bot/app/desktop-patches/0100-vnext.patch] \
 *     [--base baseline-v0.2.2-alpha.2] [--plugin daniel-bot/packages/0.12.0] \
 *     [--out out/delivery.md]
 *
 * 退出码：0 全部通过；1 有失败项。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}

const SRC = argOf('--src', '/Users/huyifan/Desktop/DeepSeek Harness/build/vnext')
const BASE = argOf('--base', 'baseline-v0.2.2-alpha.2')
const PLUGIN = argOf('--plugin', 'daniel-bot/packages/0.12.0')
const OUT = argOf('--out', 'out/delivery.md')
const TOOLCHAIN = '/Users/huyifan/Desktop/DeepSeek Harness/daniel-bot/build/toolchain/node24/bin'

const rows = []
const record = (name, ok, detail) => {
  rows.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const run = (cmd, argv, cwd, timeout = 900_000) => {
  try {
    const out = execFileSync(cmd, argv, {
      cwd,
      timeout,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PATH: `${TOOLCHAIN}:${process.env.PATH ?? ''}`, NODE_OPTIONS: '--max-old-space-size=8192' },
    })
    return { code: 0, text: out }
  } catch (error) {
    return { code: error.status ?? 1, text: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

const tail = (text, lines = 6) => text.trim().split('\n').slice(-lines).join('\n')

// ── 1. 范围：改了哪些包 ────────────────────────────────────────────────
const changed = run('git', ['diff', '--name-only', `${BASE}..HEAD`], SRC)
const files = changed.text.trim().split('\n').filter(Boolean)
const groups = new Map()
for (const file of files) {
  const match = file.match(/^(packages\/[^/]+\/[^/]+|apps\/[^/]+|scripts)/)
  const key = match ? match[1] : '（根文件）'
  groups.set(key, (groups.get(key) ?? 0) + 1)
}
const scope = [...groups.entries()].sort((a, b) => b[1] - a[1])
record('范围清单可列', files.length > 0, `${files.length} 个文件 / ${scope.length} 个包`)

// ── 2. 门禁：根工程编译（E3 的直接补丁）───────────────────────────────
const rootTsc = run(join(SRC, 'node_modules/.bin/tsc'), ['-b'], SRC)
const rootErrs = (rootTsc.text.match(/error TS\d+/g) ?? []).length
record('根工程编译 tsc -b', rootTsc.code === 0 && rootErrs === 0, `exit ${rootTsc.code} · ${rootErrs} 处 error TS`)

// ── 3. 门禁：客户端聚合（dev 也跑）───────────────────────────────────
const clientTsc = run(join(SRC, 'node_modules/.bin/tsc'), ['-b', '--force', 'tsconfig.client.json'], SRC)
const clientErrs = (clientTsc.text.match(/error TS\d+/g) ?? []).length
record('客户端聚合编译', clientTsc.code === 0 && clientErrs === 0, `exit ${clientTsc.code} · ${clientErrs} 处 error TS`)

// ── 4. 门禁：UI 标准（只拦新增）──────────────────────────────────────
const ui = run('node', ['daniel-bot/app/scripts/check-ui-standard.mjs', '--src', SRC], process.cwd(), 300_000)
record('UI 标准（只拦新增）', ui.code === 0, tail(ui.text, 2).replace(/\n/g, ' · '))

// ── 5. 门禁：看板数据一致性（改了 pack 就必须重生成）─────────────────
const boardData = run('node', [join(SRC, 'packages/client/ui-capability-map/scripts/check-board-data.mjs')], SRC, 120_000)
record('看板数据一致', boardData.code === 0, tail(boardData.text, 1))

// ── 6. 门禁：插件测试（有 --plugin 才跑）─────────────────────────────
if (existsSync(join(process.cwd(), PLUGIN, 'package.json'))) {
  const plugin = run('node', ['--test', 'tests/*.test.mjs'], join(process.cwd(), PLUGIN), 600_000)
  const pass = /(?:# pass|\bpass)\s+(\d+)/.exec(plugin.text)?.[1] ?? '?'
  const fail = /(?:# fail|\bfail)\s+(\d+)/.exec(plugin.text)?.[1] ?? '?'
  record('插件测试', plugin.code === 0 && fail === '0', `${pass} passed / ${fail} failed`)
  const pack = run('node', ['scripts/validate-pack.mjs'], join(process.cwd(), PLUGIN), 120_000)
  record('pack 校验', pack.code === 0, tail(pack.text, 1))
  const mods = run('node', ['scripts/check-modules.mjs'], join(process.cwd(), PLUGIN), 120_000)
  record('能力映射门禁', mods.code === 0, tail(mods.text, 1))
}

// ── 7. 台账：需求条目是否被点名（提醒，不阻断）────────────────────────
const registerPath = 'out/requirements-register.md'
const hasRegister = existsSync(registerPath)
record('需求台账存在', hasRegister, hasRegister ? 'out/requirements-register.md' : '缺失')

// ── 输出交付单 ────────────────────────────────────────────────────────
const failed = rows.filter(r => !r.ok).length
const lines = [
  '# 交付自检单',
  '',
  `- 生成时间：${new Date().toISOString()}`,
  `- 仓库：\`${SRC}\``,
  `- 基线：\`${BASE}\``,
  `- 结论：**${failed === 0 ? '通过' : `未通过（${failed} 项）`}**`,
  '',
  '## 一、改了哪些包（范围清单）',
  '',
  '| 包 / 目录 | 文件数 |',
  '|---|---|',
  ...scope.map(([key, count]) => `| \`${key}\` | ${count} |`),
  '',
  '> 交付时必须逐包说明「这个包为什么在范围内」，尤其是 DSH 外壳包（`ui-sidebar` / `ui-conversation` / `ui-chat`）。',
  '',
  '## 二、门禁实测',
  '',
  '| 检查 | 结果 | 详情 |',
  '|---|---|---|',
  ...rows.map(r => `| ${r.name} | ${r.ok ? '✅' : '❌'} | ${String(r.detail).replace(/\|/g, '\\|')} |`),
  '',
  '## 三、未验证项（必须手写）',
  '',
  '- [ ] 设计稿每个区域是否都对应到了某个包',
  '- [ ] 用户可见路径是否走查（空态 / 有数据 / 失败）',
  '- [ ] 五轮业务链路是否跑过',
  '',
]

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, lines.join('\n'))
console.log('')
console.log(`交付单：${OUT}`)
console.log(failed === 0 ? 'RESULT: PASS 交付自检' : `RESULT: FAIL 交付自检 · ${failed} 项未过`)
process.exit(failed === 0 ? 0 : 1)
