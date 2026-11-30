/**
 * 看板数据：把计划引擎的输出装成客户端 board-store 认的那一包。
 *
 * 为什么单独一个模块：`kol_guide` 与两条检索通道（deep／open）出计划时都要给同一份
 * 「定位＋计划」；客户端按 `定位` / `已完成` / `计划.分层` / `计划.节点` / `计划.就绪`
 * 解析，字段名与 kol_guide 的输出逐字一致，改这里就等于同时改三处。
 *
 * 进度口径（2026-11-20 修）：看板的「完成数」原先只靠浏览器 localStorage 里的旧标记，
 * 而 v5 把标记写入路径删掉了，于是列头永远是「完成 0」。现在这里按**当前定位**把
 * 定位之前的节点算作已完成，随回执一起下发：`已完成`（节点 id 数组，按看板顺序）＋
 * 每个节点的 `状态`（done／now／todo，与客户端 BoardNodeState 同一套词）。定位之后
 * 的节点绝不标完成；`就绪` 也不再包含已完成的节点。
 *
 * 边界：只读包内字典与依赖边（不读业务数据、不写盘、不联网），也不替用户决定进度。
 */
import { KOL_NODES } from './kol-guide.js'
import { loadDict } from './router.js'
import { buildPlan, loadEdges } from './planner.js'

/** 默认目标：2.4（落库）；默认定位：2.1（找候选）——用户说"帮我找红人"时就在这一步。 */
export const DEFAULT_GOAL = '2.4'
export const DEFAULT_CURRENT = '2.1'

/**
 * 生成看板数据。
 *
 * 已完成集合的算法只有一条：按 14 节点的执行顺序，**定位之前**且在这轮计划里的节点
 * 算完成（定位自己算 `now`，之后算 `todo`）。不读本地标记、不把定位之后算完成。
 * @param {{goal?:string, current?:string}} [input] 目标节点与当前定位节点
 * @returns {{定位:{id:string,name:string}, 已完成:string[], 计划:{分层:Array,节点:Array,就绪:string[],已完成:string[]}}}
 */
export function boardPayload ({ goal = DEFAULT_GOAL, current = DEFAULT_CURRENT } = {}) {
  const dict = loadDict()
  const edges = loadEdges()
  const currentId = String(current)
  const currentIndex = KOL_NODES.findIndex(n => n.id === currentId)

  /* 先按目标算出这轮计划，再取「定位之前 ∩ 计划内」作为已完成：定位不在计划里
   * （或认不出来）时集合为空，绝不回头把前面的节点猜成完成。 */
  const goalId = String(goal)
  const planned = new Set(buildPlan({ goal: goalId, dict, edges }).nodes.map(n => n.id))
  const doneIds = currentIndex < 0
    ? []
    : KOL_NODES
        .filter((node, index) => index < currentIndex && planned.has(node.id))
        .map(node => node.id)
  const doneSet = new Set(doneIds)

  /* 把已完成喂给计划引擎：后面节点的 reason／ready 才算得对（例如 2.1 不再「等 1.3」）。 */
  const built = buildPlan({ goal: goalId, dict, edges, done: doneIds })
  const nodes = built.nodes.map(node => ({
    ...node,
    // 已完成的节点不再「就绪」；定位之后仍由依赖边决定（通常是 false）。
    ready: doneSet.has(node.id) ? false : node.ready,
    // 客户端 BoardNodeState 的三个词：done / now / todo（skipped 仍由本地旧标记表达）。
    状态: doneSet.has(node.id) ? 'done' : (node.id === currentId ? 'now' : 'todo'),
  }))
  const done = KOL_NODES.filter(node => doneSet.has(node.id)).map(node => node.id)
  const node = KOL_NODES.find(n => n.id === currentId)

  return {
    定位: { id: currentId, name: node ? node.name : currentId },
    // 看板列头的「完成 N」按这个集合算；顺序沿用 14 节点的执行顺序。
    已完成: done,
    计划: {
      分层: built.layers,
      // 节点字段沿用 buildPlan：id／name／owner／ready（未就绪时带 reason）＋ 状态。
      节点: nodes,
      就绪: nodes.filter(n => n.ready && !doneSet.has(n.id)).map(n => n.id),
      // 与顶层同源，供只读「计划」子对象的旧调用方使用。
      已完成: done,
    },
  }
}
