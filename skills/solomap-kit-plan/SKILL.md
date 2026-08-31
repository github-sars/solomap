---
name: solomap-kit-plan
description: 把单个需求/想法拆解成 1-3 张可执行卡片并写入看板。当用户说"帮我规划一下"、"拆解一下"、"做成看板卡片"，且范围限于单个功能/Bug/小研究任务时触发。
---

# solomap-kit-plan

## 触发时机

- 用户提出单个需求、Bug、研究任务。
- 用户说"帮我规划一下这件事"。
- 任务规模小到 1-2 个 Agent 会话可完成。
- 大型项目级规划请改用 `solomap-kit-project-plan`。

## 前置条件

- 目标项目已通过 `solomap-kit-init` 完成初始化。
- 用户已说明需求背景、目标、约束。

## Agent 执行流程

### 第 1 步：澄清需求

如果用户描述含糊，必须追问：

- 目标是什么？做完之后什么样算成功？
- 影响范围（文件、模块、用户旅程）？
- 是否依赖外部服务、生产数据或付费资源？

### 第 2 步：读取北极星，逐卡语义比对

若目标项目存在 `docs/north-star.md`（或 `.solomap/north-star.md`），必须先读取，并对每张候选卡做一次语义比对：

- 该卡是否触碰「非目标」中明确排除的事项？
- 该卡服务于「项目目标」中的哪一条？

疑似冲突时**必须先与用户讨论**，三种出路：修改卡片范围、确认后越过（创建时传 `northStarOverride` 说明理由）、或推动用户修订北极星。**禁止未经用户确认自行越过**——MCP 侧的机器检测命中时同样遵守此纪律。

### 第 3 步：拆解为 1-3 张卡片

每张卡片必须满足卡片创建门禁：

- 有明确目标。
- 能在 1-2 个 Agent 会话内完成。
- 至少 2 条可验证完成标准。
- 能提供可验证证据。

### 第 4 步：通过 MCP 写入卡片

必须真实调用 MCP 工具，禁止仅输出伪代码示例。对每张卡片调用。若 `create_card` 返回「北极星检测到疑似冲突」错误，不得直接重试，必须先向用户展示冲突详情并讨论，确认后才可带 `northStarOverride` 重新提交：

```text
solomap.create_card({
  "project": "$TARGET_PROJECT",
  "title": "实现某功能",
  "description": "背景：…\n目标：…\n影响范围：…",
  "type": "feature",
  "priority": "high",
  "agentPrompt": "请修改 X 文件实现 Y，并运行 Z 验证；产出 Markdown 设计说明。",
  "completionCriteria": [
    "X 文件含 Y 函数并通过 unit test",
    "运行 `npm test` 输出 all pass",
    "README 已补充相关 API 说明"
  ],
  "dependencies": [],
  "mode": "standard"
})
```

**轻量模式**：对于简单的 chore/docs/bug 修复（如修 typo、补注释），可以使用轻量模式减少流程开销：

```text
solomap.create_card({
  "project": "$TARGET_PROJECT",
  "title": "修复 README 中的 typo",
  "type": "docs",
  "priority": "low",
  "mode": "lightweight",
  "completionCriteria": ["README typo 已修复"],
  "dependencies": []
})
```

轻量模式约束：仅限 `chore`/`docs`/`bug` 类型 + `low`/`medium` 优先级；Spec 门禁可跳过；单条完成标准时可自动通过 review。

### 第 5 步：读取看板验证

写入后调用 `solomap.get_board` 确认卡片已写入；输出给用户的内容应包括：

- 已创建卡片的 id、title、priority、completionCriteria。
- 建议执行顺序（依赖关系）。
- **明确提示**：每张卡进入 Ready 前必须先撰写 Spec，触发 `solomap-kit-spec` 完成规划。

### 第 6 步：引导 Spec 撰写

提醒用户：

- 新卡当前处于 `Backlog`，**不能直接执行**。
- 推荐对每张卡片立即触发 `solomap-kit-spec` 完成规格说明，再由 `solomap-kit-next` 推进。
- 主循环 `solomap-kit-main-loop` 在执行前也会自动检查 spec 缺失情况。

## 注意事项

- `completionCriteria` 必须是可被 evidence 验证的具体描述，禁止"功能完成"、"代码写完"这种空话。
- 如果涉及外部服务或破坏性操作，应在 `description` 中注明并标记为 `urgent` 或要求用户确认。
- 不要一次拆出超过 3 张卡片；超过请改用 `solomap-kit-project-plan`。

## 结束条件

- 卡片已写入目标项目 `.solomap/board.json`。
- 用户确认拆解合理。
- 已建议下一步动作。
