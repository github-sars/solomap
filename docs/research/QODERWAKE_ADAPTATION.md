# SoloMap × QoderWake 多 Agent 角色适配方案

> 版本：v2.1 | 最后更新：2026-06-15
>
> v2.0 → v2.1 变更说明：基于架构复审意见完成最终收敛，统一状态机语义、Conductor 状态迁移白名单、request_review/write_review_result 原子性定义、Blocked/paused/waitingUser 概念统一、runs 与 workspaceInfo 职责分离、replan 不回退 Ready、Inspector handoff 边界约束，补充 5 条实现级约束。

---

## 一、背景与动机

### 1.1 SoloMap 解决的核心问题

SoloMap 是面向独立开发者的 AI Agent 任务追踪系统，解决四个痛点：

| 痛点 | 描述 |
|---|---|
| **上下文丢失** | Agent 会话切换后，前一轮的工作内容无法追溯 |
| **完成标准模糊** | Agent 声称"做完了"，但缺乏可验证的证据 |
| **决策不透明** | Agent 选了方案 A 而非 B，下一个接手的 Agent 无从得知原因 |
| **流程不可控** | 多 Agent 并行推进时，缺乏统一的任务状态视图 |

### 1.2 为何需要 QoderWake 适配

当前 SoloMap 的 `solomap-kit-main-loop` 在**单个 Agent 上下文**中完成全部 13 步：选卡、规划、编码、记录、校验、复核、关闭。这意味着：

- **同一个 Agent 既写代码又审查代码** — "自我复核"的质量远低于独立第三方审查
- **全流程使用相同模型** — 高频低复杂度操作（选卡、关闭）浪费高算力模型资源
- **无法并行** — 一个 Agent 一次只能执行一张卡

QoderWake 的 Leader Agent + Sub-agents 架构天然适合将单一 Agent 循环**拆解为角色化的多 Agent 协作**，实现职责分离、模型分级、和未来的并行执行。

### 1.3 高低模型搭配的经济学

不同流水线阶段的复杂度差异巨大：

- **选卡与关闭**：读取看板状态、比较优先级、跑 checklist — 结构化决策，规则明确
- **实施规划**：理解 Spec 意图、分析代码库架构、选择技术方案 — 需要深度推理
- **编码实现**：将方案转化为正确、安全、可维护的代码 — 需要精确编码能力
- **代码审查**：发现隐含缺陷、验证证据质量、判断是否符合 Spec — 需要批判性思维

以 Anthropic Claude 模型族为例，Opus 与 Haiku 的成本差约 **30-60 倍**。如果全链路使用 Opus，指挥调度和关闭收尾每张卡消耗 4-6 次高价调用却没有质量收益。**将高频低复杂度环节下放到轻量模型，是在不牺牲关键路径质量的前提下大幅降低总成本的唯一途径。**

---

## 二、核心设计原则

### 原则 1：Spec 由人工监督，支持受控变更申请

**规则**：QoderWake 不参与 Backlog → Ready 的流程。Spec 的撰写、讨论、方案选择和审批是人工监督的过程。自动化流程中 Agent 不可直接修改 Spec，但可以通过 `request_spec_change` 提交变更申请，由人工审批后生效。

**原因**：Spec 定义了"做什么"和"做到什么程度"，是整条流水线的输入质量上限。完全冻结不现实（Spec 可能有歧义或与代码约束冲突），但直接修改等于让 Agent 自己改目标。受控变更申请是两者之间的平衡。

### 原则 2：Ready 是自动化入口

**规则**：QoderWake 从 Ready 状态开始接管。主干流程为 **Ready → Running → Review → Done**。NeedsEvidence 是执行阶段的可选中间态，由 Executor 自行管理。

**图示**：

```
人工领域                          QoderWake 自动化领域
┌─────────────────────┐          ┌──────────────────────────────────────────────────┐
│ Backlog → Spec → Ready │ ──────▶ │ Ready → Running ⇄ NeedsEvidence → Review → Done  │
│   (人工监督与审批)      │          │   主干：Ready → Running → Review → Done            │
│                       │  ◀────── │   异常：raise_issue → replan / Blocked / 人工介入  │
└─────────────────────┘          └──────────────────────────────────────────────────┘
```

### 原则 3：角色专业化驱动模型分级

**规则**：每个角色映射到一个明确的能力需求层级，再映射到对应的模型档次。

**原因**：如果所有角色使用同一模型，角色分离只是形式上的隔离，没有实质成本收益。高低搭配才是多角色架构的真正价值所在。

### 原则 4：单一职责，严格边界

**规则**：每个角色有一组被允许的 MCP 工具和可触发的状态迁移，超出范围的操作会被拒绝。

**原因**：Inspector 如果能修改代码和添加证据，就丧失了独立审查的意义。Executor 如果能写复核结果，就能自己给自己打 pass。权限隔离是质量保障的物理基础。

### 原则 5：事件溯源支撑跨 Agent 审计

**规则**：所有写操作追加到 `events.jsonl`，每条事件携带 `agent` 标识。

### 原则 6：角色无状态，可随时替换

**规则**：角色不在内存中维持跨卡片状态。所有上下文通过 SoloMap 持久层传递。Agent 实例崩溃后，新实例读取 `board.json` + `handoffs/` 即可从断点继续。

### 原则 7：交接即文档，过程可追溯

**规则**：角色间交接不仅通过结构化字段（evidence、decisions），还通过通用交接文档（handoff）记录完整的过程上下文，尤其是失败原因、尝试记录和升级说明。

### 原则 8：状态分层 — 业务状态与编排状态分离

**规则**：卡片同时具有两层状态：
- **业务主状态**（`card.status`）：由状态机管控，表达卡片在看板上的位置
- **编排状态**（`card.orchestration`）：由 Conductor 管控，表达自动化引擎的调度信息

两层正交，不互相替代。例如"卡片在 Running 但自动化引擎暂停"是合法组合。

---

## 三、角色体系设计

### 3.1 总览

