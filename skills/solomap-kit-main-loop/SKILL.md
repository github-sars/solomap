---
name: solomap-kit-main-loop
description: 自动持续推进看板：循环读取下一张卡 → 执行 → 校验 → 复核 → 关闭 → 再取下一张，直到满足退出条件。当用户说"自动执行整个项目"、"持续推进看板"、"执行到全部完成"时触发。
---

# solomap-kit-main-loop

## 触发时机

- 用户要求自动连续执行多张卡片。
- 已完成项目级规划，存在多张 `Ready` / `Backlog` 卡片。
- 用户希望 Agent 自主选卡，而非逐张手动指定。

## 启动前必做

1. **确认退出条件**：执行上限（卡片数 / 时间 / 直到首张阻塞）、是否允许涉外操作、是否允许在无人值守下完成关闭。
2. 读取看板摘要 `solomap.get_board` 确认当前规模。

## 启动阶段：全局规划扫描

在进入主循环之前，执行一次全局规划扫描：

1. 调用 `solomap.get_execution_plan({ project })` 获取全局视图。
2. **读取项目级契约**（如存在）：`docs/north-star.md`（目标/非目标）、`docs/adr/INDEX.md`、`docs/glossary.md`，整个循环过程全程遵守。
3. 向用户报告：
   - 共 N 张可执行卡片，M 张缺 spec，K 张因依赖阻塞。
   - 建议执行顺序（拓扑排序结果）。
   - 预估批次数（按依赖层级）。
   - 文件热区警告（如有多张卡片修改同一文件）。
4. 如果存在缺 spec 的卡片：
   - 提示用户是否要先批量补写 spec。
   - 或跳过这些卡片，只执行已有 spec 的。
5. 用户确认后进入主循环。

## 主循环结构

每轮循环按以下顺序执行（基本等价于 `solomap-kit-execute-card` 的强化版）：

1. `solomap.get_next_card({ project })` 取下一张卡（已支持依赖感知，会跳过依赖未满足的卡片）。
2. 若返回 `card == null` → **退出循环**（reason 中会说明是否有因依赖被跳过的卡片）。
3. `solomap.read_spec(... cardId)` 检查 spec；若缺失：
   - 轻量模式（`mode: "lightweight"`）：跳过 spec，直接继续。
   - 标准模式：触发 `solomap-kit-spec` 撰写并 `solomap.write_spec` 写入。
4. **创建工作分支**：`git checkout -b card/<cardId>` 并记录 `baseCommit`。
5. `solomap.move_card(... "Ready")`（若卡在 Backlog）→ `solomap.move_card(... "Running")`。
6. 按 spec 中的"实现拆解"与 `agentPrompt` 做真实交付（修改代码、写文档、运行测试）。
7. 整理本轮文档（README / 设计说明 / 决策记录）。
8. `solomap.record_run(...)` 写入运行记录（含 baseCommit、headCommit、workingBranch）。
9. 对每条完成标准调用 `solomap.add_evidence(...)`（支持 action_result 类型）。
10. `solomap.check_completion(...)` 校验；审阅 `qualitySignals` 质量信号；不通过 → 进 `NeedsEvidence`，补完后回到第 9 步。
11. `solomap.move_card(... "Review")` 触发复核。
12. 调用 `solomap.get_review_brief(... cardId)` 获取审阅摘要，辅助复核决策。
13. 调用 `solomap-kit-review-card` 写入 `solomap.write_review_result`。
14. 若复核 `pass` → `solomap.close_card` + `solomap.generate_digest` + 切回主分支合并；若 `revise` → 回到第 6 步（保留工作分支）；若 `needs_user_confirmation` → 退出并等待用户。
15. 回到第 1 步继续下一张卡。

## 退出条件（任一满足即停）

- 没有 `Ready` / `Backlog` 卡片可执行。
- 下一张卡依赖未满足。
- 当前卡进入 `Blocked`。
- 完成检查 / 复核连续失败（建议阈值 2 次）。
- 达到用户指定的循环上限（卡片数、时间窗、token 预算）。
- 用户要求停止。
- 触发安全闸门（外部服务、生产数据、付费资源、破坏性命令）。

## 安全约束（硬性）

- **不得无限循环**：本 Skill 启动时必须设置上限。
- **关闭门禁**：关闭前必须有 run、evidence、check_completion 通过、review pass。
- **安全闸门**：涉及外部服务 / 生产数据 / 付费资源 / 破坏性命令时必须暂停并请求用户确认，并写入 `manual` evidence 记录授权。
- **文档同步**：每张卡执行后必须沉淀可接手信息，避免跨 Agent 接手丢失上下文。
- **每轮只聚焦一张卡**：禁止把多张卡混在同一轮 run 或 evidence 中。

## 输出报告

循环结束后，向用户输出本轮摘要：

- 本轮执行了哪些卡片，结果如何。
- 关闭、阻塞、需用户确认的卡片各多少张。
- 看板当前红绿灯状态（调用 `solomap.get_dashboard` 或对单项目 `solomap.get_board`）。
- 下一步建议：继续 `solomap-kit-main-loop`、`solomap-kit-reflect`、`solomap-kit-plan` 补卡，或解除阻塞。

## 结束条件

- 全部可执行卡片已 `Done`，或剩余卡片均不可执行。
- 每张已执行卡片都有 run + evidence + review + digest。
- 用户已收到本轮报告并明确下一步。
