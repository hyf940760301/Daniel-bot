#!/usr/bin/env node
/**
 * E2E 验收：Halliday 五轮剧本（out/e2e-halliday-scenario.md）。
 *
 * 验的是插件侧能否支撑剧本；模型措辞与 UI 渲染仍需打包后人工确认。
 * 用法：node daniel-bot/app/scripts/e2e-halliday.mjs
 * 退出码：0 全过；1 有失败；2 依赖未就绪。
 */
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const BASE = fileURLToPath(new URL('../../packages/0.12.0/', import.meta.url))
const MENTOR = new URL('lib/mentor.js', pathToFileURL(BASE))
const KOL = new URL('lib/kol-guide.js', pathToFileURL(BASE))
const BOARD = new URL('lib/board-payload.js', pathToFileURL(BASE))

if (!existsSync(fileURLToPath(MENTOR))) {
  console.error('依赖未就绪：lib/mentor.js 还没出，等导师流程代理交付后再跑')
  process.exit(2)
}

const { panorama, stageOptions, detectStage } = await import(MENTOR.href)
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

// 第 1 轮：全景 + 阶段选项，不给检索式
const pano = panorama()
check('第1轮 全景含三阶段', Array.isArray(pano) && pano.length === 3, `阶段数 ${pano?.length ?? 0}`)
check('第1轮 每阶段有 内置/Daniel/外部',
  pano.every(p => (p.builtin?.length ?? 0) > 0 && (p.daniel?.length ?? 0) > 0 && (p.external?.length ?? 0) > 0),
  '三段归属齐全')
const opts = stageOptions()
check('第1轮 阶段选项 4–5 条', opts.length >= 4 && opts.length <= 5, `${opts.length} 条`)

// 第 2 轮：kickoff 后落到 1.2
const s2 = detectStage('刚开完 kickoff')
check('第2轮 识别 kickoff 并落到 1.2', s2?.next?.id === '1.2' && (s2?.done ?? []).includes('1.1'), JSON.stringify(s2?.next ?? null))

// 第 4 轮：不确定要说出来
check('第4轮 识别不了返回 null', detectStage('不知道') === null, 'null')

// 第 5 轮：看板载荷
if (existsSync(fileURLToPath(BOARD))) {
  const { boardPayload } = await import(BOARD.href)
  const b = boardPayload({ goal: '2.7', current: '2.1' })
  check('第5轮 看板有定位与分层', b?.定位?.id === '2.1' && (b?.计划?.分层?.length ?? 0) > 0, `层数 ${b?.计划?.分层?.length ?? 0}`)
} else {
  check('第5轮 看板载荷', false, 'lib/board-payload.js 未就绪')
}

const failed = results.filter(x => !x).length
console.log('')
console.log(failed ? `剧本插件侧未通过：${failed} 项` : '剧本插件侧通过（模型措辞与 UI 仍需打包后人工确认）')
process.exit(failed ? 1 : 0)