| 角色 | 英文 | 模型 | 调用频率（每卡） | 核心能力要求 |
|---|---|---|---|---|
| 指挥者 | Conductor | **Haiku** | 4-6 次 | 状态路由、编排控制、健康监测 |
| 架构师 | Architect | **Opus** | 1 次 | 需求理解、实施规划、技术决策 |
| 执行者 | Executor | **Opus** | 1-2 次 | 代码编写、测试执行、证据收集、异常升级 |
| 审查者 | Inspector | **Opus** | 1 次 | diff 审查、证据校验、缺陷发现 |
| 收尾者 | Closer | **Haiku** | 1 次 | Checklist 校验、关闭、摘要生成 |

### 3.2 指挥者 / Conductor

**模型**：Haiku

**为什么用 Haiku**：核心工作是读取看板状态、比较优先级、检查依赖、将卡片路由到对应角色、写入编排元数据。这是结构化的规则匹配，不需要深度推理。Conductor 是每张卡片调用次数最多的角色（选卡 1 次 + 每步中转 3-5 次），用轻量模型能以极小成本完成。

**职责**：

- 读取看板全局状态，选择下一张 Ready 卡片
- 检查卡片依赖是否满足
- 根据卡片当前状态和编排元数据将其分配到对应角色
- 监控项目健康度（红/橙/黄/绿），对降级做出反应
- 追踪 revise 循环计数，超过阈值时暂停并上报人工
- 处理 Executor 的升级请求（`raise_issue`），决定 replan 还是暂停
- 写入编排元数据（当前分配角色、暂停原因、重试计数等）
- 在 Inspector 返回 revise 后执行 `Review → Running` 状态迁移

**允许的 MCP 工具**：

| 工具 | 用途 |
|---|---|
| `solomap.list_projects` | 查询注册项目 |
| `solomap.get_dashboard` | 获取全局健康仪表盘 |
| `solomap.get_board` | 获取看板数据 |
| `solomap.get_card` | 查看单卡详情 |
| `solomap.get_next_card` | 获取推荐卡片 |
| `solomap.check_completion` | 辅助路由决策 |
| `solomap.get_events` | 诊断健康降级原因 |
| `solomap.read_handoff` | 读取交接文档了解卡片上下文 |
| `solomap.update_orchestration` | 写入编排元数据 |
| `solomap.move_card` | 受限状态迁移（见下方白名单） |

**Conductor 状态迁移白名单**：

| 迁移 | 触发条件 |
|---|---|
| Ready → Blocked | 分派时发现依赖不满足或外部阻塞 |
| Running → Blocked | Executor raise_issue(missing_dependency) |
| NeedsEvidence → Blocked | 外部依赖导致证据无法获取 |
| Review → Running | Inspector 返回 revise（仅当最近 review.result = revise） |

**禁止操作**：修改卡片业务内容、编写代码、添加证据、写复核结果、关闭卡片、从 Blocked 恢复（必须人工）

**输入/输出契约**：

- 输入：QoderWake 触发 + 项目路径
- 输出：`{ targetCardId, assignedRole, context }` 分派给下一个 Sub-agent + 编排元数据已更新

**对应 Skill**：`solomap-kit-next`（复用选卡逻辑，增加角色分派和编排控制）

---

### 3.3 架构师 / Architect

**模型**：Opus

**为什么用 Opus**：架构师需要读懂人工审批过的 Spec 文档，理解业务意图，然后分析代码库结构，输出详细的实施计划。这一步的推理质量直接决定 Executor 的执行效率和代码质量。**Opus 只在这里"烧"一次，换来的是后续步骤的高确定性。**

**职责**：

- 读取 Spec 文档 + 分析代码库结构
- 输出结构化实施计划，写入卡片的 `agentPrompt` 字段
- 记录关键技术决策（`solomap.record_decision`），包括被否决的备选方案
- 读取/写入交接文档（了解历史上下文，记录规划产出）
- 被 replan 调用时，读取之前的 handoff 了解执行中发现的问题

**允许的 MCP 工具**：

| 工具 | 用途 |
|---|---|
| `solomap.get_card` | 获取卡片详情 |
| `solomap.read_spec` | 读取 Spec 文档 |
| `solomap.list_decisions` | 查看已有决策 |
| `solomap.record_decision` | 记录技术决策 |
| `solomap.update_card` | 更新 `agentPrompt` 字段（仅此字段） |
| `solomap.get_events` | 了解卡片变更历史 |
| `solomap.read_handoff` | 读取交接文档 |
| `solomap.write_handoff` | 写入交接文档 |
| `solomap.request_spec_change` | 申请 Spec 变更 |

**禁止操作**：编写代码、变更卡片状态、添加证据、记录运行、关闭卡片、直接修改 Spec

**输入/输出契约**：

- 输入：`{ cardId, projectPath }` + 卡片已有人工审批的 Spec
- 输出：卡片 `agentPrompt` 已更新 + 决策已记录 + handoff 已写入
- 完成信号：通知 Conductor 规划完成

**agentPrompt 实施计划格式**：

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

**对应 Skill**：新增 `solomap-kit-architect`

---

### 3.4 执行者 / Executor

**模型**：Opus

**为什么用 Opus**：代码编写是整条流水线中工作量最大、出错成本最高的环节。**省编码模型的钱 = 拿返工和质量风险来买单。**

**职责**：

- 阅读 `agentPrompt`（Architect 实施计划）和 Spec
- 将卡片从 Ready 移动到 Running（记录 baseCommit 和 workingBranch）
- 按照计划编写代码、运行测试
- 记录 run（含 commit 信息）+ 添加 evidence
- 运行 check_completion：
  - 通过 → `request_review`（原子操作，自动变为 Review 状态）
  - 未通过 → 可选择留在 Running 继续补充，或移到 NeedsEvidence
- **遇到阻塞时**：通过 `raise_issue` 正式上报（不进入无效 revise 循环）
- 写入交接文档记录执行过程

**允许的 MCP 工具**：

| 工具 | 用途 |
|---|---|
| `solomap.get_card` | 获取卡片详情和实施计划 |
| `solomap.read_spec` | 读取 Spec 文档 |
| `solomap.list_decisions` | 了解 Architect 的技术决策 |
| `solomap.move_card` | Ready→Running, Running⇄NeedsEvidence |
| `solomap.record_run` | 记录执行记录（含 commit 信息） |
| `solomap.add_evidence` | 添加完成证据 |
| `solomap.check_completion` | 校验完成标准 |
| `solomap.request_review` | 提交复核（原子：Running/NeedsEvidence → Review） |
| `solomap.raise_issue` | 上报执行阻塞 |
| `solomap.read_handoff` | 读取交接文档 |
| `solomap.write_handoff` | 写入交接文档 |
| `solomap.request_spec_change` | 申请 Spec 变更 |

