---
name: solomap-kit-next
description: 推荐下一张最应执行的卡片，说明推荐原因和执行入口。当用户问"下一步做什么"、"现在该执行哪张卡"、"看看推荐"时触发。
---

# solomap-kit-next

## 触发时机

- 用户问"下一步做什么"。
- 当前卡片刚刚完成，需要继续推进。
- 看板上有多张候选卡片，需要选择。

## 推荐规则

1. 优先选择 `Ready` 状态中优先级最高且**依赖已满足**的卡片。
2. 同优先级卡片之间，优先选择**被更多其他卡片依赖**的卡片（拓扑排序）。
3. 若无 `Ready`，回退到 `Backlog` 中依赖已满足且优先级最高的卡片。
4. 都没有则提示用户新建卡片或解除阻塞（会告知有多少张因依赖被跳过）。

## Agent 执行流程

### 第 1 步：调用 MCP 工具

```text
solomap.get_next_card({ "project": "$TARGET_PROJECT" })
```

### 第 1.5 步（可选）：获取全局执行计划

如果用户关心整体进度或有多张候选卡片：

```text
solomap.get_execution_plan({ "project": "$TARGET_PROJECT" })
```

展示：可执行卡片数、缺 spec 数、阻塞数、建议执行顺序、预估批次。

### 第 2 步：呈现推荐

向用户展示：

- 卡片 id、标题、当前状态、优先级、类型。
- 推荐原因（来自 `reason` 字段）。
- 完成标准与 `agentPrompt`。
- 建议的下一步动作：触发 `solomap-kit-execute-card` 立即执行，或继续 `solomap-kit-next` 查看其他选项。

### 第 3 步：检查依赖

如果推荐的卡片有 `dependencies`，自动调用 `solomap.get_board` 检查依赖卡片状态：

- 全部 `Done`：可以执行。
- 任一非 `Done`：提示用户先完成依赖或选择无依赖卡片。

### 第 4 步：检查 Spec

调用 `solomap.read_spec` 检查推荐卡片的 spec：

- `exists: true` → 卡片已规划，可直接进入 `solomap-kit-execute-card`。
- `exists: false` → 提示用户先触发 `solomap-kit-spec` 完成规划，再执行。

## 注意事项

- 不要在用户尚未确认的情况下自动启动执行；本 Skill 只负责推荐。
- 如果用户明确说"执行下一张"，应紧接着触发 `solomap-kit-execute-card`。

## 结束条件

- 用户接受推荐 → 进入 `solomap-kit-execute-card`。
- 用户选择其他卡片 → 等待用户指定 `cardId`。
- 没有可执行卡片 → 回到 `solomap-kit-plan`。
