---
name: solomap-kit-reflect
description: 分析 Done 和 Blocked 卡片，提炼成功经验和阻塞模式，生成改进卡片。当用户说"复盘"、"总结"、"反思"、"回顾一下"时触发。
---

# solomap-kit-reflect

## 触发时机

- 一批卡片完成后。
- 某张卡多次返工或反复阻塞。
- 项目阶段性结束。
- 用户要求"复盘"、"总结"、"反思"。

## 分析对象

读取目标项目以下数据：

- `.solomap/board.json` 中的 `Done` 和 `Blocked` 卡片。
- `.solomap/runs/`：执行记录。
- `.solomap/evidence/`：证据。
- `.solomap/reviews/`：复核意见。
- `.solomap/digests/`：关闭摘要。

工具调用：

```text
solomap.get_board({ "project": "$TARGET_PROJECT" })
```

可结合直接读取 `.solomap/` 下的具体 JSON 文件做明细分析。

## Agent 执行流程

### 第 1 步：分类统计

- 完成卡片数 / 阻塞卡片数 / 平均运行次数 / 平均证据数。
- 按优先级、类型、模块切片。
- 高频被复核 `revise` 的卡片（及 revise 原因中的违规类别：adr / glossary / contract / criteria，占比最高的类别应反哺对齐层契约）。
- **对齐层投票规则**：「检查层拦截的每一次失败都是对对齐层的一次投票」——同一违规类别（adr / glossary / contract / criteria）的复核打回 ≥2 次时，**必须**创建一张对齐层修订卡（修订 ADR / 术语表 / Spec 模板 / Skill 文案），而不是只改进执行侧。
- **北极星越过统计**：通过 `solomap.get_events` 筛选 `card.north_star_overridden` 事件。同一非目标被越过 ≥2 次，说明北极星本身可能过时——应向用户建议修订 `docs/north-star.md`（并追加 ADR），而不是继续越过。

### 第 2 步：提炼经验

成功侧：

- 哪些 evidence 类型最有效？（如 test_result 显著缩短 review 周期。）
- 哪些 agentPrompt 模式让执行更顺利？
- 哪些拆卡策略减少了返工？

失败侧：

- 阻塞最多的原因（依赖未明、外部资源、环境问题、需求模糊）。
- 返工卡片的共同特征（完成标准过笼统、证据不可验证）。
- 哪些卡片应该一开始就拆得更细？

### 第 3 步：生成改进卡片

对每条值得跟进的改进项，调用：

```text
solomap.create_card({
  "project": "$TARGET_PROJECT",
  "title": "改进-<问题描述>",
  "type": "chore | docs | refactor",
  "priority": "medium",
  "agentPrompt": "<具体改进动作>",
  "completionCriteria": ["可验证的产出"],
  "dependencies": []
})
```

### 第 4 步：输出复盘报告

向用户输出：

- 数据概览。
- 3-5 条成功经验。
- 3-5 条失败原因 / 阻塞模式。
- 已创建的改进卡片清单。
- 下一阶段建议（继续 main-loop / 重新规划 / 解除阻塞）。

## 注意事项

- 复盘禁止改动业务代码；只允许新建 `chore | docs | refactor` 类型的改进卡片。
- 复盘应基于 evidence 与 review，不要凭印象做判断。
- 复盘后立即建议下一阶段动作，避免停滞。

## 结束条件

- 用户获得可复用经验报告。
- 重要改进项已写入看板。
- 后续优先级与方向已被明确。