**Executor 状态迁移白名单**：

| 迁移 | 触发条件 |
|---|---|
| Ready → Running | 开始执行 |
| Running → NeedsEvidence | check_completion 未通过，需等待外部输入 |
| NeedsEvidence → Running | 证据补充后继续执行 |

注意：`request_review` 内部原子执行 `Running/NeedsEvidence → Review`，不通过 `move_card`。

**禁止操作**：写复核结果、关闭卡片、直接修改 Spec、修改 title/description/completionCriteria、取消卡片

**对应 Skill**：`solomap-kit-execute-card`（复用，移除自复核，增加 raise_issue 和 handoff）

---

### 3.5 审查者 / Inspector

**模型**：Opus

**为什么用 Opus**：**弱模型做审查 = 橡皮图章**。Inspector 是质量保障的最后一道防线，需要理解修改意图、识别潜在缺陷、验证证据质量。

**职责**：

- **基于 diff 审查代码变更**（`baseCommit..headCommit` 的差异）
- 验证每条完成标准是否有对应的、充分的证据
- 验证证据质量和修改范围（防止 scope creep）
- 验证测试执行结果
- 写入复核结果（`pass` / `revise` / `needs_user_confirmation`）
- 写入交接文档记录审查发现（**仅限诊断性内容**）

**允许的 MCP 工具**：

| 工具 | 用途 |
|---|---|
| `solomap.get_card` | 获取卡片完整数据（含 runs 中的 diff 上下文） |
| `solomap.read_spec` | 读取 Spec 用于比对 |
| `solomap.list_decisions` | 了解技术决策背景 |
| `solomap.check_completion` | 检查完成标准覆盖情况 |
| `solomap.write_review_result` | 写入复核结果（**不改变卡片状态**） |
| `solomap.get_events` | 查看卡片变更时间线 |
| `solomap.read_handoff` | 读取交接文档 |
| `solomap.write_handoff` | 写入审查发现 |

**`write_review_result` 语义**：仅写入复核记录到 `card.reviews[]`，**不触发任何状态迁移**。后续状态迁移由 Conductor 根据复核结果执行：
- `pass` → Conductor 分派 Closer
- `revise` → Conductor 执行 `move_card(Review → Running)`，再分派 Executor
- `needs_user_confirmation` → Conductor 执行 `move_card(Review → Blocked)`，设置 `orchestration.pauseReason = "waiting_user"`

**Inspector handoff 边界约束**：Inspector 的 handoff 只允许包含**诊断性内容**：
- ✅ 发现的问题、证据缺口、风险说明、可验证的修正要求
- ❌ 具体实现方案、代码片段建议、架构重设计
- 如需提供实现参考，必须明确标注"参考建议，非强制方案"

**禁止操作**：修改任何代码文件、添加证据、记录运行、关闭卡片、修改卡片内容、直接变更状态

**对应 Skill**：`solomap-kit-review-card`（复用，增加 diff-based 审查和 handoff 边界约束）

---

### 3.6 收尾者 / Closer

**模型**：Haiku

**为什么用 Haiku**：关闭是机械性的 checklist 操作：完成检查是否通过？最后一条复核是否 pass？调用 `close_card`，生成 digest。不需要理解代码语义。

**职责**：

- 运行最终完成检查（`solomap.check_completion`）
- 确认最新复核结果为 `pass`
- 关闭卡片（`solomap.close_card`）
- 生成摘要快照（`solomap.generate_digest`）
- 通知 Conductor 卡片已关闭

**允许的 MCP 工具**：`get_card`、`check_completion`、`close_card`、`generate_digest`

**禁止操作**：编写代码、添加证据、写复核结果、修改卡片内容

**对应 Skill**：`solomap-kit-close-card`（完全复用）

---

## 四、流程编排

### 4.1 完整流程序列图

```mermaid
sequenceDiagram
    participant H as 人工
    participant C as Conductor<br/>(Haiku)
    participant A as Architect<br/>(Opus)
    participant E as Executor<br/>(Opus)
    participant I as Inspector<br/>(Opus)
    participant L as Closer<br/>(Haiku)
    participant S as SoloMap MCP

    Note over H: Spec 撰写与审批
    H->>S: write_spec + move_card(Ready)

    Note over C: 自动化流水线开始
    C->>S: get_next_card()
    S-->>C: card (Ready, 无 agentPrompt)
    C->>S: update_orchestration(assignedRole=Architect)

    rect rgb(240, 248, 255)
        Note over A: 阶段一：实施规划
        C->>A: 分派 { cardId }
        A->>S: read_spec + get_card
        A->>S: record_decision(cardId, ...)
        A->>S: update_card(cardId, agentPrompt)
        A->>S: write_handoff(规划产出)
        A-->>C: 规划完成
    end

    C->>S: update_orchestration(assignedRole=Executor)

    rect rgb(240, 255, 240)
        Note over E: 阶段二：编码执行
        C->>E: 分派 { cardId }
        E->>S: move_card(Ready→Running)
        E->>E: 编写代码 / 运行测试
        E->>S: record_run(含 baseCommit/headCommit/touchedFiles)
        E->>S: add_evidence(cardId, ...)
        E->>S: check_completion(cardId)
        alt 完成检查通过
            E->>S: request_review(原子: Running→Review)
            E->>S: write_handoff(执行总结)
            E-->>C: 已提交复核
        else 遇到阻塞
            E->>S: raise_issue(issueType, severity)
            E->>S: write_handoff(阻塞详情+已尝试方案)
            E-->>C: 需要升级处理
        end
    end

    alt Conductor 处理 raise_issue
        alt replan (保留 Running)
            C->>S: update_orchestration(assignedRole=Architect, replanCount++)
            C->>A: 重新规划（基于 handoff 了解问题）
            Note over A: Architect 更新 agentPrompt
            A-->>C: 重规划完成
            C->>E: 继续执行（同一工作分支）
        else Blocked
            C->>S: move_card(Running→Blocked)
            C->>S: update_orchestration(paused, reason)
            C-->>H: 通知人工
        end
    end

    C->>S: update_orchestration(assignedRole=Inspector)

    rect rgb(255, 248, 240)
        Note over I: 阶段三：代码审查（基于 diff）
        C->>I: 分派 { cardId }
        I->>S: get_card(读取 runs 中的 diff 上下文)
        I->>I: 审查 baseCommit..headCommit 差异
        I->>S: check_completion(cardId)
        alt 通过
            I->>S: write_review_result(pass)
            I-->>C: 复核通过
        else 需修正
            I->>S: write_review_result(revise, comments)
            I->>S: write_handoff(诊断性审查发现)
            I-->>C: 需返工
        else 需人工确认
            I->>S: write_review_result(needs_user_confirmation)
            I-->>C: 需人工
        end
    end

    alt Conductor 根据复核结果流转
        alt pass
            C->>S: update_orchestration(assignedRole=Closer)
        else revise
            C->>S: move_card(Review→Running)
            C->>S: update_orchestration(reviseCount++, assignedRole=Executor)
            C->>E: 重新分派（同一工作分支继续）
        else needs_user_confirmation
            C->>S: move_card(Review→Blocked)
            C->>S: update_orchestration(paused, pauseReason=waiting_user)
            C-->>H: 通知人工确认
        end
    end

    rect rgb(248, 240, 255)
        Note over L: 阶段四：关闭收尾
        C->>L: 分派 { cardId }
        L->>S: check_completion(cardId)
        L->>S: close_card(cardId)
        L->>S: generate_digest(cardId)
        L-->>C: 卡片已关闭
    end

    C->>S: update_orchestration(automationStatus=completed)
    C->>S: get_next_card()
```

