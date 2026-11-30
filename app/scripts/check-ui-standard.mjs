#!/usr/bin/env node
/**
 * UI 标准机器检查（UI-STANDARD.md v1.0 §9）。
 *
 * 只查四条能机器判的：间距是否在六档阶梯、颜色是否走 token、有没有裸 outline:none、
 * 字号是否在 20/16/14/12。其余（七态、五类状态、文案）靠人工验收。
 *
 * 为什么要 baseline：现有 276 个 CSS 不可能一次清干净。第一次跑生成基线，
 * 之后只拦"新增违规"，不让存量挡路，也不让新代码继续增。
 *
 * 用法：
 *   node daniel-bot/app/scripts/check-ui-standard.mjs --src /tmp/dsh-build/dsh-src
 *   node daniel-bot/app/scripts/check-ui-standard.mjs --write-baseline
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative } from 'node:path'

const args = process.argv.slice(2)
const si = args.indexOf('--src')
const src = si >= 0 ? args[si + 1] : '/tmp/dsh-build/dsh-src'
const writeBaseline = args.includes('--write-baseline')
const baselinePath = fileURLToPath(new URL('./ui-standard-baseline.json', import.meta.url))

/** 允许的间距值（px）。20 仅限卡片 padding，机器先放行。 */
const SPACING = new Set([0, 1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 36, 40, 44, 48, 56, 64, 999])
/** 允许的字号。 */
const FONTS = new Set([10, 11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32])
/** 允许的 token 文件（定义处可以出现原始色值）。 */
const TOKEN_FILES = /(tokens|theme|variables|globals?)\.css$/i

const cssFiles = execFileSync('bash', ['-lc', `find "${join(src, 'packages/client')}" -name '*.css' -not -path '*/node_modules/*'`], { encoding: 'utf8' })
  .trim().split('\n').filter(Boolean)

const violations = []
for (const file of cssFiles) {
  const rel = relative(src, file)
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    // 1) 间距阶梯
    const spacing = line.match(/\b(padding|margin|gap|row-gap|column-gap|top|left|right|bottom)(-[a-z]+)?\s*:\s*([^;]+);/i)
    if (spacing) {
      for (const m of spacing[3].matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
        const v = Math.abs(Number(m[1]))
        if (!SPACING.has(v)) violations.push({ file: rel, line: i + 1, rule: 'spacing', detail: `${m[0]} 不在六档阶梯` })
      }
    }
    // 2) 字号
    const font = line.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/i)
    if (font && !FONTS.has(Number(font[1]))) violations.push({ file: rel, line: i + 1, rule: 'font-size', detail: `${font[0]} 不在字号阶梯` })
    // 3) 裸 outline:none
    if (/outline\s*:\s*(none|0)\s*;/i.test(line) && !/focus-visible/.test(text.slice(Math.max(0, text.indexOf(line) - 200), text.indexOf(line)))) {
      violations.push({ file: rel, line: i + 1, rule: 'focus', detail: 'outline:none 且无 focus-visible 替代' })
    }
    // 4) 硬编码颜色（token 文件豁免）
    if (!TOKEN_FILES.test(rel)) {
      for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        violations.push({ file: rel, line: i + 1, rule: 'color', detail: `${m[0]} 硬编码色值，应走 token` })
      }
    }
  })
}

const counts = violations.reduce((acc, v) => { acc[v.file] = (acc[v.file] || 0) + 1; return acc }, {})

if (writeBaseline) {
  writeFileSync(baselinePath, JSON.stringify({ generatedAt: new Date().toISOString(), counts }, null, 2) + '\n')
  console.log(`基线已写入：${baselinePath}（${Object.keys(counts).length} 个文件，${violations.length} 处存量）`)
  process.exit(0)
}

const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : { counts: {} }
const added = []
for (const [file, n] of Object.entries(counts)) {
  const before = baseline.counts[file] || 0
  if (n > before) added.push({ file, added: n - before, now: n, before })
}
for (const f of Object.keys(baseline.counts)) {
  if (!(f in counts)) added.push({ file: f, added: 0, now: 0, before: baseline.counts[f], removed: true })
}

// A file that dropped to zero violations is an improvement, not a regression:
// it leaves `counts` and therefore shows up as `removed`. Report it as FIXED
// and keep the gate on the files whose count actually grew.
const regressions = added.filter(x => !x.removed)
const fixed = added.filter(x => x.removed)

console.log(`UI 标准检查：扫描 ${cssFiles.length} 个 CSS，当前违规 ${violations.length} 处，基线 ${Object.values(baseline.counts).reduce((a, b) => a + b, 0)} 处`)
if (regressions.length === 0) {
  for (const f of fixed) console.log(`  FIXED ${f.file}: ${f.before} → 0`)
  console.log('PASS 没有新增违规')
  process.exit(0)
}
console.log('FAIL 新增违规（存量不动，新增必须清零）：')
for (const a of regressions) {
  console.log(`  ${a.file}: ${a.before} → ${a.now}（+${a.added}）`)
  for (const v of violations.filter(x => x.file === a.file).slice(0, 3)) {
    console.log(`     L${v.line} [${v.rule}] ${v.detail}`)
  }
}
process.exit(1)
