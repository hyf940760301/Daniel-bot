# G5 · 写入账本门禁（替代占位的 G4）

> 背景：G4 全文只有 `gate.skip(...)`，永远不可能 PASS，而计划把"G0–G4 全过"当验收。G5 是能真跑的那道。
> 解决：`lists.add-items` 按批写、无移除成员、进程一退内存账本就没 → 必须**先记账再动手**。

---

## 一、账本 schema（SQLite）

```sql
CREATE TABLE write_op (
  op_id           TEXT PRIMARY KEY,   -- uuid
  task_id         TEXT NOT NULL,
  brand_id        TEXT NOT NULL,
  list_id         TEXT,               -- 新建时先空，创建后回填
  list_name       TEXT NOT NULL,
  channel_ids     TEXT NOT NULL,      -- JSON 数组
  expected_count  INTEGER NOT NULL,
  written_count   INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL,      -- planned|running|partial|done|failed|cancelled
  idem_key        TEXT NOT NULL UNIQUE, -- sha256(brand_id + list_id + sorted(channel_ids))
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE write_batch (
  op_id       TEXT NOT NULL,
  batch_index INTEGER NOT NULL,
  channel_ids TEXT NOT NULL,          -- 本批实际提交的
  ok_count    INTEGER NOT NULL,
  status      TEXT NOT NULL,          -- ok|failed
  error       TEXT,
  PRIMARY KEY (op_id, batch_index)
);
```

**三条硬规则**
1. 先写 `planned` 行，再发第一批请求；不允许"先写后记"。
2. 每批完成立刻更新 `write_batch` 与 `written_count`（同事务）。
3. 终态不回退：`done`/`failed`/`cancelled` 不可改回 `running`。

---

## 二、断点续跑（回读差集）

```
重启 → 找 status in (planned, running, partial) 的 op
     → 读 list items（daniel lists items）
     → 目标集合 - 已有集合 = 缺集
     → 只补缺集，batch_index 从 max+1 继续
     → 补完回读，count 一致才置 done
```

**必须处理**：目标名单被人工改过（多了/少了人）→ 以"目标集合"为准补，多出来的人**不删**（无移除接口），在回执里明说。

---

## 三、门禁断言（g5-write-ledger-gate.mjs）

| # | 断言 | 方法 |
|---|---|---|
| G5-1 | 崩溃后无重复 | 第 2 批后注入 `process.exit(1)`，重启续跑，最终名单人数 == 期望，且无重复 channel |
| G5-2 | 账本状态正确 | 崩溃后 `status='partial'`、`written_count` == 前两批之和 |
| G5-3 | 幂等键生效 | 同一目标集合提交两次，第二次不产生新写入 |
| G5-4 | 差集只补差额 | 预置 5 人已存在，期望 34 → 只写 29 |
| G5-5 | 失败不静默 | 单批失败 → 该批 `failed`，`op.status='partial'`，回执含差异 |
| G5-6 | 回读不一致可发现 | 人为改名单后回读，断言抛出差异而非报成功 |

**通过标准**：六条全过；任一失败即 G5 红，发版阻断。

---

## 四、与 G4 的关系

| 项 | 处理 |
|---|---|
| G4 | 从验收链摘除，文件保留但标注"占位，不参与发版判定" |
| G5 | 进 `run-all.mjs`，I4 结束时首次跑，I6 复跑 |

---

## 五、反方意见

**反方 1：崩溃注入测试难写，容易变成"模拟"而不是真崩。**
→ 用真子进程 + `process.exit(1)` + 重启用例，不 mock；跑在临时 DANIEL_HOME 上，不碰真数据。

**反方 2：账本放本地 SQLite，多设备会分叉。**
→ 当前只支持单机；多设备同步不在本版范围，文档写明。

---

## 六、实现时发现的真问题（2026-11-16）

**现象**：崩溃那批"请求已发出、响应没回来"，账本只记确认过的批次 → 续跑完成后 `written_count` 比实际少，状态卡在 `partial`。

**根因**：账本记的是"确认数"，不是"实际数"；崩溃窗口内的写入不可见。

**修正**：续跑结束后必须**回读对账**——以名单实际人数为准，`reconcile(opId, actualCount)` 决定终态。账本只负责"知道写到哪、别重复"，终态由回读决定。

**这条已进 G5-1 断言**：崩溃 → 重启 → 补差 → 回读 33 人 → `done`。
