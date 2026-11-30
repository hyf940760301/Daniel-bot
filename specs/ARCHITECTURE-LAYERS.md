# 分层架构（代码落地版）

> 目标：新增能力不再"往 index.js 里塞"，每一层有固定位置、单向依赖、可验证。
> 2026-11-26 起因：内置黑名单被做成了工具，暴露"只有分层文档、没有分层代码"。

## 1. 层与文件（唯一约定）

| 层 | 文件 | 职责 | 依赖方向 |
|---|---|---|---|
| **知识库** | `lib/layers/knowledge.js` + `vendor/data/*.json` | 固定资料（黑名单、话术、口径）→ 系统提示段落 | 只读数据，不依赖其它层 |
| **能力层** | `lib/layers/capabilities.js` | 每个能力一条描述：意图/产出/反例/前置 | 可依赖知识库与工具层 |
| **匹配层（仅校验）** | `lib/layers/matcher.js` | 不参与运行时；用于校验能力签名能否区分开 | 依赖能力层 |
| **工序层** | `lib/layers/routing.js`（待建，现为 `KOL_ROUTING_SECTION`） | 什么时候走哪条流程 | 可依赖能力层 |
| **工具层** | `lib/index.js` 的 `ctx.tools.register` | 调 Daniel 真实接口 | 不依赖文案与提示 |
| **语义层** | 提示文本（各层内的 `text`） | 面向业务的话术 | 只被上层引用 |

**单向依赖：知识库 ← 能力 ← 工序，工具层独立。**

## 2. 知识库怎么注入（已实现）

```
vendor/data/kol-blacklist.json
  → lib/layers/knowledge.js 生成 knowledgeSections()
  → registerKnowledgeSection(ctx) 注册独立段落 name: 'daniel:knowledge', order: 20
  → 每次对话无条件进入系统提示
```

**禁止**：再把这些内容手抄进其它提示段（会形成第二个真源，改一处漏一处）。

**自检**：`DANIEL_DEBUG_PROMPT=1` 启动时，插件会在 stderr 打印该段落的行数与字符数。

## 3. 能力登记（待落地）

一个能力 = 一条描述，至少包含：

```js
{
  id: 'kol-blacklist',
  name: '红人合作黑名单',
  kind: 'knowledge',            // knowledge | tool | mixed（**由需求方指定，不由我判断**）
  knowledge: ['kol-blacklist'], // 引用的知识库条目
  triggers: ['问哪些红人有风险', '推荐红人前', '品类落在 DIY 3D打印/激光/泛科技'],
}
```

**没有 `triggers` 的能力等于没有入口**——用户不知道什么时候会用到它。

## 4. 验收（三层都要验）

| 层 | 验证方法 |
|---|---|
| 知识库 | 段落行数 > 0；`DANIEL_DEBUG_PROMPT=1` 有输出；真机问一句能直接答出 |
| 能力 | 触发词命中时能力被使用；不命中时不出现 |
| 工具 | 输出含 `ok` + `exitCode`；真机调用成功 |

## 5. 迁移进度

| # | 事项 | 状态 |
|---|---|---|
| 1 | 知识库层独立（`knowledge.js`）+ 黑名单从路由段移出，单一真源 | ✅ 完成 |
| 2 | 工序层拆出（`routing.js`，45 行） | ✅ 完成 |
| 3 | 能力层登记（`capabilities.js`，4 条能力 + `triggers` 校验） | ✅ 完成 |

**注册顺序（`apply()` 内）**：`routing`(order 60) → `knowledge`(20) → `capabilities`(30)。

**能力校验**：缺 `triggers` 或 `kind` 非法时，`registerCapabilityCatalog` 拒绝注册并在 stderr 报错——
响的是"能力没有入口"，而不是让一次无效登记静默混过去。

### 仍待做

- `index.js` 仍有 4729 行（工具实现与组装），下一步按域拆（kol / sov / brand / account）；
- 能力目录里 `sov` 等 `tools` 名字需与实际注册名逐一核对（现在只登记了名字，没有自动比对）。
