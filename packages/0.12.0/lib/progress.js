/**
 * 进度感知的计划：读任务状态 → 生成计划 → 存档快照。
 *
 * 边界：这里只读状态；把节点标成 done/skipped 是用户动作，不在本模块做。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildPlan, diffPlans } from './planner.js'
import { openState, createTask, getNodeStatuses, savePlan, latestPlan, setPlanVersion } from './state.js'

/** 默认状态库位置（可用环境变量覆盖）。 */
export function statePath () {
  return process.env.DANIEL_BOT_STATE_DB || join(homedir(), '.daniel-bot', 'kol-state.db')
}

/**
 * 生成带进度的计划。
 * @param {{taskId:string, brandId?:string, goal:string, dict:Array, edges:Array, have?:string[], dbPath?:string}} input 任务与数据
 * @returns {{plan:object, statuses:Record<string,string>, version:number, diff:object|null}}
 */
export function planWithProgress ({ taskId, brandId = '', goal, dict, edges, have = [], dbPath = statePath() }) {
  const db = openState(dbPath)
  try {
    createTask(db, { taskId, brandId, goal })
    const statuses = getNodeStatuses(db, taskId)
    const done = Object.entries(statuses).filter(([, v]) => v === 'done').map(([k]) => k)
    const skipped = Object.entries(statuses).filter(([, v]) => v === 'skipped').map(([k]) => k)
    const plan = buildPlan({ goal, dict, edges, done, skip: skipped, have })
    const prev = latestPlan(db, taskId)
    const version = (prev?.version ?? 0) + 1
    const diff = prev ? diffPlans(prev.payload, plan, prev.version) : null
    savePlan(db, { taskId, version, payload: plan })
    setPlanVersion(db, taskId, version)
    return { plan, statuses, version, diff }
  } finally {
    db.close()
  }
}
