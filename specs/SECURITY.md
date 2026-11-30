# SECURITY — 凭据与登录的风险清单

> 本文件记录**已知风险与当前处置**，避免把"已遮蔽"误当成"已安全"。

## 1. 内置凭据（TokenHub key / Langfuse key）

**当前处置**：AES-256-GCM 密文随包分发，口令由多段常量拼接，运行时解密后注入环境变量。

**这解决什么**：包里 grep 不到明文（`grep -r "sk-"` 归零）。

**这不解决什么**：拿到 DMG 的人可以逆向取出三段口令 → 解密 → 得到 key。
**结论：混淆级保护，不是保密级保护。**

**真正解法**：服务端签发短期凭据（客户端永不持有长期 key），或所有模型/上报请求经代理转发。

**影响面**：
- TokenHub key 泄露 = 额度被任意消耗（计费在我们账号）；
- Langfuse secret 泄露 = 可向项目注入/删除数据，观测不可信。

## 2. 登录会话

- 落点：`<DANIEL_HOME>/session/session.json`，目录 0700 / 文件 0600。
- **内容是明文 cookie**：同机其它有权限进程、备份、迁移打包都能读到。
- 建议（未做）：存入 macOS Keychain，文件只留引用。

## 3. 已符合要求的部分（不要倒退）

| 项 | 现状 |
|---|---|
| 登录窗口 | `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true` |
| IPC 来源校验 | 校验 `sender === window.webContents` 且为主 frame |
| 密码 | 只在内存，不落盘、不进日志 |
| 日志 | 不含 cookie / 密码 |
| 渲染进程可见数据 | 仅邮箱，**拿不到 cookie** |

## 4. 待办

1. 内置 key 改为服务端签发（消除第 1 条）；
2. 会话存 Keychain（第 2 条）；
3. Langfuse userId 改哈希（降低 PII 外发）。