### 4.2 状态流转视角

```mermaid
flowchart LR
    subgraph 人工领域
        B[Backlog] -->|人工 Spec 审批| R[Ready]
    end

    subgraph QoderWake 自动化
        R -->|Executor: move_card| RUN[Running]
        RUN -->|Executor: 证据不足需等待| NE[NeedsEvidence]
        NE -->|Executor: 证据补充| RUN
        RUN -->|Executor: request_review| REV[Review]
        NE -->|Executor: request_review| REV
        REV -->|Conductor: pass → Closer| DONE[Done ✓]
        REV -->|Conductor: revise → move_card| RUN
    end

    subgraph 阻塞路径
        R -->|Conductor: 依赖不满足| BLK[Blocked]
        RUN -->|Conductor: raise_issue| BLK
        NE -->|Conductor: 外部依赖| BLK
        REV -->|Conductor: needs_user_confirmation| BLK
        BLK -->|人工解除| R
    end
```

### 4.3 关键状态迁移语义

| 操作 | 状态迁移行为 | 执行者 |
|---|---|---|
| `move_card(Ready → Running)` | 显式状态迁移 | Executor |
| `move_card(Running ⇄ NeedsEvidence)` | 显式状态迁移 | Executor |
| **`request_review`** | **原子操作**：Running/NeedsEvidence → Review | Executor |
| **`write_review_result`** | **仅写 review 记录，不改状态** | Inspector |
| `move_card(Review → Running)` | 显式状态迁移（revise 后返工） | Conductor |
| `move_card(Review → Blocked)` | 显式状态迁移（needs_user_confirmation） | Conductor |
| `move_card(* → Blocked)` | 显式状态迁移（外部阻塞） | Conductor |
| `close_card` | 内部执行 Review → Done（含门禁检查） | Closer |
| `cancel_card` | 显式状态迁移（需提供原因） | 人工 |

### 4.4 通用交接机制（Handoff）

#### 存储位置

```
.solomap/handoffs/<cardId>/
  001-architect-2026-06-15T10:00:00Z.md
  002-executor-2026-06-15T11:00:00Z.md
  003-inspector-2026-06-15T12:00:00Z.md
```

#### 卡片上的轻量索引

为避免 Conductor 每次全文读目录，在 `card.handoffIndex[]` 维护索引：

```json
{
  "handoffIndex": [
    { "id": "001-architect-...", "role": "Architect", "type": "plan_output", "createdAt": "..." },
    { "id": "002-executor-...", "role": "Executor", "type": "execution_blocked", "createdAt": "..." },
    { "id": "003-inspector-...", "role": "Inspector", "type": "revise_diagnosis", "createdAt": "..." }
  ]
}
```

**handoff type 枚举**：`plan_output` | `execution_summary` | `execution_blocked` | `revise_diagnosis` | `replan_context` | `escalation`

#### MCP 工具

| 工具 | 参数 | 用途 |
|---|---|---|
| `solomap.write_handoff` | `cardId`, `role`, `type`, `content` | 追加交接记录 + 更新 handoffIndex |
| `solomap.read_handoff` | `cardId`, `limit?`, `role?` | 读取交接文档（可按角色过滤） |

### 4.5 Executor 升级路径（Raise Issue）

#### `solomap.raise_issue` 工具设计

```json
{
  "cardId": "card_xxx",
  "issueType": "plan_unworkable | test_failure_loop | spec_conflict | missing_dependency | other",
  "severity": "low | medium | high | critical",
  "summary": "Token 刷新接口 403，后端未部署",
  "details": "详细说明...",
  "attempts": 2,
  "attemptedFixes": ["检查请求格式", "尝试直接调用 staging 环境"],
  "recommendedNextStep": "replan | wait_user | continue_with_deviation"
}
```

#### `test_failure_loop` 判定规则

满足以下所有条件时判定为 test_failure_loop：
1. 同一目标测试命令连续失败 ≥ 3 次
2. 已尝试不同修复方案（`attemptedFixes.length` ≥ 2）
3. 最近一次 handoff 标记为阻塞主路径

#### Conductor 响应矩阵

| issueType | severity | 响应 |
|---|---|---|
| `plan_unworkable` | any | replan（如 architectRetry < 1）→ 否则暂停 |
| `test_failure_loop` | high/critical | 暂停，上报人工 |
| `test_failure_loop` | low/medium | 允许 Executor 继续尝试 1 次 |
| `spec_conflict` | any | 暂停，提示 Executor 发起 `request_spec_change` |
| `missing_dependency` | any | move_card → Blocked |
| `other` | high/critical | 暂停，上报人工 |
| `other` | low/medium | 记录后继续 |

