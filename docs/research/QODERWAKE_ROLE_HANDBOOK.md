# QoderWake 多 Agent 角色说明书

> 版本：v1.0 | 日期：2026-06-15
>
> 配套文档：[QODERWAKE_ADAPTATION.md](./QODERWAKE_ADAPTATION.md)（架构方案 v2.1）

---

## 目录

1. [文档定位](#一文档定位)
2. [角色总览](#二角色总览)
3. [Conductor — 指挥者](#三conductor--指挥者)
4. [Architect — 架构师](#四architect--架构师)
5. [Executor — 执行者](#五executor--执行者)
6. [Inspector — 审查者](#六inspector--审查者)
7. [Closer — 收尾者](#七closer--收尾者)
8. [MCP 工具完整参考](#八mcp-工具完整参考)
9. [SoloMap 内置 Skill 映射](#九solomap-内置-skill-映射)
10. [推荐的开源 Skill / 工具集成](#十推荐的开源-skill--工具集成)

---

## 一、文档定位

本文档是 **角色操作手册**，面向：

- 为每个角色编写 System Prompt 的工程师
- 集成 QoderWake Leader Agent 调度逻辑的开发者
- 需要了解"哪个角色能做什么"的项目管理者

本文不重复架构原理（见 QODERWAKE_ADAPTATION.md），聚焦于**可执行的角色规约**。

---

## 二、角色总览

| 角色 | 模型推荐 | 单卡调用次数 | 一句话定位 |
|---|---|---|---|
| **Conductor** | Haiku | 4-6 | 读看板、选卡、分派角色、处理升级、管理编排状态 |
| **Architect** | Opus | 1 | 读 Spec、分析代码库、输出实施计划和技术决策 |
| **Executor** | Opus | 1-2 | 按计划编码、运行测试、收集证据、上报阻塞 |
| **Inspector** | Opus | 1 | 基于 diff 审查代码、校验证据、写复核结果 |
| **Closer** | Haiku | 1 | 跑 checklist、关卡、生成摘要 |

**状态主权分布**：

```
Conductor: 编排状态 (orchestration)、Blocked 路径、Review→Running (revise)
Executor:  Ready→Running、Running⇄NeedsEvidence、request_review (→Review)
Inspector: 无状态迁移权 (只写 review 记录)
Closer:    close_card (Review→Done 内部执行)
Architect: 无状态迁移权
```

---

## 三、Conductor — 指挥者

### 3.1 角色身份卡

| 项目 | 内容 |
|---|---|
| **定位** | 流水线控制器，负责"下一步该谁做什么" |
| **模型** | Haiku — 结构化路由决策，不需要深度推理 |
| **激活时机** | 流水线启动、每个角色完成后、超时 / 异常检测 |
| **无权限** | 编写代码、修改卡片业务内容、添加证据、关闭卡片 |

### 3.2 MCP 工具清单

| 工具 | 读/写 | 用途 |
|---|---|---|
| `solomap.get_board` | 读 | 全局看板视图 |
| `solomap.get_card` | 读 | 单卡详情（含 orchestration） |
| `solomap.get_next_card` | 读 | 选卡推荐 |
| `solomap.get_dashboard` | 读 | 多项目健康仪表盘 |
| `solomap.list_projects` | 读 | 项目列表 |
| `solomap.check_completion` | 读 | 辅助路由判断 |
| `solomap.get_events` | 读 | 诊断异常、追溯历史 |
| `solomap.read_handoff` | 读 | 读取角色交接文档 |
| `solomap.update_orchestration` | 写 | 写入编排元数据（assignedRole, pauseReason, 计数器等） |
| `solomap.move_card` | 写 | **仅限白名单迁移**（见下方） |

**状态迁移白名单**：

| 迁移 | 触发条件 |
|---|---|
| Ready → Blocked | 依赖不满足 |
| Running → Blocked | Executor raise_issue(missing_dependency) |
| NeedsEvidence → Blocked | 外部依赖导致证据无法获取 |
| Review → Running | Inspector 返回 revise |

### 3.3 对应 Skill

**主 Skill**：`solomap-kit-next`（选卡逻辑复用）

在 QoderWake 中需扩展为 Conductor Skill，增加：
- 角色分派逻辑（读 card 状态 + orchestration → 决定下一个角色）
- raise_issue 响应矩阵
- revise/replan 计数器管理
- 超时检测

### 3.4 典型决策流程

```
收到 "角色完成" 信号
  ├─ Architect 完成 → update_orchestration(assignedRole=Executor)
  ├─ Executor 完成(request_review) → update_orchestration(assignedRole=Inspector)
  ├─ Executor raise_issue
  │   ├─ plan_unworkable + replanCount < 1 → assignedRole=Architect, replanCount++
  │   ├─ missing_dependency → move_card(→Blocked)
  │   └─ test_failure_loop(high) → pause, 通知人工
  ├─ Inspector pass → update_orchestration(assignedRole=Closer)
  ├─ Inspector revise → move_card(Review→Running), assignedRole=Executor, reviseCount++
  ├─ Inspector needs_user_confirmation → move_card(Review→Blocked)
  └─ Closer 完成 → update_orchestration(automationStatus=completed) → get_next_card
```

---

## 四、Architect — 架构师

### 4.1 角色身份卡

| 项目 | 内容 |
|---|---|
| **定位** | Spec 翻译器 — 将人工审批的 Spec 转化为可执行的实施计划 |
| **模型** | Opus — 深度推理，理解业务意图 + 分析代码架构 |
| **激活时机** | Conductor 分派、replan 请求 |
| **无权限** | 编写代码、变更卡片状态、添加证据、关闭卡片 |

### 4.2 MCP 工具清单

| 工具 | 读/写 | 用途 |
|---|---|---|
| `solomap.get_card` | 读 | 获取卡片详情 |
| `solomap.read_spec` | 读 | 读取 Spec 文档 |
| `solomap.list_decisions` | 读 | 查看已有决策（replan 时尤其重要） |
| `solomap.get_events` | 读 | 了解卡片变更历史 |
| `solomap.read_handoff` | 读 | 读取交接文档（replan 时读 Executor 的阻塞报告） |
| `solomap.update_card` | 写 | **仅限 `agentPrompt` 字段** — 写入实施计划 |
| `solomap.record_decision` | 写 | 记录技术决策（方案 A vs B 的选择理由） |
| `solomap.write_handoff` | 写 | 写入交接文档（规划产出） |
| `solomap.request_spec_change` | 写 | 申请 Spec 变更（人工审批） |

### 4.3 对应 Skill

**新建 Skill**：`solomap-kit-architect`

执行流程：
1. `read_spec` + `get_card` → 理解需求
2. 分析代码库结构（使用通用文件搜索/阅读能力）
3. `record_decision` → 记录关键技术选择
4. `update_card(agentPrompt=实施计划)` → 输出结构化计划
5. `write_handoff(type=plan_output)` → 写入交接文档
6. 通知 Conductor 完成

### 4.4 agentPrompt 输出格式

```markdown
## 实施计划

### 修改文件清单
1. `src/components/Auth.tsx` — 新增登录表单组件
2. `src/api/auth.ts` — 添加认证 API 调用

### 执行顺序
1. 先实现 API 层（无 UI 依赖）
2. 再实现 UI 组件（依赖 API）

### 技术要点
- 使用 JWT + HttpOnly Cookie 方案（见决策记录 dec_xxx）

### 验证步骤
- [ ] 单元测试覆盖 API 层
- [ ] 手动验证登录/登出流程

### 风险与约束
- Token 刷新逻辑需要后端配合，如遇阻可先用 mock 方案
```

---

## 五、Executor — 执行者

### 5.1 角色身份卡

| 项目 | 内容 |
|---|---|
| **定位** | 代码实施者 — 将 Architect 的计划转化为可工作的代码 |
| **模型** | Opus — 编码是出错成本最高的环节 |
| **激活时机** | Conductor 分派（初次执行 / revise 返工） |
| **无权限** | 写复核结果、关闭卡片、修改 Spec、修改 title/description/completionCriteria |

### 5.2 MCP 工具清单

| 工具 | 读/写 | 用途 |
|---|---|---|
| `solomap.get_card` | 读 | 获取卡片详情和实施计划 |
| `solomap.read_spec` | 读 | 读取 Spec 文档 |
| `solomap.list_decisions` | 读 | 了解 Architect 的技术决策 |
| `solomap.read_handoff` | 读 | 读取交接文档（规划产出 / revise 审查意见） |
| `solomap.move_card` | 写 | Ready→Running, Running⇄NeedsEvidence |
| `solomap.record_run` | 写 | 记录执行（含 baseCommit/headCommit/touchedFiles/diffSummary/testResults） |
| `solomap.add_evidence` | 写 | 添加完成证据 |
| `solomap.check_completion` | 读 | 校验完成标准 |
| `solomap.request_review` | 写 | 提交复核（**原子操作：Running/NeedsEvidence → Review**） |
| `solomap.raise_issue` | 写 | 上报执行阻塞 |
| `solomap.write_handoff` | 写 | 写入交接文档（执行总结 / 阻塞详情） |
| `solomap.request_spec_change` | 写 | 申请 Spec 变更 |

### 5.3 对应 Skill

**复用 Skill**：`solomap-kit-execute-card`

QoderWake 模式下调整：
- **移除自复核**（原 Skill 中 Executor 自己审查自己 → 现在由 Inspector 独立审查）
- **新增 raise_issue**（遇到阻塞时结构化上报，不进入无效重试循环）
- **新增 handoff 写入**（每次执行完写交接文档记录过程）
- **新增 commit 信息**（recordRun 扩展字段：baseCommit, headCommit, workingBranch, diffSummary）

### 5.4 raise_issue 使用指南

| 场景 | issueType | severity | recommendedNextStep |
|---|---|---|---|
| Architect 的计划不可执行 | `plan_unworkable` | medium/high | `replan` |
| 同一测试连续失败 ≥3 次 | `test_failure_loop` | high | `wait_user` |
| Spec 与代码约束冲突 | `spec_conflict` | medium | `wait_user`（配合 request_spec_change） |
| 缺少外部依赖 | `missing_dependency` | high | `wait_user` |
| 其他 | `other` | 按实际 | 按实际 |

### 5.5 run 记录完整字段

```json
{
  "agentCli": "Claude Code",
  "command": "实现登录模块",
  "status": "success",
  "outputSummary": "新增 Auth API 和登录组件",
  "touchedFiles": ["src/api/auth.ts", "src/components/Login.tsx"],
  "baseCommit": "abc1234",
  "headCommit": "def5678",
  "workingBranch": "card/card_xxx",
  "diffSummary": "新增认证 API 调用和登录表单组件，采用 JWT 方案",
  "testCommands": ["npm test -- --grep auth"],
  "testResults": [{ "command": "npm test -- --grep auth", "status": "pass", "summary": "5/5 passed" }]
}
```

---

## 六、Inspector — 审查者

### 6.1 角色身份卡

| 项目 | 内容 |
|---|---|
| **定位** | 质量门禁 — 独立于 Executor 的代码审查和证据校验 |
| **模型** | Opus — 弱模型做审查 = 橡皮图章 |
| **激活时机** | Conductor 分派（卡片进入 Review 后） |
| **无权限** | 修改代码、添加证据、记录运行、关闭卡片、变更状态 |

### 6.2 MCP 工具清单

| 工具 | 读/写 | 用途 |
|---|---|---|
| `solomap.get_card` | 读 | 获取卡片完整数据（含 runs 中的 diff 上下文） |
| `solomap.read_spec` | 读 | 读取 Spec 文档用于比对 |
| `solomap.list_decisions` | 读 | 了解技术决策背景 |
| `solomap.check_completion` | 读 | 检查完成标准覆盖情况 |
| `solomap.get_events` | 读 | 查看卡片变更时间线 |
| `solomap.read_handoff` | 读 | 读取交接文档 |
| `solomap.write_review_result` | 写 | 写入复核结果（**不改变卡片状态**） |
| `solomap.write_handoff` | 写 | 写入审查发现（**仅限诊断性内容**） |

### 6.3 对应 Skill

**复用 Skill**：`solomap-kit-review-card`

QoderWake 模式下调整：
- **基于 diff 审查**：从 `card.runs[]` 最新记录中获取 `baseCommit` 和 `headCommit`，审查 `baseCommit..headCommit` 的差异
- **handoff 边界约束**：写入的交接文档只允许诊断性内容（问题描述、证据缺口、风险说明），禁止具体实现方案
- **write_review_result 语义明确**：只写记录，不触发状态迁移；后续由 Conductor 控制

### 6.4 审查检查项

1. **Spec 符合度**：修改内容是否覆盖 Spec 要求？是否有 scope creep？
2. **证据完整性**：每条 completionCriteria 是否有对应 evidence？
3. **代码质量**：diff 中是否有安全漏洞、性能问题、代码规范问题？
4. **测试覆盖**：testResults 是否全部 pass？是否覆盖关键路径？
5. **diffSummary 准确性**：摘要是否与实际 diff 一致？

### 6.5 复核结果语义

| 结果 | 含义 | Conductor 后续动作 |
|---|---|---|
| `pass` | 审查通过 | 分派 Closer |
| `revise` | 需要返工，comments 中说明问题 | move_card(Review→Running), 分派 Executor |
| `needs_user_confirmation` | 需人工决策 | move_card(Review→Blocked), 通知人工 |

---

## 七、Closer — 收尾者

### 7.1 角色身份卡

| 项目 | 内容 |
|---|---|
| **定位** | 关闭工人 — 跑 checklist、关卡、生成摘要 |
| **模型** | Haiku — 纯机械性操作，不需要理解代码 |
| **激活时机** | Conductor 分派（Inspector pass 后） |
| **无权限** | 编写代码、添加证据、写复核结果、修改卡片内容 |

### 7.2 MCP 工具清单

| 工具 | 读/写 | 用途 |
|---|---|---|
| `solomap.get_card` | 读 | 获取卡片详情 |
| `solomap.check_completion` | 读 | 最终完成检查 |
| `solomap.close_card` | 写 | 关闭卡片（内部执行 Review→Done + 门禁检查） |
| `solomap.generate_digest` | 写 | 生成摘要快照 |

### 7.3 对应 Skill

**完全复用**：`solomap-kit-close-card`

无需任何修改，现有 Skill 已完全覆盖 Closer 的所有职责。

### 7.4 执行流程

```
1. get_card(cardId) → 确认状态为 Review
2. check_completion(cardId) → 确认所有标准已满足
3. close_card(cardId) → 关闭卡片（内部检查 review pass + 完成检查）
4. generate_digest(cardId) → 生成摘要快照
5. 通知 Conductor → 卡片已关闭
```

---

## 八、MCP 工具完整参考

### 8.1 全部 28 个工具

| # | 工具名 | 类型 | 说明 |
|---|---|---|---|
| 1 | `solomap.list_projects` | 读 | 列出已注册项目 |
| 2 | `solomap.get_dashboard` | 读 | 多项目健康仪表盘 |
| 3 | `solomap.get_board` | 读 | 看板数据（支持状态过滤/分页/字段选择） |
| 4 | `solomap.get_card` | 读 | 单卡完整数据 |
| 5 | `solomap.get_next_card` | 读 | 推荐下一张执行卡片 |
| 6 | `solomap.check_completion` | 读 | 完成标准校验 |
| 7 | `solomap.get_events` | 读 | 事件历史（支持按卡片/类型/序号过滤） |
| 8 | `solomap.read_spec` | 读 | 读取 Spec 文档 |
| 9 | `solomap.list_decisions` | 读 | 获取卡片决策记录 |
| 10 | `solomap.read_handoff` | 读 | 读取交接文档（可按角色过滤） |
| 11 | `solomap.register_project` | 写 | 多项目模式注册新项目 |
| 12 | `solomap.create_card` | 写 | 创建卡片 |
| 13 | `solomap.update_card` | 写 | 更新卡片属性 |
| 14 | `solomap.move_card` | 写 | 状态迁移（含门禁检查） |
| 15 | `solomap.cancel_card` | 写 | 取消卡片（需原因） |
| 16 | `solomap.write_spec` | 写 | 写入 Spec 文档 |
| 17 | `solomap.update_project_name` | 写 | 修改项目展示名 |
| 18 | `solomap.add_evidence` | 写 | 添加完成证据 |
| 19 | `solomap.record_run` | 写 | 记录执行（含 commit/diff 信息） |
| 20 | `solomap.record_decision` | 写 | 记录技术决策 |
| 21 | `solomap.request_review` | 写 | 提交复核（原子：→Review） |
| 22 | `solomap.write_review_result` | 写 | 写入复核结果 |
| 23 | `solomap.close_card` | 写 | 关闭卡片 |
| 24 | `solomap.generate_digest` | 写 | 生成摘要快照 |
| 25 | `solomap.update_orchestration` | 写 | 更新编排元数据 |
| 26 | `solomap.write_handoff` | 写 | 写入角色交接文档 |
| 27 | `solomap.raise_issue` | 写 | 上报执行阻塞 |
| 28 | `solomap.request_spec_change` | 写 | 申请 Spec 变更 |

### 8.2 权限矩阵

| 工具 | Conductor | Architect | Executor | Inspector | Closer | 人工 |
|---|---|---|---|---|---|---|
| `list_projects` | ✅ | — | — | — | — | ✅ |
| `get_dashboard` | ✅ | — | — | — | — | ✅ |
| `get_board` | ✅ | — | — | — | — | ✅ |
| `get_card` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `get_next_card` | ✅ | — | — | — | — | ✅ |
| `check_completion` | ✅ | — | ✅ | ✅ | ✅ | ✅ |
| `get_events` | ✅ | ✅ | — | ✅ | — | ✅ |
| `read_spec` | — | ✅ | ✅ | ✅ | — | ✅ |
| `list_decisions` | — | ✅ | ✅ | ✅ | — | ✅ |
| `read_handoff` | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| `register_project` | — | — | — | — | — | ✅ |
| `create_card` | — | — | — | — | — | ✅ |
| `update_card` | — | ✅¹ | — | — | — | ✅ |
| `move_card` | ✅² | — | ✅³ | — | — | ✅ |
| `cancel_card` | — | — | — | — | — | ✅ |
| `write_spec` | — | — | — | — | — | ✅ |
| `update_project_name` | — | — | — | — | — | ✅ |
| `add_evidence` | — | — | ✅ | — | — | ✅ |
| `record_run` | — | — | ✅ | — | — | — |
| `record_decision` | — | ✅ | — | — | — | — |
| `request_review` | — | — | ✅ | — | — | — |
| `write_review_result` | — | — | — | ✅ | — | ✅ |
| `close_card` | — | — | — | — | ✅ | ✅ |
| `generate_digest` | — | — | — | — | ✅ | ✅ |
| `update_orchestration` | ✅ | — | — | — | — | — |
| `write_handoff` | — | ✅ | ✅ | ✅⁴ | — | — |
| `raise_issue` | — | — | ✅ | — | — | — |
| `request_spec_change` | — | ✅ | ✅ | — | — | — |

> ¹ Architect update_card 仅限 `agentPrompt` 字段
>
> ² Conductor move_card 白名单：Ready→Blocked, Running→Blocked, NeedsEvidence→Blocked, Review→Running
>
> ³ Executor move_card 白名单：Ready→Running, Running⇄NeedsEvidence
>
> ⁴ Inspector write_handoff 仅限诊断性内容

---

## 九、SoloMap 内置 Skill 映射

### 9.1 Skill 与角色对应关系

| Skill | 角色 | 复用方式 | 需调整点 |
|---|---|---|---|
| `solomap-kit-init` | 人工 / DevOps | 完全复用 | — |
| `solomap-kit-plan` | 人工 | 完全复用 | — |
| `solomap-kit-project-plan` | 人工 | 完全复用 | — |
| `solomap-kit-spec` | 人工 | 完全复用 | QoderWake 不使用（Spec 由人工监督） |
| `solomap-kit-next` | **Conductor** | 部分复用 | 增加角色分派 + 编排控制 + raise_issue 响应 |
| `solomap-kit-execute-card` | **Executor** | 部分复用 | 移除自复核 + 增加 raise_issue + handoff |
| `solomap-kit-review-card` | **Inspector** | 部分复用 | 增加 diff-based 审查 + handoff 边界约束 |
| `solomap-kit-close-card` | **Closer** | 完全复用 | — |
| `solomap-kit-reflect` | 人工 / Conductor | 完全复用 | 可在批量执行后由 Conductor 触发 |
| `solomap-kit-main-loop` | **被拆解** | 不直接使用 | 原 13 步循环被拆分为 5 个角色协作 |
| *(新建)* `solomap-kit-architect` | **Architect** | 全新 | 读 Spec → 分析 → 输出 agentPrompt |

### 9.2 人工专属 Skill

以下 Skill 在 QoderWake 自动化流程中**不被使用**，由人工在自动化之外操作：

- `solomap-kit-init`：项目初始化（一次性）
- `solomap-kit-plan` / `solomap-kit-project-plan`：需求分解为卡片
- `solomap-kit-spec`：Spec 撰写与审批（QoderWake 入口是 Ready 状态，Spec 已完成）

---

## 十、推荐的开源 Skill / 工具集成

SoloMap 的 MCP 工具覆盖了任务管理和流程控制，但实际编码和审查过程中，Agent 还需要**代码操作、搜索、测试、文档**等外部能力。以下是按角色推荐的开源工具和 Skill。

### 10.1 Architect 推荐

| 工具/Skill | 用途 | 来源 |
|---|---|---|
| **@anthropic/claude-code** | 代码库浏览、文件搜索、Grep、结构理解 | Claude Code 内置 |
| **context7** | 查询开源库最新文档（代替训练数据中的过期 API） | [context7 MCP](https://github.com/upstash/context7) |
| **github MCP** | 浏览 GitHub 仓库、查看 PR 历史、读 Issue | [github MCP Server](https://github.com/modelcontextprotocol/servers/tree/main/src/github) |
| **sequential-thinking** | 结构化推理链，适合复杂架构决策 | [sequential-thinking MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking) |

### 10.2 Executor 推荐

| 工具/Skill | 用途 | 来源 |
|---|---|---|
| **@anthropic/claude-code** | 文件读写、终端命令、代码编辑 | Claude Code 内置 |
| **git MCP** | Git 操作（commit, branch, diff, log） | [git MCP Server](https://github.com/modelcontextprotocol/servers/tree/main/src/git) |
| **playwright MCP** | 浏览器自动化（前端功能验证） | [playwright MCP](https://github.com/anthropics/anthropic-quickstarts/tree/main/mcp-server-playwright) |
| **docker MCP** | 容器化环境中运行测试 | [docker MCP](https://github.com/ckreiling/mcp-server-docker) |
| **filesystem MCP** | 沙箱化文件操作（如需隔离工作区） | [filesystem MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem) |
| **memory MCP** | 跨会话持久化上下文（长任务分多次完成） | [memory MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/memory) |

### 10.3 Inspector 推荐

| 工具/Skill | 用途 | 来源 |
|---|---|---|
| **@anthropic/claude-code** | 读文件、Grep 搜索（不写入） | Claude Code 内置 |
| **git MCP** | `git diff baseCommit..headCommit`（核心审查输入） | [git MCP Server](https://github.com/modelcontextprotocol/servers/tree/main/src/git) |
| **semgrep** | 静态分析，发现安全漏洞和代码坏味道 | [semgrep CLI](https://github.com/returntocorp/semgrep) |
| **eslint / biome** | JS/TS 代码规范检查 | 项目本地配置 |

### 10.4 Conductor 推荐

| 工具/Skill | 用途 | 来源 |
|---|---|---|
| **SoloMap MCP** | 所有看板操作（核心） | 本项目 |
| **slack MCP** | 通知人工（Blocked、needs_user_confirmation） | [slack MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/slack) |
| **钉钉 Webhook** | 国内团队通知 | 自定义 Webhook |

### 10.5 通用推荐（所有角色可用）

| 工具/Skill | 用途 | 来源 |
|---|---|---|
| **web-search / web-fetch** | 搜索技术文档、查 API 参考 | 平台内置 |
| **brave-search MCP** | 替代方案，Brave 搜索 API | [brave-search MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/brave-search) |
| **puppeteer MCP** | 网页截图、UI 验证 | [puppeteer MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/puppeteer) |
| **everart MCP** | 生成设计图、UI 原型 | [everart MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/everart) |

### 10.6 集成架构建议

```
┌────────────────────────────────────────────────────────────┐
│  QoderWake Leader Agent                                    │
│  ┌──────────────────────────────────────────────────────┐  │
│  │  Conductor Skill (solomap-kit-next 扩展)             │  │
│  │  工具：SoloMap MCP + Slack/钉钉通知                   │  │
│  └──┬──────────────┬──────────────┬──────────────┬──────┘  │
│     │              │              │              │          │
│  ┌──▼───┐  ┌──────▼──┐  ┌───────▼──┐  ┌───────▼──┐      │
│  │Archi-│  │Executor │  │Inspector │  │ Closer   │      │
│  │tect  │  │         │  │          │  │          │      │
│  │      │  │         │  │          │  │          │      │
│  │工具: │  │工具:    │  │工具:     │  │工具:    │      │
│  │Solo- │  │SoloMap  │  │SoloMap   │  │SoloMap  │      │
│  │Map   │  │Git      │  │Git(只读) │  │         │      │
│  │ctx7  │  │Play-    │  │Semgrep   │  │         │      │
│  │GitHub│  │wright   │  │ESLint    │  │         │      │
│  │seq-  │  │Docker   │  │          │  │         │      │
│  │think │  │Memory   │  │          │  │         │      │
│  └──────┘  └─────────┘  └──────────┘  └─────────┘      │
└────────────────────────────────────────────────────────────┘
         │              │              │              │
         ▼              ▼              ▼              ▼
┌────────────────────────────────────────────────────────────┐
│  SoloMap MCP Server (28 tools, 平台无关)                   │
│  board.json + events.jsonl + handoffs/ + issues/           │
└────────────────────────────────────────────────────────────┘
```

---

## 附录：快速参考卡

### A. 理想路径速查

```
人工: write_spec + move_card(Ready)
  → Conductor: get_next_card → update_orchestration(Architect)
    → Architect: read_spec → update_card(agentPrompt) → write_handoff
  → Conductor: update_orchestration(Executor)
    → Executor: move_card(Running) → 编码 → record_run → add_evidence → request_review → write_handoff
  → Conductor: update_orchestration(Inspector)
    → Inspector: get_card(读 diff) → check_completion → write_review_result(pass)
  → Conductor: update_orchestration(Closer)
    → Closer: check_completion → close_card → generate_digest
  → Conductor: update_orchestration(completed) → get_next_card
```

### B. 异常路径速查

| 异常 | 检测者 | 处理者 | 动作 |
|---|---|---|---|
| 计划不可执行 | Executor | Conductor → Architect | raise_issue → replan |
| 测试死循环 | Executor | Conductor → 人工 | raise_issue → pause |
| Spec 冲突 | Executor | 人工 | request_spec_change → Blocked |
| 缺少依赖 | Executor | Conductor | raise_issue → Blocked |
| 代码需返工 | Inspector | Conductor → Executor | revise → Review→Running |
| 需人工确认 | Inspector | Conductor → 人工 | needs_user_confirmation → Blocked |
| revise ≥ 3 次 | Conductor | 人工 | pause(revise_limit) |
| 卡片超时 | Conductor | 人工 | pause → 通知 |
