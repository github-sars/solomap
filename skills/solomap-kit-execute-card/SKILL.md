---
name: solomap-kit-execute-card
description: 执行单张卡片：移动到 Running、按 agentPrompt 做真实交付、记录 run 和 evidence。当用户说"执行这张卡"、"开始这个任务"、"做这张卡"时触发。
---

# solomap-kit-execute-card

## 触发时机

- 用户指定 `cardId` 要求执行。
- 用户接受了 `solomap-kit-next` 的推荐。
- 卡片状态为 `Backlog` 或 `Ready`。

## 前置条件

- 目标项目 `.solomap/` 已初始化。
- 卡片的 `agentPrompt` 与 `completionCriteria` 已明确。
- 卡片依赖的前置卡片都已 `Done`。

## Agent 执行流程

### 第 1 步：读取卡片与 Spec

```text
solomap.get_board({ "project": "$TARGET_PROJECT" })
solomap.read_spec({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

定位 `cardId` 对应的卡片，确认 `status`、`agentPrompt`、`completionCriteria`、`dependencies`，并通读 Spec 内容。

**项目级契约检查**（对齐层，ADR-0008）：若目标项目存在以下文件，执行前必须阅读并全程遵守：

- `docs/adr/INDEX.md`：技术选型与架构决策以生效中的 ADR 为准，违反即违规；
- `docs/glossary.md`：命名必须使用术语表英文名，禁用同义词；
- `docs/defensive-patterns.md`：改动涉及 server/ 并发、文件写、事件追加代码前必读，违反其规则视同违反 ADR；
- 改动范围严格限定在 Spec 声明的文件清单内，越界改动复核必打回；架构级变更不得顺手完成，须先走 `solomap.request_spec_change`。

**如果 spec 不存在（`exists: false`）**：

- 轻量模式（`mode: "lightweight"`）卡片：Spec 为可选，可跳过此步直接执行。
- 卡片仍在 `Backlog`：先触发 `solomap-kit-spec` 写完 spec，再回到本步骤。
- 卡片已在 `Ready` 之后但 spec 缺失（异常情况）：补写 spec 后再继续。

### 第 1.5 步：检查依赖

如果卡片有 `dependencies`，调用 `solomap.get_board` 检查所有依赖卡片是否为 `Done`：

- 全部 `Done` → 继续执行。
- 任一非 `Done` → 停止执行，提示用户先完成依赖卡片或选择无依赖卡片。

### 第 2 步：分支管理（创建工作分支）

在开始执行前，创建卡片专属工作分支：

1. 确保当前在主分支（main/master）。
2. 拉取最新代码：`git pull origin <主分支>`。
3. 创建并切换到卡片工作分支：`git checkout -b card/<cardId>`。
4. 记录 `baseCommit`（当前 HEAD commit hash），后续传入 `record_run`。

> 分支命名规范：`card/<cardId>`，如 `card/card_abc123`。

### 第 3 步：状态流转到 Running

如果卡片在 `Backlog`（前置：spec 已就绪，或轻量模式）：

```text
solomap.move_card({ "project": "$TARGET_PROJECT", "cardId": "<id>", "status": "Ready" })
solomap.move_card({ "project": "$TARGET_PROJECT", "cardId": "<id>", "status": "Running" })
```

> ⚠️ 第一条 move 调用如果 spec 缺失会被 MCP 拒绝（standard 模式），轻量模式会记录 soft warning 并放行。

如果在 `Ready`：

```text
solomap.move_card({ "project": "$TARGET_PROJECT", "cardId": "<id>", "status": "Running" })
```

### 第 4 步：按 Spec 执行真实交付

执行的"剧本"以 spec 中的"实现拆解"和"验收标准"为准，`agentPrompt` 作为补充指令：

- 严格修改 spec 列出的文件路径。
- 复用 spec 中给出的接口契约、数据模型。
- 运行 spec 中"验证方式"对应的命令、测试。
- 文件操作请使用编辑工具直接修改，**不要**仅打印命令让用户复制。
- 如果实施过程中发现 spec 有误或遗漏，**不要**沉默改动；调用 `solomap.write_spec` 更新 spec 后再继续。

### 第 5 步：记录 run

执行结束（成功或失败）必须写入 run，并填写分支和 commit 信息：

```text
solomap.record_run({
  "project": "$TARGET_PROJECT",
  "cardId": "<id>",
  "agentCli": "<当前 Agent 名称>",
  "command": "本轮主要命令或操作摘要",
  "status": "success | failed | partial",
  "outputSummary": "本轮交付、验证结果、剩余风险",
  "touchedFiles": ["本轮修改或新增的文件路径", "…"],
  "baseCommit": "<执行前的 commit hash>",
  "headCommit": "<执行后的 commit hash>",
  "workingBranch": "card/<cardId>"
})
```

执行中做过方案取舍时，调 `solomap.record_decision` 并填 `alternatives`（被否决的备选方案，只记真实考虑过的）。

### 第 6 步：为每条完成标准补证据

对每条 `completionCriteria` 调用：

```text
solomap.add_evidence({
  "project": "$TARGET_PROJECT",
  "cardId": "<id>",
  "type": "file_change | test_result | command_output | manual | screenshot | action_result",
  "criterion": "<对应的完成标准原文>",
  "description": "说明这条证据如何支撑该标准",
  "data": "可核验的文件路径、命令输出或截图链接"
})
```

**Evidence 类型说明**：
- `action_result`：外部系统操作结果（如创建 PR、发送通知），data 字段填写操作结果的 URL 或 ID。
- 优先使用 `test_result` 和 `command_output`，它们的证据强度高于 `manual`。

**最小验证证据义务**：验证方式与变更面匹配——改动哪些文件，就跑能覆盖这些文件的最窄测试/检查；已通过的证据不因 commit/push/状态流转等流程动作重复索取（对照 dsh pre-push-checks 的最小证据集原则，调查报告 §3.10）。

### 第 7 步：完成检查

```text
solomap.check_completion({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

根据返回结果决定下一步：

- `pass: true` → 调用 `solomap.move_card` 进入 `Review`，触发 `solomap-kit-review-card`。
- `qualitySignals` 非空 → 在进入 Review 前审阅质量信号，必要时补充更强的证据。
- 缺证据 → 移动到 `NeedsEvidence`，继续补证据。
- 任务失败 → 移动到 `Blocked` 并记录原因。

### 第 8 步：分支收尾

执行结束后，整理分支状态：

1. **关闭成功**（卡片最终进入 Done）：
   - 提交所有改动到 `card/<cardId>` 分支。
   - 切回主分支：`git checkout main`（或 `master`）。
   - 合并卡片分支：`git merge card/<cardId>` 或提示用户创建 PR。

2. **revise/blocked**：
   - 保留 `card/<cardId>` 分支不删除。
   - 下次 revise 时继续在同一分支上工作。

## 安全约束

- 如果 `agentPrompt` 涉及：外部服务调用、生产数据修改、付费资源、删除/覆盖性命令，**必须暂停请求用户确认**，写一条 `manual` evidence 记录用户授权。
- 同一轮只聚焦一张卡，禁止跨卡批量操作。
- 文档整理是执行的一部分：每张卡都应更新 README / 设计文档 / 决策记录中的一项。

## 结束条件

- 卡片进入 `Review`、`NeedsEvidence` 或 `Blocked`。
- run 已记录，evidence 至少覆盖部分完成标准。
- 用户已被告知本轮交付内容与下一步建议。