#### replan 流程（不回退 Ready）

当 Conductor 决定 replan 时：
- **卡片保持 Running 状态**（不回退到 Ready）
- Conductor 更新 `orchestration.assignedRole = "Architect"` + `replanCount++`
- Architect 读取 Executor 的 handoff 了解失败原因
- Architect 更新 `agentPrompt`（新的实施计划）
- Conductor 重新分派给 Executor，在同一工作分支继续

**为什么不回退 Ready**：replan 是执行中发现局部方案错误，不是整个卡重新回到执行前。保留 Running 更准确地反映卡片已有工作进展。

### 4.6 Spec 变更申请机制

#### `solomap.request_spec_change` 工具设计

```json
{
  "cardId": "card_xxx",
  "currentSpecVersion": 1,
  "issue": "完成标准第 3 条要求前端实现 Token 刷新，但后端接口尚未部署",
  "proposedChange": "将第 3 条修改为：'Token 刷新逻辑实现完毕（含 mock 测试），待后端上线后集成验证'",
  "affectedCriteria": ["实现 Token 自动刷新机制"],
  "impact": "降低验收严格度，但不影响代码质量",
  "blocksExecution": true
}
```

#### 流程

1. Executor/Architect 调用 `request_spec_change`
2. 系统记录到 `.solomap/spec-changes/<cardId>/<seq>.json`
3. Conductor 暂停卡片 → 通知人工
4. 人工审批：批准（更新 Spec + `orchestration.specVersion++`）或拒绝
5. 审批后继续流程

---

## 五、模型配比策略

### 5.1 单卡成本模型

| 角色 | 模型 | 调用次数 | 预估 Token/次 | 相对成本系数 |
|---|---|---|---|---|
| Conductor | Haiku | 5 | ~2,000 | 5 × 1 = **5** |
| Architect | Opus | 1 | ~15,000 | 1 × 60 = **60** |
| Executor | Opus | 1.5 | ~30,000 | 1.5 × 60 = **90** |
| Inspector | Opus | 1 | ~10,000 | 1 × 60 = **60** |
| Closer | Haiku | 1 | ~2,000 | 1 × 1 = **1** |
| **理想路径总计** | | | | **216** |

### 5.2 含返工的成本模型

| 场景 | 额外成本 | 说明 |
|---|---|---|
| revise 1 次 | +150 | Executor 重执行(90) + Inspector 再审(60) |
| revise 2 次 | +300 | 两轮返工 |
| replan 1 次 | +150 | Architect 重规划(60) + Executor 重执行(90) |
| needs_user_confirmation | +5 | Conductor 等待和恢复 |

**典型实际单卡成本**：216 + 20%概率 revise(150×0.2=30) ≈ **246**

### 5.3 三种方案对比

| 方案 | 总成本系数 | 质量评估 |
|---|---|---|
| **全 Opus** | **570** | 最高，但 Conductor/Closer 浪费 |
| **推荐方案** | **216** | 关键路径高质量，成本降 62% |
| **极致省钱** | **116** | 编码和审查质量下降，revise 率上升 |

### 5.4 效果度量指标

| 指标 | 定义 | 目标值 |
|---|---|---|
| Inspector revise 率 | revise / 总复核 | < 20% |
| 首次 pass 率 | 首次即 pass / 总复核 | > 80% |
| Architect 计划采纳率 | 实际执行与计划的吻合度 | > 90% |
| Executor 偏离计划率 | touchedFiles 超出计划文件的比例 | < 15% |
| raise_issue 率 | 触发 raise_issue 的卡片比例 | < 10% |
| 平均 revise 轮次 | 每卡 revise 次数均值 | < 0.5 |

---

## 六、上下文传递机制

### 6.1 核心洞察

**角色之间不直接通信。所有上下文通过 SoloMap 的持久层传递。** 角色是无状态的 — 任何实例可在任何时刻被替换。

### 6.2 传递通道

| # | 来源 | 目标 | 载体 | 存储位置 | 读取方式 |
|---|---|---|---|---|---|
| 1 | 人工 → Architect | Spec 文档 | Markdown | `.solomap/specs/<cardId>.md` | `read_spec` |
| 2 | Architect → Executor | 实施计划 | `agentPrompt` | `board.json` 卡片内 | `get_card` |
| 3 | Architect → 所有 | 技术决策 | `decisions[]` | `board.json` 卡片内 | `list_decisions` |
| 4 | Executor → Inspector | 执行记录 + diff | `runs[]` | `board.json` + `.solomap/runs/` | `get_card` |
| 5 | Executor → Inspector | 完成证据 | `evidence[]` | `board.json` + `.solomap/evidence/` | `get_card` |
| 6 | Inspector → Executor | 修正意见 | `reviews[].comments` | `board.json` + `.solomap/reviews/` | `get_card` |
| 7 | Closer → 未来 | 摘要 | JSON 快照 | `.solomap/digests/<cardId>.json` | 读文件 |
| 8 | 所有 → 审计 | 事件日志 | JSONL | `.solomap/events.jsonl` | `get_events` |
| 9 | 各角色 → 各角色 | 过程交接 | Markdown | `.solomap/handoffs/<cardId>/` | `read_handoff` |
| 10 | Conductor → 所有 | 编排元数据 | `orchestration` | `board.json` 卡片内 | `get_card` |

### 6.3 编排元数据（Orchestration Metadata）

由 Conductor **独占写入**，其他角色只读：

```json
{
  "orchestration": {
    "automationStatus": "active | paused | completed",
    "assignedRole": "Architect | Executor | Inspector | Closer | null",
    "currentRound": 1,
    "reviseCount": 0,
    "replanCount": 0,
    "retryCount": { "architect": 0, "executor": 0 },
    "pauseReason": null,
    "lastEscalationType": null,
    "specVersion": 1,
    "workspaceInfo": {
      "baseCommit": null,
      "headCommit": null,
      "workingBranch": null
    }
  }
}
```

### 6.4 runs[] 与 orchestration.workspaceInfo 的职责分离

| 属性 | `runs[]` | `orchestration.workspaceInfo` |
|---|---|---|
| **语义** | 历史事实记录 | 当前工作区快照 |
| **可变性** | 不可变（追加写入） | 可更新 |
| **用途** | 审计、Inspector 审查依据 | Conductor 恢复调度、新实例接管 |
| **写入者** | Executor (`record_run`) | Conductor (`update_orchestration`) |

