# CHANGES · 红人链路引导（S6 第一片）

## 做了什么

在「能做什么」面板里加了一条**红人链路**入口：三阶段 34 个节点，每个节点标清
**Bot 做 / 去别处做 / 没有依据**，点开看这一步做什么、可以怎么说，点一下把示例写进输入框（未发送）。

## 文件

| 文件 | 作用 |
|---|---|
| `packages/client/ui-capability-map/src/client/kol-guide.data.ts` | 3 阶段 34 节点数据（含归属与示例话术） |
| `packages/client/ui-capability-map/src/client/KolGuide.tsx` | 视图组件（展开/收起、填充、缺口说明） |
| `packages/client/ui-capability-map/src/client/KolGuide.module.css` | 样式（沿用面板的间距与色阶） |
| `packages/client/ui-capability-map/src/client/locales.ts` | 新增 10 个 zh/en 键 |
| `RoleGuide.tsx` | 面板内切换：能力指南 ↔ 红人链路 |
| `tests/kol-guide.client.spec.tsx` | 4 个契约测试 |
| `tests/capability-map.client.spec.tsx` | 按钮计数随第二个入口更新 |

## 验证

- `tsc -b packages/client/ui-capability-map/tsconfig.json` 通过
- `vitest run packages/client/ui-capability-map`：**353 passed / 9 skipped**
- `pnpm -C packages/client/ui-capability-map bundle` 成功（client.js 355.93 kB）

## 边界

- 只读：点击只写未发送草稿，不发送、不调接口、不写 Daniel。
- 只做红人线；营销线未动。
- 缺口节点不给填充按钮，直接说明"没有依据"。

---

## 第二片：对话工具（S6）

### 新增工具

| 工具 | 作用 |
|---|---|
| `kol_guide` | 把一句话定位到 34 节点中的某一步，返回这一步做什么、归属、这一轮计划、缺口 |
| `kol_calc` | 用均播算 CPM 并对照基准；条数×预算算单价上限；周目标×成功率算每日发送量 |

插件工具数：**20 → 22**。

### 文件

- `lib/kol-guide.js`：纯函数（节点、定位、计划、CPM、预算、每日量、缺口、写库意图、失败提示）
- `lib/index.js`：注册两个工具
- `tests/kol-guide.test.mjs`：8 个测试
- `tests/golden/baseline.json`：**有意重建**（工具签名变化 2 处 + 26 个用例输出字节随之变化）

### 验证

- `node --test tests/kol-guide.test.mjs`：8/8
- `node tests/golden/diff.mjs`：字段层 0 失败、字节层 26/26 一致
- 插件重打包：**223 文件**、root hash `2a8cb317…`
- `g1-contract-gate`：PASS 10 / 0（2 跳过：需打包产物）
- 补丁与工作区 diff 逐字节一致（`fdd34f3d…`）

### 边界

两个工具都只读：不写 Daniel、不发邮件；`kol_calc` 没给成功率时返回"让用户给"，不猜。
