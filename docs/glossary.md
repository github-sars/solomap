# SoloMap · 术语表

> 本表是项目唯一命名事实源（L2 定义层）。代码、文档、Spec、Skill、MCP 工具中的命名必须使用
> 「英文名（唯一）」列；「禁用同义词」列的写法在任何产物中都不允许出现。
> 新增/修改术语需追加 ADR 或在 PR 中显式说明。

## 核心领域概念

| 中文名 | 英文名（唯一） | 定义 | 禁用同义词 |
| --- | --- | --- | --- |
| 卡片 | Card | 看板上的最小工作单元，有状态机生命周期 | task, ticket, item |
| 规格 | Spec | 卡片的规格说明文档，Backlog→Ready 的硬门禁 | design doc, 方案文档, plan |
| 完成标准 | CompletionCriterion | 卡片验收的逐条标准，需与证据精确匹配 | 验收条件, acceptance criteria |
| 执行记录 | Run | 一次 Agent 执行的结构化记录 | execution, job, session |
| 证据 | Evidence | 证明某条完成标准已满足的验证产物 | proof, artifact |
| 复核 | Review | 由 AI Inspector 执行的完成质量核验（见 ADR-0006） | 审批, approval, 人审 |
| 摘要 | Digest | 卡片关闭时自动生成的归档摘要 | summary, 总结报告 |
| 决策记录 | DecisionRecord | 卡片级的"为什么这样做"留痕 | 会议纪要, note |
| 交接 | Handoff | Agent 角色间传递上下文的结构化文档 | 移交, transfer |
| 发现项 | Discovery | 仓库扫描发现的潜在工作项，待人工审阅 | finding, suggestion |
| 事件 | Event | 追加写入 events.jsonl 的变更记录，系统唯一事实源 | log, history |
| 看板 | Board | 单项目卡片集合及其状态视图 | 面板, dashboard（dashboard 专指多项目仪表盘） |

## 项目级契约概念

| 中文名 | 英文名（唯一） | 定义 | 禁用同义词 |
| --- | --- | --- | --- |
| 北极星 | North Star | 项目 L1 共识文档：目标/非目标/成功指标（docs/north-star.md） | 愿景, vision, 项目说明 |
| 非目标 | Non-Goal | 北极星中明确排除不做的事项 | 范围外, out of scope |
| 架构决策记录 | ADR | docs/adr/ 下的 append-only 决策日志 | 技术选型文档, RFC |
| 术语表 | Glossary | 本文件 | 词典, 命名规范 |
| 走查清单 | Walkthrough Checklist | UI 卡 Spec 中的浏览器验收路径清单，截图即证据 | 手动测试步骤, 验收脚本 |
| 北极星冲突越过 | NorthStarOverride | 创建卡片疑似冲突北极星时，经用户确认的显式越过及留痕 | 特批, exception |

## 状态与角色

| 中文名 | 英文名（唯一） | 定义 | 禁用同义词 |
| --- | --- | --- | --- |
| 状态机 | State Machine | 卡片 8 状态及流转规则（ADR-0002；中文化见 ADR-0009） | 工作流引擎 |
| 轻量模式 | Lightweight Mode | 简化门禁的卡片模式（chore/docs/bug + low/medium） | 快速模式, 简易卡 |
| 执行者 | Executor | 执行卡片的 Agent 角色 | 开发者 Agent, worker |
| 复核者 | Inspector | 执行复核的 AI 角色，默认无需人类参与 | 审查员, reviewer 人 |
| 主循环 | Main Loop | 持续推进看板的自动化 Skill（solomap-kit-main-loop） | 自动执行器, runner |