当 Executor 完成一轮执行并 `record_run` 后，Conductor 将 `runs` 中最新的 commit 信息同步到 `orchestration.workspaceInfo`。revise 后新增 run 时，`workspaceInfo.headCommit` 更新为最新值。

---

## 七、异常处理

### 7.1 Blocked 与 paused 的统一语义

| 概念 | 层级 | 含义 | 示例 |
|---|---|---|---|
| **Blocked** | 业务主状态 | 流程不能继续，需外部条件解除 | 后端 API 未部署、人工确认 |
| **paused** | 编排引擎状态 | Conductor 暂停调度，不再分派角色 | 连续 revise 超限 |
| **pauseReason** | 编排元数据字段 | 暂停的具体原因 | `waiting_user` / `revise_limit` / `test_failure` |

**关键规则**：凡是需要人工处理才能继续的，统一进入 `Blocked` 状态，原因写在 `orchestration.pauseReason`。不存在独立的 `WaitingUser` 状态。

**paused 与 Blocked 的关系**：
- `Blocked` 时 `paused` 一定为 true（卡片阻塞，引擎自然暂停）
- `paused` 时不一定 `Blocked`（Conductor 可在 Running 态暂停调度，如连续 revise 超限时先暂停再决定是否 Blocked）

### 7.2 异常场景矩阵

| 异常场景 | 检测方式 | 处理策略 | 结果状态 |
|---|---|---|---|
| **Executor 超时** | Running 超过 24h | Conductor 暂停 → 上报人工 | paused |
| **Inspector 连续 revise** | reviseCount ≥ 3 | Conductor 暂停 → 上报人工 | paused |
| **Executor raise_issue** | 结构化上报 | Conductor 按 severity 响应矩阵处理 | 视类型 |
| **Architect 规划失败** | 未产出 agentPrompt | 重试 1 次 → 暂停 | paused |
| **Closer 关闭失败** | close_card 异常 | 数据不一致 → 上报人工 | paused |
| **缺少外部依赖** | raise_issue(missing_dependency) | move_card → Blocked | Blocked |
| **needs_user_confirmation** | Inspector 复核结果 | move_card(Review → Blocked) | Blocked |
| **Agent 进程崩溃** | Leader 检测无响应 | 新实例 → 读 board + handoff → 续做 | 不变 |

### 7.3 状态恢复

恢复流程：
1. Conductor 读取 `board.json`，查看 `card.status` + `card.orchestration`
2. 读取 `handoffs/` 最近记录，了解中断上下文
3. 根据 `orchestration.workspaceInfo` 定位代码工作区
4. 分派新实例继续

### 7.4 代码工作区与 Commit/Diff 协议

#### Phase 2 最小规则

1. **同一项目同一时刻仅一个 Executor 持有代码写权限**
2. Executor 启动时记录 `baseCommit` 和 `workingBranch`（格式 `card/<cardId>`）
3. Executor 提交复核前记录 `headCommit`、`touchedFiles`、`diffSummary`、`testCommands`、`testResults`
4. Inspector 审查对象：`baseCommit..headCommit` 的 diff
5. revise 时：同一 `workingBranch` 继续，`headCommit` 更新

#### `diffSummary` 格式约束

1-3 句话，必须包含：**做了什么** / **为什么做** / **风险点**。

- ✅ "新增认证 API 和登录组件，采用 JWT 方案，Token 刷新依赖后端接口尚需集成验证"
- ❌ "修复问题"
- ❌ "完成实现"

#### run 记录扩展字段

```json
{
  "id": "run_xxx",
  "agentCli": "Claude Code",
  "status": "success",
  "outputSummary": "实现登录/登出功能",
  "touchedFiles": ["src/auth.ts", "src/components/Login.tsx"],
  "baseCommit": "abc1234",
  "headCommit": "def5678",
  "workingBranch": "card/card_xxx",
  "diffSummary": "新增认证 API 调用和登录表单组件，采用 JWT 方案",
  "testCommands": ["pnpm test auth", "pnpm lint"],
  "testResults": [
    { "command": "pnpm test auth", "status": "pass", "summary": "5/5 passed" },
    { "command": "pnpm lint", "status": "pass", "summary": "no errors" }
  ],
  "createdAt": "2026-06-15T11:30:00Z"
}
```

#### 终止与回滚策略

| 场景 | 建议动作 |
|---|---|
| revise | 保留工作分支继续修复 |
| replan | 保留工作分支，Architect 参考已有实现重新规划 |
| Blocked（等人工） | 保留分支并挂起 |
| 人工取消卡片 | 保留分支供人工接手或 reset |
| Executor 崩溃 | 新实例接管同一分支 |
| Inspector 判严重偏航 | 可建议 reset 到 baseCommit（需 Conductor 确认） |

---

## 八、安全边界

### 8.1 MCP 工具权限矩阵

| MCP 工具 | Conductor | Architect | Executor | Inspector | Closer |
|---|---|---|---|---|---|
| `list_projects` | ✅ | — | — | — | — |
| `get_dashboard` | ✅ | — | — | — | — |
| `get_board` | ✅ | — | — | — | — |
| `get_card` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `get_next_card` | ✅ | — | — | — | — |
| `check_completion` | ✅ | — | ✅ | ✅ | ✅ |
| `get_events` | ✅ | ✅ | — | ✅ | — |
| `list_decisions` | — | ✅ | ✅ | ✅ | — |
| `read_spec` | — | ✅ | ✅ | ✅ | — |
| `read_handoff` | ✅ | ✅ | ✅ | ✅ | — |
| `write_handoff` | — | ✅ | ✅ | ✅⁵ | — |
| `update_orchestration` | ✅ | — | — | — | — |
| `move_card` | ✅¹ | — | ✅² | — | — |
| `update_card` | — | ✅³ | — | — | — |
| `record_decision` | — | ✅ | — | — | — |
| `record_run` | — | — | ✅ | — | — |
| `add_evidence` | — | — | ✅ | — | — |
| `request_review` | — | — | ✅⁴ | — | — |
| `raise_issue` | — | — | ✅ | — | — |
| `request_spec_change` | — | ✅ | ✅ | — | — |
| `write_review_result` | — | — | — | ✅ | — |
| `close_card` | — | — | — | — | ✅ |
| `generate_digest` | — | — | — | — | ✅ |
| `register_project` | — | — | — | — | — |
| `create_card` | — | — | — | — | — |
| `cancel_card` | — | — | — | — | — |
| `write_spec` | — | — | — | — | — |
| `update_project_name` | — | — | — | — | — |

