---
name: solomap-kit-close-card
description: 关闭卡片：再次执行完成检查、关闭、生成 digest、推荐下一张卡。当用户说"完成"、"关闭卡片"、"done"时触发。
---

# solomap-kit-close-card

## 触发时机

- 用户说"完成"、"关闭卡片"、"done"。
- 卡片已通过 `check_completion`，且最近一次 review 为 `pass` 或 `needs_user_confirmation`（用户已确认）。
- 主循环 `solomap-kit-main-loop` 自动调用。

## 关闭门禁（硬性条件）

只有同时满足以下条件才允许关闭：

- 卡片状态为 `Review` 或已是 `Done`。
- `check_completion` 返回 `pass: true`。
- 至少有一次 `runs` 记录。
- 每条 `completionCriteria` 至少有一条对应 `evidence`。
- 最近一次 `reviews` 的 `result` 为 `pass`，或为 `needs_user_confirmation` 且用户已确认。

## Agent 执行流程

### 第 1 步：再次校验

```text
solomap.check_completion({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

如果未通过：

- 输出缺证据的完成标准列表。
- 提示用户回到 `solomap-kit-execute-card` 补完。
- **不要**继续关闭。

### 第 2 步：关闭卡片

```text
solomap.close_card({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

`close_card` 内部会再次校验完成检查 + review pass，失败会抛错；遇到抛错时应将错误信息原文报告给用户。

### 第 3 步：生成摘要

`close_card` 内部已自动调用 `generate_digest`（实现见 `server/lib/operations.js`），digest 是机器聚合的 JSON，写入 `.solomap/digests/<cardId>.json`，作为后续跨 Agent 接手的快速参考。本步通常无需额外操作；如需幂等确认可再调一次：

```text
solomap.generate_digest({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

返回异常或 digest 缺失时再排查，不要把单独调用当作必经动作。

### 第 4 步：推荐下一步

```text
solomap.get_next_card({ "project": "$TARGET_PROJECT" })
```

向用户输出：

- 当前关闭的卡片 id、title。
- digest 中的关键信息（runsCount、evidenceCount、touchedFiles）。
- 下一张推荐卡片，或"暂无下一步"。
- 建议触发 `solomap-kit-execute-card`、`solomap-kit-main-loop` 或 `solomap-kit-reflect`。

## 注意事项

- 关闭是不可逆的（状态机里 `Done` 无出口）。在不确定时优先触发 `solomap-kit-review-card` 复核而非直接关闭。
- 若卡片涉及外部副作用（已部署、已发邮件、已收款），关闭前必须在 `comments` 或 `manual` evidence 中记录用户授权。
- 文档整理：关闭前应确保 README / 设计文档已同步本卡的成果；沉淀的交付类文字（digest、README/设计文档更新）必须用**现在时**描述实际交付物，禁止照抄 Spec 的计划态措辞（「将/计划/拟」）。

## 结束条件

- 卡片状态为 `Done`。
- digest 已生成。
- 用户已收到下一步推荐。
