---
name: solomap-kit-review-card
description: 复核已完成卡片。只读检查完成标准、run 和 evidence，写入复核结果。当用户说"review 一下"、"复核这张卡"、"检查这个完成情况"时触发。
---

# solomap-kit-review-card

## 触发时机

- 卡片状态为 `Review`。
- 用户要求"检查一下"、"复核"、"review"。
- 关闭卡片前需二次确认。

## 复核原则（硬性约束）

复核 Agent **只读**：

- 不修改任何代码或文档文件。
- 不执行破坏性命令。
- 不替执行者补 evidence。
- 不通过自身行为改变看板状态以外的内容。

唯一允许的写入操作是 `solomap.write_review_result`。

## Agent 执行流程

### 第 1 步：获取审阅摘要

```text
solomap.get_review_brief({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

审阅摘要提供一页式视图，包含：
- 每条完成标准的覆盖状态和证据强度（strong/medium/weak）
- 计划偏离分析（实际修改文件 vs 计划文件）
- 风险项和审阅建议
- 质量信号（证据过短、弱证据、证据密度偏低等）

### 第 2 步：读取卡片详情

```text
solomap.get_card({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
solomap.check_completion({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

### 第 3 步：Blocking checks 手册

结合审阅摘要中的 `risks`、`reviewSuggestions` 与质量信号（证据过短、弱证据、证据密度偏低），逐项过以下硬检查——任一不通过即判 `revise`，不要把复核降级为"看起来差不多就过"。

#### 证据类 blocking checks

1. **每条完成标准有外部可验证证据**：有 `runs` 记录且最近一次 run 成功；每条 `completionCriteria` 都有对应 evidence，且具体、可被外部验证（文件路径、命令输出、截图链接）。`test_result` / `command_output` / `screenshot` 类型优先；`manual` 证据必须附加可核验数据，证据强度为 weak 的标准需补强，否则视为未覆盖。
2. **测试断言能因预期回归而失败**：断言针对行为契约，而非复述实现的镜像断言——实现细节稍作无关改动就依然全绿的测试不算有效证据。
3. **未触及文件字节级不变**：对照 `runs.touchedFiles` 与 `get_review_brief` 的 planDeviation，计划外改动必须逐条说明理由（与 ADR-0005 同构）；无正当理由的计划外改动直接判 `revise`。

#### 契约类 blocking checks

若目标项目存在契约文档，对照检查 CI 式工具拦不住的软违规：

- **ADR 合规**：touched files 中的技术选型、调用方式是否违反 `docs/adr/` 中生效中的 ADR？
- **术语合规**：命名是否符合 `docs/glossary.md`？是否混入禁用同义词？
- **范围合规**：改动是否越出 Spec 声明的文件清单（对照 brief 中的 planDeviation）？
- **北极星越过留痕**：若卡片带 `northStarOverride`，确认理由已记录且合理。

<!-- TODO(黄金样本): D 组拍板落地后补「是否偏离黄金样本确立的契约」检查项，见 docs/research/2026-08-16 调查报告 §5.4-D3 -->

发现软违规应判 `revise` 并在 comments 中注明违规类别（adr / glossary / contract / criteria）。

#### 报告格式

- 发现项按四要素书写：**缺陷 / 位置 / 影响 / 证据**。
- blocker 与建议分开列：blocker 是必须修复才能 pass 的项，建议不阻塞关闭。
- 已被绿色门禁覆盖的问题直接省略，不重复罗列。

### 第 4 步：写入复核结果

```text
solomap.write_review_result({
  "project": "$TARGET_PROJECT",
  "cardId": "<id>",
  "result": "pass | revise | needs_user_confirmation",
  "comments": "逐条说明每条完成标准是否被证据覆盖，标注证据强度，以及总体判断",
  "reviewer": "<复核 Agent 名称>"
})
```

| result | 何时使用 | 后续动作 |
| --- | --- | --- |
| `pass` | 所有完成标准均被有效 evidence 覆盖 | 推荐用户触发 `solomap-kit-close-card` |
| `revise` | 完成标准未被有效覆盖，或证据不充分 | 卡片回 `Running`，触发 `solomap-kit-execute-card` 补做 |
| `needs_user_confirmation` | 涉及外部服务、生产数据、付费资源等无法 Agent 自行判断 | 暂停并请用户确认 |

### 第 5 步：输出报告

向用户展示：

- 每条完成标准的覆盖情况。
- 是否存在范围外修改、缺失测试结果、模糊证据。
- 复核结论与下一步建议。

## 注意事项

- 不要把复核降级为"看起来差不多就过"。证据不足时应明确写 `revise`。
- 复核结论会写入 `.solomap/reviews/`，是后续 close 的硬条件，请认真填写 comments。
- 如果遇到证据指向的文件被删或命令无法复现，应判定 `revise`。

## 结束条件

- `solomap.write_review_result` 调用成功。
- 用户已收到复核报告与下一步建议。