> ¹ Conductor move_card 白名单：Ready→Blocked, Running→Blocked, NeedsEvidence→Blocked, Review→Running(仅 revise)
>
> ² Executor move_card 白名单：Ready→Running, Running⇄NeedsEvidence
>
> ³ Architect update_card 仅限 `agentPrompt` 字段
>
> ⁴ request_review 原子执行 Running/NeedsEvidence → Review
>
> ⁵ Inspector write_handoff 仅允许诊断性内容，禁止具体实现指令

### 8.2 硬性安全约束

1. **Inspector 只读**：唯一写操作为 `write_review_result` 和诊断性 `write_handoff`。
2. **Review 门禁不可绕过**：Running 不能直接到 Done，close_card 检查最近复核为 pass。
3. **write_review_result 不改状态**：Inspector 只写复核记录，状态迁移由 Conductor 执行。
4. **卡片取消/创建/Spec 写入需人工**：不在任何角色权限中。
5. **Spec 不可直接修改**：Agent 只能通过 `request_spec_change` 申请变更。
6. **编排元数据仅 Conductor 可写**。
7. **Blocked 恢复仅限人工**：没有任何 Agent 角色可以 Blocked → Ready/Running。

### 8.3 并发控制

| 场景 | 解决方案 |
|---|---|
| 同一进程多角色并发写 | `AsyncMutex` 按项目隔离 |
| 跨进程写入 | **必须统一走 HTTP API** |
| Phase 2 同项目 | 强制单 Executor |
| Phase 3 并行 | 每卡独立分支 + Conductor 做依赖检查 |

---

## 九、与现有 Skill 系统的映射

### 9.1 角色-Skill 映射

| 角色 | 现有 Skill | 适配说明 |
|---|---|---|
| Conductor | `solomap-kit-next` | 复用选卡，增加编排控制和 raise_issue 处理 |
| Architect | *新建* | `solomap-kit-architect` |
| Executor | `solomap-kit-execute-card` | 复用，移除自复核，增加 raise_issue 和 handoff |
| Inspector | `solomap-kit-review-card` | 复用，增加 diff-based 审查和 handoff 边界约束 |
| Closer | `solomap-kit-close-card` | 完全复用 |

### 9.2 Main-Loop 分解

| Main-Loop 步骤 | 分配角色 | 说明 |
|---|---|---|
| 1. `get_next_card` | **Conductor** | |
| 2. 依赖检查 | **Conductor** | |
| 3. 写 Spec | **移除** | 人工完成 |
| *(新增)* 实施规划 | **Architect** | |
| 4. `move_card(Running)` | **Executor** | |
| 5. 编写代码 | **Executor** | |
| 6. 决策记录 / handoff | **Architect**(决策) / **Executor**(handoff) | |
| 7. `record_run`(含 commit) | **Executor** | |
| 8. `add_evidence` | **Executor** | |
| 9. `check_completion` + `request_review` | **Executor** | request_review 原子改状态 |
| 10-11. 审查 + 写结果 | **Inspector** | write_review_result 不改状态 |
| *(新增)* 复核结果流转 | **Conductor** | revise → move_card(Review→Running) |
| 12. `close_card` + `generate_digest` | **Closer** | |
| 13. 循环 | **Conductor** | |

### 9.3 新增 MCP 工具清单

| 工具 | 用途 | 可用角色 |
|---|---|---|
| `solomap.write_handoff` | 写入交接文档 + 更新索引 | Architect, Executor, Inspector |
| `solomap.read_handoff` | 读取交接文档 | 全部 |
| `solomap.raise_issue` | Executor 上报执行阻塞 | Executor |
| `solomap.update_orchestration` | Conductor 写编排元数据 | Conductor |
| `solomap.request_spec_change` | 申请 Spec 变更 | Architect, Executor |

总计从 23 个扩展到 **28 个**。

---

## 十、演进路线

### Phase 1：单 Agent 角色切换（当前可实施）

**重点验证**：
1. 角色职责边界是否自洽
2. handoff 能否支撑跨阶段接力
3. raise_issue / replan / Blocked 闭环是否顺畅

**交付物**：
- [ ] 5 个角色 System Prompt 模板
- [ ] `solomap-kit-architect` Skill
- [ ] 5 个新 MCP 工具（handoff r/w, raise_issue, update_orchestration, request_spec_change）
- [ ] run 记录扩展字段、card orchestration 字段、handoffIndex
- [ ] 基线数据报告

### Phase 2：QoderWake Leader + Sub-agents

**前置条件**：Phase 1 数据验证 + v2.1 所有设计项已实现

**关键约束**：同一卡串行、单 Executor、所有写操作走 HTTP API

### Phase 3：多 Agent 并行执行

每卡独立分支/worktree，并发 Executor，细粒度锁。

### 时间线

```mermaid
gantt
    title SoloMap × QoderWake 演进路线
    dateFormat YYYY-MM
    axisFormat %Y-%m

    section Phase 1
    新 MCP 工具 + 数据模型     :p1a, 2026-07, 2w
    角色 Prompt + Architect Skill :p1b, after p1a, 2w
    集成测试与数据收集          :p1c, after p1b, 4w

    section Phase 2
    QoderWake 适配层 + 工作区协议 :p2a, 2026-09, 3w
    模型分级部署               :p2b, after p2a, 2w
    端到端验证                 :p2c, after p2b, 3w

    section Phase 3
    依赖分析与并发调度           :p3a, 2027-01, 3w
    分支策略与细粒度锁          :p3b, after p3a, 3w
```

---

## 附录 A：正式状态机定义

### A.1 主状态集合

