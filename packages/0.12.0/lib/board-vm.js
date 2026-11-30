/**
 * BoardVM：计划引擎的输出 → 画板能直接渲染的结构（见 L0-CONTRACTS §四）。
 *
 * 渲染层不许自己算依赖、不许读字典；它只认这里的字段。
 */
import { KOL_NODES } from './kol-guide.js'
import { backingOf, rawOf } from './modules.js'

/* external 保留：本地进度库里可能存着 34 节点时代的旧计划快照，渲染时不能把它变成 bot。
 * 现役 14 个节点一律走 modules 的执行口径（见 nodeVM），external 只服务旧快照。 */
const OWNER = { bot: 'bot', daniel: 'daniel', user: 'user', external: 'external', gap: 'gap' }

/**
 * 把分层计划翻成 BoardVM。
 * @param {{nodes:Array,layers:Array}} plan buildPlan 的输出
 * @param {{current?:string|null, done?:string[], diff?:{added:string[],removed:string[]}|null}} state 进度
 * @returns {object} BoardVM
 */
export function toBoardVM (plan, state = {}) {
  const done = new Set(state.done ?? [])
  const meta = new Map(KOL_NODES.map(n => [n.id, n]))
  const layers = plan.layers.map(l => ({
    index: l.index,
    nodes: l.nodes.map(id => nodeVM(id, plan, meta, done, state.current)),
  }))
  return {
    planVersion: state.planVersion ?? 1,
    layers,
    current: state.current ?? null,
    diff: state.diff ?? null,
  }
}

function nodeVM (id, plan, meta, done, current) {
  const n = plan.nodes.find(x => x.id === id) ?? {}
  const m = meta.get(id) ?? {}
  const cap = m.what ?? ''
  /* 归属同源：现役节点以 modules 的执行口径为准（与 kol_guide 的「节点能力」一致）；
   * 旧编号快照没有映射时才回落计划引擎给的 owner，external 因此仍可渲染。 */
  const owner = rawOf(id) ? backingOf(id).kind : (n.owner ?? m.own ?? 'bot')
  const status = done.has(id) ? 'done' : (current === id ? 'doing' : (n.ready ? 'pending' : 'blocked'))
  const idx = plan.nodes.findIndex(x => x.id === id)
  const next = plan.nodes[idx + 1]
  return {
    id,
    name: n.name ?? m.name ?? id,
    oneLine: cap,
    owner: OWNER[owner] ?? 'bot',
    status,
    gap: owner === 'gap',
    ...(cap && owner === 'daniel' ? { danielHint: { text: cap } } : {}),
    nextId: next ? next.id : null,
  }
}

/** 计划重算后给画板的 diff 文案。 */
export function diffLine (diff) {
  if (!diff) return null
  const parts = []
  if (diff.removed?.length) parts.push(`去掉 ${diff.removed.length} 步`)
  if (diff.added?.length) parts.push(`新增 ${diff.added.length} 步`)
  return parts.length ? parts.join('、') : null
}
