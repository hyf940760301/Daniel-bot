# L0 契约 v0.1（待签字）

> 范围：core 与 packs 之间的边界。签字后冻结，改动需 ADR。
> 签字人：架构 owner（起草：我）；产品抽检。
> 状态：**草案**（2026-11-16）

---

## 一、数据包（pack）结构

```json
{
  "packId": "kol",
  "version": "1.0.0",
  "displayName": "红人",
  "schemaVersion": 1,
  "dict": "dict.json",
  "edges": "edges.json",
  "slots": "slots.json",
  "cards": ["cards/cpm.json", "cards/threshold.json"],
  "copy": "copy.json",
  "evals": { "train": "evals/train.jsonl", "holdout": "evals/holdout.jsonl" },
  "views": [{ "id": "board", "entry": "view.json" }]
}
```

| 文件 | 必填 | 内容 |
|---|---|---|
| `dict.json` | 是 | 能力项数组：id/name/intents/negatives/slots/depends_on/produces/owner |
| `edges.json` | 是 | `[{from,to,kind:"hard"|"soft",note}]` |
| `slots.json` | 是 | 槽位定义：key/label/required/source/default |
| `cards/*.json` | 否 | 判断卡：id/title/rule/rules[]/source；**数值不写进卡**，只写档位与引用键 |
| `copy.json` | 否 | 文案键值 |
| `evals/*.jsonl` | 否 | 评测集（holdout 不进仓） |

**校验**：`pack.schema.json`（JSON Schema）在加载时校验，不合格直接拒绝加载并报字段路径。

---

## 二、引擎接口（core 暴露给 packs）

```ts
interface Engine {
  loadPack(manifest: PackManifest): void          // 校验失败抛 PackInvalid，带字段路径
  route(utterance: string, ctx: Context): RouteResult
  plan(goal: Goal, ctx: Context): PlanResult
  writeIntent(target: WriteTarget): WriteIntent
}

interface WriteIntent {
  brandId: string
  listId?: string
  listName: string
  channelIds: string[]
  expectedCount: number
  fields: string[]
  willNotChange: string[]
  requiresConfirm: true
}

interface RouteResult {
  capabilityId: string | null
  candidates: Array<{ id: string; score: number }>   // 最多 3
  missingSlots: string[]
  reason: 'matched' | 'ambiguous' | 'out_of_scope' | 'no_match'
}

interface PlanResult {
  planId: string
  version: number
  nodes: Array<{ id: string; ready: boolean; reason?: string }>
  removed: string[]      // 本次重算去掉的
  added: string[]        // 本次重算新增的
}
```

**不变量**
1. `route` 不访问网络、不写库，纯函数。
2. `plan` 只读字典与边，不读业务数据。
3. `writeIntent` 只产出计划，不执行。

---

## 三、状态模型（本地 SQLite）

```sql
CREATE TABLE task        (task_id TEXT PRIMARY KEY, brand_id TEXT, goal TEXT, plan_version INTEGER,
                          status TEXT NOT NULL DEFAULT 'open', created_at TEXT, updated_at TEXT);
CREATE TABLE node_state  (task_id TEXT, node_id TEXT, status TEXT, updated_at TEXT, PRIMARY KEY (task_id, node_id));
CREATE TABLE plan_snap   (task_id TEXT, version INTEGER, payload TEXT, created_at TEXT, PRIMARY KEY (task_id, version));
CREATE TABLE write_op    (op_id TEXT PRIMARY KEY, task_id TEXT, brand_id TEXT, list_id TEXT, list_name TEXT,
                          channel_ids TEXT, expected_count INTEGER, written_count INTEGER, status TEXT,
                          idem_key TEXT UNIQUE, created_at TEXT, updated_at TEXT);
CREATE TABLE write_batch (op_id TEXT, batch_index INTEGER, channel_ids TEXT, ok_count INTEGER, status TEXT, error TEXT,
                          PRIMARY KEY (op_id, batch_index));
CREATE TABLE audit_event (event_id TEXT PRIMARY KEY, at TEXT, actor TEXT, action TEXT, target TEXT, payload TEXT);
CREATE TABLE meta        (key TEXT PRIMARY KEY, value TEXT);   -- schemaVersion / 迁移记录
```

`node_state.status` 只能是：`pending | doing | done | skipped | blocked`。
**完成/跳过只能由用户动作写入**，引擎不得自行置位。

---

## 四、ViewModel（渲染层唯一输入）

```ts
interface BoardVM {
  planVersion: number
  layers: Array<{ index: number; nodes: Array<NodeVM> }>
  current: string | null
  diff: { removed: string[]; added: string[] } | null
}

interface NodeVM {
  id: string
  name: string
  oneLine: string
  owner: 'bot' | 'daniel' | 'external'
  status: 'pending' | 'doing' | 'done' | 'skipped' | 'blocked'
  gap: boolean
  danielHint?: { text: string; condition?: string }
  nextId: string | null
}
```

**规则**：渲染层不许出现命令字符串、接口名、字段名；所有数据经 VM 翻译。

**审计写入规则**：`task.status`、`node_state.status`、`write_op.status` 每次变化，由引擎在同一事务写一条 `audit_event`；渲染层不写审计。

---

## 五、变更与签字

| 变更 | 要求 |
|---|---|
| 改 schema 字段 | ADR + 版本号 + 迁移脚本 |
| 加 pack | 只需满足本契约，不改 core |
| 改不变量 | ADR + 架构评审 |

签字后本文件冻结；v1.1（2026-11-16）按 ADR-0001 调整判断卡字段与数值边界。

---

## 六、质检记录（v0.1 → v1.0）

自查发现并已修正 6 处：

| # | 问题 | 修正 |
|---|---|---|
| 1 | 清单里 `capabilities` 与正文 `dict.json` 命名不一致 | 统一为 `dict` |
| 2 | pack 无 `schemaVersion`，将来无法迁移 | 加字段，加载时校验 |
| 3 | `writeIntent` 只有 target，缺人数/字段/不会改什么，无法驱动确认块 | 扩成完整 `WriteIntent` |
| 4 | `task` 无 `status`/`updated_at`，状态机落不了地 | 补字段 |
| 5 | 没有迁移记录表 | 加 `meta` 表 |
| 6 | 审计谁写没定义 | 明确"引擎同事务写，渲染层不写" |

**结论**：v1.0 冻结，日期 2026-11-16。签字：架构 owner（兼）；产品抽检：已授权代签。