| 状态 | 含义 | 终态 |
|---|---|---|
| **Backlog** | 待规划 | 否 |
| **Ready** | 可执行（Spec 已通过） | 否 |
| **Running** | 执行中 | 否 |
| **NeedsEvidence** | 证据不足（执行阶段子状态） | 否 |
| **Review** | 待复核 | 否 |
| **Blocked** | 阻塞（需外部条件或人工介入） | 否 |
| **Done** | 已完成 | **是** |
| **Cancelled** | 已取消 | **是** |

### A.2 NeedsEvidence 的定位

NeedsEvidence 是**正式主状态**（存在于 `VALID_TRANSITIONS`），但在 QoderWake 编排中，它是 **Executor 自行管理的执行子阶段**：

- check_completion 未通过时，Executor 可选择留在 Running 继续补充（推荐），或移到 NeedsEvidence（用于长时间等待外部输入）
- NeedsEvidence 对 Conductor 等价于"Running 但有质量风险"（健康度黄色）
- Inspector 不关心此状态（只在 Review 时被调用）

### A.3 完整状态流转规则

| 来源 | 目标 | 触发角色 | 前置条件 | 触发方式 |
|---|---|---|---|---|
| Backlog | Ready | 人工 | Spec 文件存在 | `move_card` |
| Backlog | Cancelled | 人工 | 提供取消原因 | `cancel_card` |
| Ready | Running | Executor | — | `move_card` |
| Ready | Blocked | Conductor | 依赖不满足 | `move_card` |
| Ready | Cancelled | 人工 | 提供取消原因 | `cancel_card` |
| Running | NeedsEvidence | Executor | check_completion 未通过 | `move_card` |
| Running | Review | Executor | check_completion 通过 | `request_review`(原子) |
| Running | Blocked | Conductor | raise_issue / 外部阻塞 | `move_card` |
| NeedsEvidence | Running | Executor | 证据补充 | `move_card` |
| NeedsEvidence | Review | Executor | check_completion 通过 | `request_review`(原子) |
| NeedsEvidence | Blocked | Conductor | 外部依赖 | `move_card` |
| Review | Done | Closer | 最近复核 pass + close_card | `close_card`(内部) |
| Review | Running | Conductor | 最近 review = revise | `move_card` |
| Review | Blocked | Conductor | review = needs_user_confirmation | `move_card` |
| Blocked | Ready | 人工 | 阻塞解除 | `move_card` |
| Blocked | Backlog | 人工 | 退回重新规划 | `move_card` |
| Blocked | Cancelled | 人工 | 提供取消原因 | `cancel_card` |

### A.4 Conductor 调度表

| 卡片状态 | orchestration 条件 | 分派给 |
|---|---|---|
| Ready（无 agentPrompt） | — | Architect |
| Ready（有 agentPrompt） | — | Executor |
| Running | assignedRole=Architect（replan） | Architect |
| Running | assignedRole=Executor | Executor |
| NeedsEvidence | — | Executor |
| Review（无 review 结果） | — | Inspector |
| Review（最近 review=pass） | — | Closer |
| Review（最近 review=revise） | Conductor 先 move_card → Running | Executor |
| Blocked | — | 等人工 |
| Done / Cancelled | — | 取下一张卡 |

---

## 附录 B：术语表

| 术语 | 含义 |
|---|---|
| **QoderWake** | Leader Agent + Sub-agents 多 Agent 协作平台 |
| **Spec** | 需求规格说明书（`.solomap/specs/`） |
| **agentPrompt** | 实施指令字段（Architect → Executor） |
| **Handoff** | 角色间交接文档（`.solomap/handoffs/`） |
| **Orchestration** | 编排元数据（Conductor 独占写入） |
| **raise_issue** | Executor 结构化升级机制 |
| **Review Gate** | 复核门禁 — 必须经 Review 且 pass 才能 Done |
| **Spec Gate** | 规格门禁 — 必须有 Spec 才能 Ready |
| **baseCommit / headCommit** | 代码工作区边界 |
| **workingBranch** | 卡片工作分支（`card/<cardId>`） |
| **Blocked** | 业务主状态，需外部条件或人工介入 |
| **paused** | 编排引擎状态，Conductor 暂停调度 |

---

## 附录 C：评审修订对照表

### v1.0 → v2.0（首次评审）

| P0 项 | 修订内容 | 章节 |
|---|---|---|
| P0-1 状态机统一 | 正式状态机定义 + 角色流转矩阵 | 附录 A |
| P0-2 通用交接文档 | Handoff 机制 + MCP 工具 | 4.4 |
| P0-3 Executor 升级路径 | raise_issue + Conductor 响应 | 4.5 |
| P0-4 Conductor 编排权限 | orchestration metadata + 受限 move_card | 3.2, 6.3 |
| P0-5 代码工作区协议 | commit/diff 协议 + 回滚策略 | 7.4 |
| P0-6 Inspector 审查对象 | diff-based 审查 + run 扩展字段 | 3.5, 7.4 |

### v2.0 → v2.1（复审）

| 问题 | 修订内容 | 章节 |
|---|---|---|
| 1. 状态机与正文不一致 | 统一 NeedsEvidence 定位为"Executor 管理的执行子阶段"，正文流程图对齐 | 二, 4.2, A.2 |
| 2. Conductor move_card 冲突 | 定义完整白名单（4 种迁移），权限矩阵同步 | 3.2, 8.1, A.3 |
| 3. request_review/write_review_result 语义 | 明确：request_review 原子改状态，write_review_result 不改状态，Conductor 负责后续流转 | 4.3, 8.2 |
| 4. Blocked/paused/waitingUser 统一 | 定义三层概念（业务状态/引擎状态/原因枚举），needs_user_confirmation → Blocked | 7.1 |
| 5. runs vs workspaceInfo | 明确历史事实 vs 当前快照的职责分离 | 6.4 |
| 6. replan 不回退 Ready | 保留 Running，Conductor 设 assignedRole=Architect | 4.5 |
| 7. Inspector handoff 边界 | 仅允许诊断性内容，禁止实现指令 | 3.5 |
| 补充 1 | handoff 增加 handoffIndex 索引 | 4.4 |
| 补充 2 | raise_issue 增加 severity 字段 + Conductor 响应矩阵 | 4.5 |
| 补充 3 | request_spec_change 增加 affectedCriteria | 4.6 |
| 补充 4 | test_failure_loop 定量判定规则 | 4.5 |
| 补充 5 | diffSummary 格式约束 | 7.4 |
