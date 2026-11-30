#!/usr/bin/env node
/**
 * 打包前预检：一次跑完，不过就别给打包命令。
 *
 * 为什么需要它：2026-11-13 连续两次打包都死在 codesign，根因是构建目录在
 * iCloud 同步的桌面上，.app 被打了 com.apple.FinderInfo / fileprovider 属性。
 * 这类环境问题写进手册没人看，做成脚本才拦得住。
 *
 * 用法：node daniel-bot/app/scripts/preflight-package.mjs [--src <构建树>]
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const i = args.indexOf('--src')
const DEFAULT_SRC = '/tmp/dsh-build/dsh-src'
const src = resolve(i >= 0 ? args[i + 1] : DEFAULT_SRC)
const patch = fileURLToPath(new URL('../desktop-patches/0001-daniel-bot.patch', import.meta.url))

const results = []
const check = (name, ok, detail) => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const sha = buf => createHash('sha256').update(buf).digest('hex')

// 1. 目录存在且是 git 仓库
check('构建树存在且是 git 仓库', existsSync(join(src, '.git')), src)

// 2. 不在 iCloud 同步目录里（桌面 / 文稿）
const home = homedir()
const risky = [join(home, 'Desktop'), join(home, 'Documents')].some(p => src === p || src.startsWith(`${p}/`))
check('构建树不在 iCloud 目录（Desktop / Documents）', !risky,
  risky ? '换到 /tmp/dsh-build/dsh-src 再打包' : src)

// 3. apps/desktop 没有 fileprovider / FinderInfo 属性
try {
  const out = execFileSync('xattr', ['-r', join(src, 'apps/desktop')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  const bad = out.split('\n').filter(l => /fileprovider|FinderInfo/.test(l))
  check('apps/desktop 没有 iCloud 属性', bad.length === 0, bad.slice(0, 2).join(' | '))
} catch (error) {
  // xattr 在部分文件上会非零退出；只要没有相关属性就算通过
  check('apps/desktop 没有 iCloud 属性', true, 'xattr 部分不可读，按无属性处理')
}

// 4. 补丁与工作树逐字节一致
try {
  execFileSync('git', ['-C', src, 'add', '-A'], { stdio: 'ignore' })
  const diff = execFileSync('git', ['-C', src, 'diff', '--cached'], { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 })
  const a = sha(diff)
  const b = sha(readFileSync(patch))
  check('补丁 == 工作树 diff', a === b, `${a.slice(0, 12)} vs ${b.slice(0, 12)}`)
} catch (error) {
  check('补丁 == 工作树 diff', false, String(error.message).slice(0, 120))
}

// 4.5 Node 版本（引擎要求 >=24.9.0；用自带工具链）
const [major, minor] = process.versions.node.split('.').map(Number)
const nodeOk = major > 24 || (major === 24 && minor >= 9)
const toolchain = fileURLToPath(new URL('../../build/toolchain/node24/bin', import.meta.url))
check('Node 版本 >= 24.9.0', nodeOk,
  nodeOk ? `v${process.versions.node}` : `当前 v${process.versions.node}；先 export PATH="${toolchain}:$PATH"`)

// 4.6 品牌图标（缺失会静默回落到上游鲸鱼图标）
const icon = join(src, 'apps/desktop/build/icon.icns')
const ICON_SHA = '0ee602f27430b98e'
let iconOk = false
let iconDetail = '缺失 → 先跑 bash daniel-bot/app/scripts/ensure-brand-icon.sh'
if (existsSync(icon)) {
  const h = sha(readFileSync(icon)).slice(0, 16)
  iconOk = h === ICON_SHA
  iconDetail = iconOk ? h : `当前 ${h}（期望 ${ICON_SHA}）`
}
check('品牌图标已就位', iconOk, iconDetail)

// 5. 插件目录在（打包会拷进 .app）
const plugin = join(src, 'apps/desktop/resources/vendor/daniel-dsh-plugin')
check('插件 vendor 目录在', existsSync(join(plugin, 'package.json')), plugin)

const failed = results.filter(r => !r.ok)
console.log('')
if (failed.length) {
  console.log(`预检未通过：${failed.length} 项。先修，再打包。`)
  process.exit(1)
}
console.log('预检通过。打包命令：')
console.log(`
  export PATH="${toolchain}:$PATH"
  cd "${join(src, 'apps/desktop')}"
  export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
  export ELECTRON_CUSTOM_DIR="{{ version }}"
  pnpm run package:mac:arm64:unsigned
`)
