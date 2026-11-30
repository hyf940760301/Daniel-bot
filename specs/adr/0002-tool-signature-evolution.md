# ADR-0002 · kol_guide 工具签名演进与基线重采

- 日期：2026-11-16
- 状态：已采纳

## 背景

`kol_guide` 新增了四个参数：`taskId`（带进度）、`brandId`、`have`（已有物）、`stage`（用户当前阶段）。
`tests/golden/baseline.json` 里记录的仍是旧签名（只有 from/question/to），diff 报 3 处「工具签名变化」。

## 决策

1. **签名变更视为契约变更**：走本 ADR，不静默改基线。
2. 四个参数全部可选，不传时行为与旧版一致（向后兼容）。
3. 重新采集基线：`node tests/golden/capture.mjs --out tests/golden/baseline.json`，并在 CHANGES 里记录。
4. 之后任何工具参数变更，必须同时更新 ADR 与基线，否则 G 门禁红。

## 代价

- 基线重采后，旧版输出的字节差异不再可追；已用 git 历史保留旧基线。

## 失效条件

若未来要求"参数只增不改、且基线不可重采"，则改为在基线里维护多版本签名白名单。

---

## 附记 · 2026-11-18（第二次签名变更）

| 变更 | 工具 | 原因 |
|---|---|---|
| `brand` 必填 → 可选 | daniel_brand_view / daniel_deep_research | 用户裁定：品牌不能成为执行前置（只保留 workspace） |
| 新增 `workspace` | kol_guide | 路由需要 workspace 才能给出「可直接执行」 |
| 输出新增 `口径` / `口径说明` | kol_guide / clarify / screen_ask 等 | 跨品牌执行时明确标注口径 |

**处理**：`capture.mjs` 新增 `--accept-signature <ADR>`（必须同时给 `--only`），放行参数表的有意变更，
并把变更写进基线的 `signatureAudit` 审计账（本次记录：参数表变化 3 个工具、注册数 23 → 23）。

**为什么不是直接重采**：`--update` 默认拒绝签名变化，防止"顺手把基线洗白"；放行必须点名 ADR 与工具清单。

---

## 附记 · 2026-11-22（第三次签名变更：大池子检索）

| 变更 | 工具 | 原因 |
|---|---|---|
| **新增工具** `daniel_pool` | — | 候选池落盘：`append`（按 jobId 追加，两段式）／`read`（分页＋排序）／`dedupe`（按频道编号去重、保留最早来源） |
| 新增可选 `targetCount` | daniel_deep_research / daniel_open_research | 目标条数（默认 100、上限 500）：提交后回「目标／已取回／还差多少」，完成仍差人时给「补搜建议」 |
| 新增可选 `pool`；`handles` 必填 → 可选 | daniel_kol_screen | 二筛三筛直接吃候选池（`pool: <品牌>`），与 `handles` 二选一（运行时校验恰好给一个） |
| 输出新增目标三件套 | daniel_research_status / daniel_research_results | 两个查询口都回「目标条数／已取回／还差多少」；完成且差人时带 `补搜建议` |

**处理**（本机实际执行的命令）：

```bash
node tests/golden/capture.mjs --update tests/golden/baseline.json \
  --only daniel_pool,daniel_kol_screen,daniel_deep_research,daniel_open_research,daniel_research_status,daniel_research_results \
  --reason "2026-11-22 大池子检索：新增 daniel_pool（append/read/dedupe）、deep/open 新增 targetCount、kol_screen 支持 pool 吃池子；按 ADR-0002 重采签名" \
  --accept-signature ADR-0002 --accept-new-tool daniel_pool
```

- 基线 `registeredCount` 26 → 27；`signatureAudit` 记：新增 `daniel_pool`、参数表变化
  `daniel_kol_screen`／`daniel_deep_research`／`daniel_open_research`。
- 新增离线用例：`pool_read_missing`／`pool_append_no_job`／`pool_dedupe_empty`／`kol_screen_pool_missing`
  （都只跑不落盘、不取数的分支；池子品牌用 `__golden__` 前缀保证本机无同名池子）。
- 重采后 `node tests/golden/diff.mjs`：字段层 0 失败、字节层 31/31 一致。
- 另修正一处**可复跑性**问题：只读一个还不存在的池子时，返回不写当前时间戳
  （否则同一份空池子每次读出的字节都不同，基线无法逐字节比对）。
