# Loop Engineering 方法论对标分析与 SoloMap 改进提案

> 版本：v1.1 | 日期：2026-06-18
>
> 状态：评审修订稿

---

## 一、文档导读

### 1.1 文档目的

本文档有三个目标：

1. **方法论科普**：让没有接触过 Loop Engineering 或 SoloMap 的读者，快速理解两套体系各自要解决什么问题、核心机制是什么。
2. **结构化对标**：从 Loop Engineering 提出的 6 个原语维度，逐一评估 SoloMap 的覆盖度，识别优势与差距。
3. **改进提案**：提出 5 项具体改进，每项明确到影响的文件和 MCP 工具级别，供团队评审后决定实施优先级。

### 1.2 核心术语表

| 术语 | 定义 |
|------|------|
| **SoloMap** | 面向独立开发者的 AI Agent 任务追踪系统，通过状态机、质量门禁和事件溯源让 Agent 执行可控可追溯 |
| **Loop Engineering** | 2026 年 6 月提出的方法论，主张"设计让 Agent 自己提示自己的系统"，而不是人类逐轮手动提示 |
| **MCP** | Model Context Protocol，模型上下文协议，Agent 与外部工具交互的标准协议 |
| **Skill** | 以 Markdown 编写的 Agent 指令手册，定义触发条件、执行步骤、安全约束，引导 Agent 在正确时机执行正确操作 |
| **状态机** | SoloMap 定义的 8 种卡片状态和合法流转规则，通过代码强制执行，非法流转直接抛错 |
| **Spec 门禁** | SoloMap 的硬约束：卡片从 Backlog 进入 Ready 时，MCP Server 校验 spec 文件是否存在，不存在则拒绝流转 |
| **Review 门禁** | SoloMap 的硬约束：卡片不能从 Running 直接到 Done，必须经过 Review 且最近一条复核为 pass |
| **Main-Loop** | SoloMap 的自动持续执行 Skill，循环选卡→执行→校验→复核→关闭，直到满足退出条件 |
| **Worktree** | Git 工作树，共享同一仓库历史但拥有独立工作目录的分支检出，用于并行开发互不干扰 |
| **Sub-agent** | 由主 Agent 派生的子 Agent，承担特定子任务（如代码审查），完成后将结果回传主 Agent |
| **事件溯源** | 所有写操作追加到不可变日志（events.jsonl），记录谁在什么时间做了什么，支持变更审计和历史回溯 |
| **QoderWake** | SoloMap 的多 Agent 角色适配方案，将单 Agent 循环拆解为 5 个专业角色（Conductor/Architect/Executor/Inspector/Closer） |

### 1.3 阅读建议

- **快速了解**：阅读第三节（结构化对比）的对比矩阵 + 第四节（改进提案）的方案摘要。
- **深入评审**：按顺序阅读全文。第二节的方法论概述可跳过已熟悉的部分。
- **实施参考**：第四节每项提案包含影响文件列表和数据结构设计，可直接用于开发估时。

---

## 二、两种方法论概述

### 2.1 SoloMap：面向独立开发者的 Agent 约束架构

#### 要解决的问题

在 AI Agent 辅助编码时，独立开发者面临四个痛点：

| 痛点 | 表现 |
|------|------|
| **上下文丢失** | 一个 Agent 会话做完的事，切换到另一个 Agent 或新会话后就无法追溯 |
| **完成标准模糊** | Agent 声称"做完了"，但缺乏可验证的证据 |
| **决策不透明** | Agent 选了方案 A 而不是方案 B，下一个接手的 Agent 无从得知原因 |
| **流程不可控** | 多个 Agent 并行推进时，缺乏统一的任务状态视图 |

#### 四层架构

SoloMap 用四个相互协作的组件解决这些问题：

```
用户层
├── 前端看板（React + Ant Design）
│   ├── 看板视图：8 列 Kanban，每列对应一种状态
│   └── 仪表盘视图：多项目红/橙/黄/绿健康状态
├── CLI 工具（init / serve / summary / dashboard）
│
核心层
├── 主 MCP Server（Node.js，零第三方依赖）
│   ├── 28 个 MCP 工具（10 个读、18 个写）
│   ├── 8 状态机 + 合法流转规则
│   ├── 并发锁（进程内异步互斥）
│   └── 四种接入方式：CLI / HTTP REST / SSE MCP / stdio MCP
├── 事件溯源引擎（events.jsonl 追加日志）
│
Agent 层
└── Skill 引导系统（10 个 Skill，覆盖全生命周期）
```

所有数据存储在目标项目的 `.solomap/` 目录下（纯文件系统，无数据库依赖）：

```
.solomap/
  board.json          # 核心数据：卡片列表与全部内嵌记录
  events.jsonl        # 事件日志：追加写入的变更记录
  specs/              # Spec 文档（Markdown），Backlog→Ready 的硬门禁
  runs/               # Agent 执行记录（冗余副本）
  evidence/           # 完成证据（冗余副本）
  reviews/            # 复核结果（冗余副本）
  digests/            # 关闭摘要（冗余副本）
  handoffs/           # 角色交接文档（QoderWake）
  issues/             # 升级问题记录（QoderWake）
  spec-changes/       # Spec 变更申请（QoderWake）
```

#### 8 状态机与 3 道门禁

卡片的生命周期由严格的状态机管控：

```mermaid
stateDiagram-v2
    [*] --> Backlog
    Backlog --> Ready : 需通过 Spec 门禁
    Backlog --> Cancelled : 需提供原因
    Ready --> Running
    Ready --> Blocked
    Ready --> Cancelled
    Running --> NeedsEvidence
    Running --> Review
    Running --> Blocked
    NeedsEvidence --> Running
    NeedsEvidence --> Review
    NeedsEvidence --> Blocked
    Review --> Done : 需通过 Review 门禁
    Review --> Running : revise 返工
    Blocked --> Ready
    Blocked --> Backlog
    Blocked --> Cancelled
    Done --> [*]
    Cancelled --> [*]
```

**三道硬门禁**（代码级强制，非 prompt 建议）：

| 门禁 | 规则 | 执行位置 |
|------|------|----------|
| **Spec 门禁** | Backlog → Ready 时，`.solomap/specs/<cardId>.md` 必须存在 | `operations.js` moveCard |
| **Review 门禁** | 关闭卡片时，最近一条 review 必须为 `pass` 或 `needs_user_confirmation` | `operations.js` closeCard |
| **Evidence 门禁** | 关闭卡片时，每条 completionCriteria 必须有对应的 evidence 记录 | `operations.js` checkCompletion |

这三道门禁的关键特征是**物理强制** — 不是 Skill 里的文字建议，而是 MCP Server 在代码层面直接 throw error。Agent 无法绕过。

#### 10 个 Skill 全生命周期

| Skill | 生命周期阶段 | 核心职责 |
|-------|-------------|----------|
| `solomap-kit-init` | 项目引导 | 创建 `.solomap/` 目录，验证 MCP 可用 |
| `solomap-kit-plan` | 需求拆解 | 将单个需求拆解为 1-3 张卡片 |
| `solomap-kit-project-plan` | 项目规划 | 批量生成阶段化卡片（10+ 张），含依赖关系 |
| `solomap-kit-spec` | 规格编写 | 撰写 Spec 文档（Backlog→Ready 硬门禁） |
| `solomap-kit-next` | 任务推荐 | 按优先级推荐下一张应执行的卡片 |
| `solomap-kit-execute-card` | 单卡执行 | 按 Spec 编码、记录 run 和 evidence |
| `solomap-kit-main-loop` | 自动循环 | 循环：选卡→执行→校验→复核→关闭→再选 |
| `solomap-kit-review-card` | 独立复核 | 只读检查证据和代码，写入复核结果 |
| `solomap-kit-close-card` | 卡片关闭 | 最终完成检查、关闭、生成 digest |
| `solomap-kit-reflect` | 复盘总结 | 分析完成/阻塞卡片，提炼经验，生成改进卡片 |

每个 Skill 不是可选建议，而是**标准作业程序（SOP）** — 定义了前置条件、MCP 工具调用序列、安全约束和退出条件。

#### Main-Loop：当前的自动执行机制

`solomap-kit-main-loop` 是 SoloMap 当前的"循环"实现，13 步流程：

```
1. get_next_card → 取下一张卡
2. 无卡或依赖未满足 → 退出
3. 检查 spec → 缺失则触发 solomap-kit-spec 撰写
4. move_card → Running
5. 按 spec + agentPrompt 执行真实交付
6. 整理文档
7. record_run → 写入运行记录
8. add_evidence → 为每条完成标准补证据
9. check_completion → 不通过则进 NeedsEvidence 补完
10. move_card → Review
11. write_review_result → 复核
12. pass → close_card + generate_digest
    revise → 回到步骤 5
    needs_user_confirmation → 退出等用户
13. 回到步骤 1
```

退出条件（任一满足即停）：无卡可执行、依赖未满足、进入 Blocked、连续失败 ≥ 2 次、达到用户设定上限、安全闸门触发。

#### QoderWake 多 Agent 角色体系

QoderWake 将 Main-Loop 的单 Agent 流程拆解为 5 个专业角色：

| 角色 | 模型 | 调用频率/卡 | 核心职责 |
|------|------|------------|----------|
| **Conductor** | Haiku（轻量） | 4-6 次 | 状态路由、编排控制、健康监测、raise_issue 响应 |
| **Architect** | Opus（强力） | 1 次 | 读 Spec → 分析代码库 → 输出实施计划和技术决策 |
| **Executor** | Opus | 1-2 次 | 按计划编码、运行测试、收集证据、上报阻塞 |
| **Inspector** | Opus | 1 次 | 基于 diff 审查代码、校验证据、写复核结果 |
| **Closer** | Haiku | 1 次 | 跑 checklist、关闭卡片、生成摘要 |

关键设计原则：

- **角色无状态**：任何 Agent 实例可随时替换，上下文全部通过持久层（board.json + handoffs）传递
- **权限物理隔离**：28×5 权限矩阵，Inspector 不能改代码、Executor 不能写 review、Conductor 不能关闭卡片
- **高低模型搭配**：关键路径（编码/审查）用 Opus，调度/收尾用 Haiku，成本降低 62%
- **write_review_result 不改状态**：Inspector 只写记录，后续状态迁移由 Conductor 执行，保证职责分离

#### 设计哲学总结

SoloMap 的核心理念用四个关键词概括：

- **可追踪**：每次 Agent 执行都有 run 记录和事件日志
- **可复核**：完成标准与证据之间的精确对应关系可被独立验证
- **可交接**：决策记录保留"为什么这样做"，handoff 文档保留过程上下文
- **可复盘**：run + review + decisions + digest 构成完整复盘素材

---

### 2.2 Loop Engineering：Agent 循环的 5+1 原语

#### 背景

Loop Engineering 是 2026 年 6 月由 Peter Steinberger 等人提出的方法论。其核心主张是：

> "You shouldn't be prompting coding agents anymore. You should be designing loops that prompt your agents."
>
> — Peter Steinberger

简单说：**从"人给 Agent 写 prompt"转变为"设计一个系统替你给 Agent 写 prompt"**。

过去两年，使用 Agent 的方式是：你写一个 prompt → 读返回 → 写下一个 prompt。Agent 是工具，你全程手持。Loop Engineering 认为这个阶段结束了。现在你设计一个小系统：发现工作 → 分派 → 检查 → 记录 → 决定下一步，让这个系统代替你去提示 Agent。

#### 6 个原语

Loop Engineering 定义了构建有效 Agent 循环所需的 5+1 个基本构件：

**原语 1：Automations（自动化心跳）**

自动化是让 Loop 成为真正循环的关键 — 没有心跳就只是一次性运行。

三个层次：

| 层次 | 机制 | 行为 |
|------|------|------|
| **Cron** | 定时任务 | 每天/每小时/每周自动运行，扫描 CI 失败、Issue 变化、新 Commit，发现的工作进入 Triage 收件箱 |
| **Loop** | 带间隔的循环 | 每 N 分钟重新运行同一个 prompt，check-in 式巡检 |
| **Goal** | 目标驱动循环 | "所有 test/auth 测试通过且 lint 干净"→ Agent 持续工作直到条件满足，由独立模型判断是否完成 |

Cron 和 Loop 是**时间驱动**的，Goal 是**条件驱动**的。Codex 有 Automations tab + Triage inbox，Claude Code 有 /loop + /goal + hooks + GitHub Actions。

**原语 2：Worktrees（并行隔离）**

两个 Agent 同时写同一个文件 = 两个工程师改同一行代码没商量。Git worktree 解决这个问题：独立的工作目录、独立的分支、共享仓库历史。一个 Agent 的修改物理上不可能碰到另一个 Agent 的检出。

Codex 内建 worktree 支持，每个线程独立工作目录。Claude Code 通过 `git worktree`、`--worktree` 标志或 subagent 的 `isolation: worktree` 选项实现。

**原语 3：Skills（项目知识编码）**

Skill 是让 Agent 不再每次从零重新理解你的项目的关键。格式是一个文件夹 + SKILL.md，包含指令和元数据。Agent 在任务匹配 Skill 描述时自动调用。

Loop Engineering 强调：**一个好的 Skill 描述比聪明的描述更重要** — 因为 Agent 靠描述匹配触发，模糊的描述导致错误匹配或遗漏。Skill 把你的项目 intent 固化在代码之外，让 Agent 不再用"自信的猜测"填充意图空白。

**原语 4：Plugins / Connectors（外部系统集成）**

一个只能看文件系统的 Loop 是一个很小的 Loop。Connector（基于 MCP 协议）让 Agent 能读 Issue tracker、查数据库、调 staging API、往 Slack 发消息。

关键区别：连接后 Agent 不只是"告诉你它会怎么做"，而是**直接做** — 开 PR、关联 Linear ticket、CI 绿了自动发通知。Loop 的自动化程度取决于 Connector 的覆盖范围。

**原语 5：Sub-agents（制造者/检查者分离）**

Loop 中最有用的结构性设计：**写代码的 Agent 和检查代码的 Agent 必须是不同的**。写代码的模型对自己的作业太客气了。一个不同指令甚至不同模型的第二 Agent 能抓住第一个 Agent 自圆其说的错误。

Codex 在 `.codex/agents/` 定义子 Agent（TOML 格式，含名称、描述、指令、可选模型和推理力度）。Claude Code 在 `.claude/agents/` 定义，支持 agent teams。常见分工：一个探索、一个实现、一个按 Spec 验证。

**原语 6：State / Memory（持久跨会话状态）**

第六个不在"五件事"列表里，但不可或缺：**一个 Markdown 文件、一个 Linear board，任何活在单次对话之外、记录"做了什么"和"下一步做什么"的东西**。

Loop Engineering 引用长时运行 Agent 的核心技巧：模型在两次运行之间会忘掉一切，所以记忆必须在磁盘上，不在上下文里。Agent 会忘，仓库不会。

#### 一个完整 Loop 的样子

文章给出了一个典型 Loop 的组合方式：

1. **每天早上**一个自动化运行，调用一个 Triage Skill 扫描昨天的 CI 失败、开放 Issue、最近 Commit
2. 扫描结果写入 Markdown 文件或 Linear board（State）
3. 对每个值得做的发现，打开一个独立 **Worktree**
4. 派一个 **Sub-agent** 起草修复方案
5. 派第二个 **Sub-agent** 按项目 **Skills** 和已有测试审查方案
6. **Connectors** 让 Loop 自动开 PR、更新 Ticket
7. 处理不了的进入 Triage 收件箱等人工处理
8. State 文件记住什么试过了、什么通过了、什么还开着
9. 第二天早上循环从昨天停下的地方继续

设计者只设计了一次这个系统。每天的执行不需要人类写任何 prompt。

#### Loop Engineering 的自我警示

文章同时指出 Loop 不解决的三个问题：

1. **验证仍然是你的事**：Loop 无人值守运行 = Loop 无人值守犯错。拆分 verifier sub-agent 让"完成"有意义，但"完成"仍然是 claim 不是 proof。
2. **理解会腐烂**：Loop 越快交付你没写的代码，你的理解与代码之间的差距就越大（comprehension debt）。
3. **舒适的姿态是危险的**：当 Loop 自己跑得很好，很容易停止思考、只接受它给的结果（cognitive surrender）。

> "Two people can build the exact same loop and get completely opposite results. One uses it to move faster on work they understand deeply. The other uses it to avoid understanding the work at all. The loop doesn't know the difference."

---

## 三、结构化对比

### 3.1 六维对比矩阵

| Loop Engineering 原语 | SoloMap 对应能力 | 覆盖度 | 差距分析 |
|----------------------|-----------------|--------|----------|
| **Automations**（心跳调度） | `main-loop` Skill（条件驱动循环）；QoderWake Conductor（事件驱动调度） | **部分覆盖** | 有 Goal 级（执行到完成/阻塞），缺 Cron 级（定时自动发现新工作）和 Loop 级（周期巡检）。Main-loop 假设所有卡片已存在于看板上，不主动发现工作。 |
| **Worktrees**（并行隔离） | QoderWake Phase 3 规划（per-card 分支），Phase 2 强制单 Executor | **缺失** | 当前无 worktree 支持。Phase 2 串行执行，Phase 3（2027-01）才规划并行隔离。`recordRun` 已有 `baseCommit`/`headCommit`/`workingBranch` 字段，但 Skill 未使用。 |
| **Skills**（项目知识编码） | 10 个 Skill 覆盖全生命周期，每个含前置条件、MCP 工具序列、安全约束、退出条件 | **工程化实现更完整** | SoloMap 的 Skill 不只是"知识"，而是**协议** — 定义了精确的工具调用序列和硬性安全约束。在当前目标场景下约束密度高于原始框架描述。但两者层次不同：Loop 提出的是方法论原语，SoloMap 提供的是具体工程实现。 |
| **Plugins / Connectors**（外部集成） | MCP Server 本身是 connector；28 个 MCP 工具提供集成层；QoderWake 推荐外部 MCP 服务器 | **部分覆盖** | SoloMap 的 MCP 工具全部面向内部状态操作（读写 board.json）。不能主动操作外部系统（开 PR、发通知、触发 CI）。Loop 是闭环执行者，SoloMap 是详尽记录者。 |
| **Sub-agents**（制造者/检查者分离） | QoderWake 5 角色体系（Conductor/Architect/Executor/Inspector/Closer），28×5 权限矩阵 | **工程化实现更严谨** | QoderWake 的角色设计在权限隔离上比 Loop Engineering 描述的 sub-agent 模式更具体：权限在 MCP 协议边界内代码级隔离（而非仅 prompt 约束），角色完全无状态，高低模型混搭降成本 62%。但需注意：这种隔离仅在 SoloMap MCP 协议边界内有效（见 3.5 节讨论）。 |
| **State / Memory**（持久状态） | board.json + events.jsonl + specs/ + runs/ + evidence/ + reviews/ + digests/ + handoffs/ + decisions/ | **结构化程度更高** | SoloMap 的持久化在结构化和可审计性上显著强于通用 Markdown 记忆：追加式 JSONL 事件溯源、多层冗余存储、证据-标准精确匹配、完整决策链条。但更高的记录密度不自动等于更高的产出质量（见 3.5 节讨论）。 |

> **关于对比维度的说明**：Loop Engineering 是描述性框架（命名方法论原语），SoloMap 是规定性架构（提供具体实现）。两者的抽象层次不同，"覆盖度"衡量的是 SoloMap 在该原语方向上的工程化实现程度，而非方法论优劣。

### 3.2 核心哲学差异

两种方法论的根本差异不在于技术实现，而在于对 Agent 自主性的态度：

| 维度 | Loop Engineering | SoloMap |
|------|-----------------|---------|
| **核心隐喻** | 循环（Loop）— 自动发现、分派、检查、记录、决定下一步 | 管道（Pipeline）— 透明的、有门禁的工程化流水线 |
| **设计目标** | 让你不再是那个给 Agent 写 prompt 的人 | 让 Agent 的执行从"黑盒对话"变成"透明流水线" |
| **关注重心** | 效率和自主性 — 怎样让更多工作自动流转 | 质量和可控性 — 怎样确保每一步可验证、可回溯 |
| **对"完成"的定义** | Agent 说完成了 + verifier sub-agent 没反对 | 每条完成标准有精确对应的证据 + 独立 review pass + digest 生成 |
| **约束方式** | Prompt 级（Skill 指令、sub-agent 角色描述） | 协议级（状态机硬约束 + MCP Server 代码抛错） |
| **对人类的期望** | 设计 Loop，然后走开（但文章警告：不要真走开） | 设计门禁，然后审阅（门禁保证你审阅的内容是有意义的） |

**一句话总结**：Loop Engineering 解决的是"怎样让 Agent 自己跑起来"，SoloMap 解决的是"Agent 跑起来之后怎么保证它没有在胡说八道"。

### 3.3 SoloMap 的独特优势

**1. 质量门禁在 MCP 协议边界内是代码级强制的**

SoloMap 的三道门禁（Spec/Review/Evidence）在 MCP Server 的代码中用 `throw new Error()` 强制执行。Agent 通过 MCP 协议交互时，不能通过"忽略指令"或"重新解读规则"绕过。

具体实现（`server/lib/operations.js`）：

```javascript
// Spec 门禁：moveCard() 第 78-88 行
if (card.status === 'Backlog' && targetStatus === 'Ready' && !opts.skipSpecGate) {
  const specFile = path.join(boardPath(projectDir), 'specs', `${cardId}.md`);
  if (!fs.existsSync(specFile)) {
    throw new Error(`Spec 文件不存在: ${specFile}`);
  }
}

// Review 门禁：closeCard() 第 299-312 行
const lastReview = card.reviews[card.reviews.length - 1];
if (!lastReview || !['pass', 'needs_user_confirmation'].includes(lastReview.result)) {
  throw new Error('最近一条复核结果不是 pass');
}
```

**边界说明**：这些约束仅在 Agent 通过 SoloMap MCP 协议操作时生效。Agent 仍然可以通过宿主环境直接修改文件系统（如绕过 `write_spec` 手动创建 spec 文件），或通过其他 MCP connector 执行未受 SoloMap 管控的操作。完整的安全边界需要 SoloMap 协议约束 + 宿主环境权限治理 + 人工审阅三者配合。

**2. 决策可追溯性**

SoloMap 的 `decisions[]` 记录了"为什么选方案 A 而不是 B"，`handoffs/` 记录了角色间的 context 传递。这解决了 Loop Engineering 文章自己承认的 "comprehension debt" 问题 — 你知道代码改了，但你不知道为什么这么改。

**3. 角色权限在 MCP 协议边界内隔离**

QoderWake 的 28×5 权限矩阵在 MCP Server 层面通过 `isWriteTool()` 判断和角色白名单实现。Inspector 通过 MCP 协议无法调用 `add_evidence`，Executor 通过 MCP 协议无法调用 `write_review_result`。这提供了比纯 prompt 约束更可靠的职责分离 — 但需要注意，这种隔离是**权限独立**，不等于**认知独立**（Inspector 和 Executor 可能使用相同模型、读取相同证据源，见 3.5 节讨论）。

**4. 可视化看板**

SoloMap 提供了 8 列 Kanban + 多项目健康度仪表盘（红/橙/黄/绿）。人类可以直观看到：哪些卡在跑、哪些卡堵了、哪些卡等审阅。这是 Loop Engineering 没有讨论的维度 — Loop 的状态在 Markdown 文件或 Linear board 里，不在一个专为 Agent 工作流设计的可视化界面里。

### 3.4 SoloMap 当前的差距

**1. 无自动发现机制**

Loop 会自动扫描 CI 失败、Issue 变化、Commit 记录，主动发现待做的工作。SoloMap 的 main-loop 只执行已有卡片 — 需要人类手动创建 Card 才会有工作。`get_next_card()` 从 Ready/Backlog 中选优先级最高的卡片，但不会自己发现"应该创建一张新卡片"。

**2. 无并行隔离**

Loop + Worktree 可以同时跑多个 Agent 处理不同卡片。SoloMap Phase 2 强制单 Executor，Phase 3 才规划并行。这限制了吞吐量。但对 solo developer 来说，review 带宽是瓶颈 — 并行跑再多也审不过来。文章也承认："your review bandwidth decides how many you can actually run"。

**3. 无外部系统闭环操作**

Loop 可以 "open the PR, link the Linear ticket and ping the channel once CI is green by itself"。SoloMap 只记录发生了什么，不主动去做什么。它是记录者，不是执行者。

**4. 小任务流程过重**

修复一个 typo 也要走完整的 create card → write spec → move to Ready → move to Running → record run → add evidence → check completion → request review → write review result → close card → generate digest 流程。这 12 步对于 5 分钟的修复来说是过度工程化。

**5. 主循环缺乏全局视野**

当前 `getNextCard()` 的实现（`operations.js` 第 349-361 行）仅做简单的优先级排序，不检查 `dependencies` 数组。main-loop Skill 文本提到了依赖检查，但服务端 API 没有实现。这意味着 main-loop 可能选中一张依赖未满足的卡片，到执行时才发现做不了。

### 3.5 核心反思：可审计性 ≠ 真实质量

> 引入的每一道门禁、每一层记录、每一次状态跃迁，究竟是在提高真实质量，还是只是在提高"被记录的质量感"？

这是本文档必须诚实面对的问题。

#### 三个概念的区分

| 概念 | 含义 | SoloMap 的保障程度 |
|------|------|-------------------|
| **完成声明的结构化** | Agent 的"做完了"被拆解为可枚举的检查项 | **强** — completionCriteria + evidence 精确匹配 |
| **过程的可审计性** | 谁在什么时间做了什么决定，可以被追溯 | **强** — events.jsonl + decisions + handoffs |
| **产出的真实质量** | 代码是否正确、安全、可维护、符合用户真实需求 | **有限** — 取决于门禁的验证深度（见下文） |

SoloMap 的门禁体系显著提升了前两项，但**不自动保证第三项**。

#### 门禁能做什么，不能做什么

**Spec 门禁能做什么**：确保 Agent 不会在没有任何规划的情况下开始编码。
**Spec 门禁不能做什么**：确保 Spec 本身是正确的、完整的、没有遗漏边界条件的。一个模糊的 Spec 通过门禁后，Agent 按照模糊的 Spec 产出模糊的代码，整个过程被完美地记录下来 — 但产出仍然是低质量的。

**Evidence 门禁能做什么**：确保每条完成标准有对应的证据记录。
**Evidence 门禁不能做什么**：确保证据本身是充分的、有效的。`checkCompletion` 做的是**精确字符串匹配**（`ev.criterion === criterion || ev.description === criterion`），它验证的是"有证据存在"，不是"证据足以证明完成"。一条 evidence 写着 "测试通过"，`checkCompletion` 就会 pass — 但它不验证测试是否真的跑了、覆盖率是否足够、测试用例是否有意义。

**Review 门禁能做什么**：确保有一个独立角色审阅了代码和证据。
**Review 门禁不能做什么**：确保 Review 是高质量的。Review 的有效性取决于 Inspector 的能力和独立性。如果 Inspector 和 Executor 使用同一个模型、读取同一份证据、在同一个 prompt 框架下运行，那么 Review 可能只是形式独立，而非认知独立。

#### Review 独立性的四个层级

| 层级 | 含义 | SoloMap 当前覆盖 |
|------|------|-----------------|
| **权限独立** | Inspector 不能修改代码和添加证据 | 是（MCP 权限矩阵） |
| **模型独立** | Inspector 和 Executor 使用不同模型 | 可选（QoderWake 推荐都用 Opus，可配置不同） |
| **证据来源独立** | Inspector 不只读 Executor 提交的 evidence，还独立验证 | 部分（Inspector 可以自己跑测试看 diff，但实际取决于 Skill 指令的严格程度） |
| **成功标准独立** | Inspector 不只对照 completionCriteria 打勾，还判断实际效果 | 弱（当前 `check_completion` 是字符串匹配，Inspector 需要自己超越这个标准） |

当前 SoloMap 在权限独立上做得最好，在成功标准独立上做得最弱。这意味着：**SoloMap 能防止 Executor 给自己打 pass，但不能防止 Inspector 基于相同的表面证据做出一个同样浅薄的 pass。**

#### 这对 SoloMap 意味着什么

SoloMap 的门禁体系应该被理解为**质量的必要条件，而非充分条件**：

- 没有 Spec → 质量一定差（盲目编码）→ Spec 门禁有价值
- 有 Spec → 质量不一定好（Spec 可能有问题）→ Spec 门禁不够

- 没有 Review → 质量风险高（自己审自己）→ Review 门禁有价值
- 有 Review → 质量不一定好（Review 可能流于形式）→ Review 门禁不够

- 没有 Evidence → 完成声明不可验证 → Evidence 门禁有价值
- 有 Evidence → 完成不一定真实（Evidence 可能浅薄）→ Evidence 门禁不够

**SoloMap 的真正价值不是"保证质量"，而是"让低质量无处藏身"。** 门禁不能阻止 Agent 写出差的代码，但它让人类在审阅时有一个结构化的检查框架 — 你可以看到 Spec 写了什么、Evidence 覆盖了哪些标准、Inspector 的 comments 说了什么。如果这些内容空洞，你能看出来。没有门禁的情况下，你连"空洞"都看不出来，因为根本没有东西可看。

#### 改进方向

要让门禁从"保证过程完整"走向"提高真实质量"，需要在以下方向加深：

1. **Spec 质量检查**：在 Spec 门禁中增加结构化检查 — spec 文件不只是"存在"，还要包含必要的章节（验收标准、实现拆解、风险评估）
2. **Evidence 深度验证**：`checkCompletion` 从字符串匹配升级为 evidence 质量评估 — 如 `test_result` 类型的 evidence 应当包含可执行的测试命令和实际输出
3. **Inspector 验证协议强化**：在 `solomap-kit-review-card` Skill 中增加硬性检查项 — Inspector 必须独立运行测试、审查 diff、验证 evidence 中的命令是否可复现，而不只是读取 Executor 提交的总结
4. **引入 Review 有效性度量**：统计 Inspector pass 后实际出现的回归/缺陷比例，作为 Review 质量的反馈信号

> **底线立场**：SoloMap 选择"宁可有一个可能流于形式的门禁，也不要没有门禁"。门禁至少保证了过程可追溯，让人类有东西可审。但我们不应把"可审计性"等同于"质量保证"，更不应因为门禁的存在而放松对产出的实际审阅。

---

## 四、改进提案

### 4.1 P0：依赖感知执行计划

**优先级**：最高 | **工作量**：中等 | **影响**：高

#### 问题

当前 `getNextCard()` 的实现：

```javascript
// operations.js 第 349-361 行
function getNextCard(projectDir) {
  const board = loadBoard(projectDir);
  const priorityRank = { urgent: 0, high: 1, medium: 2, low: 3 };
  // 1. 优先 Ready
  const ready = board.cards
    .filter(c => c.status === 'Ready')
    .sort((a, b) => (priorityRank[a.priority] || 3) - (priorityRank[b.priority] || 3));
  if (ready.length) return { card: ready[0], reason: '优先级最高的 Ready 卡片' };
  // 2. 回退 Backlog
  const backlog = board.cards
    .filter(c => c.status === 'Backlog')
    .sort((a, b) => (priorityRank[a.priority] || 3) - (priorityRank[b.priority] || 3));
  if (backlog.length) return { card: backlog[0], reason: '无 Ready 卡片，回退到优先级最高的 Backlog' };
  return { card: null, reason: '没有可推进的卡片' };
}
```

三个缺陷：
1. **不检查依赖**：可能推荐一张 `dependencies` 中有未完成卡片的 card
2. **不做拓扑排序**：多张同优先级 Ready 卡片之间，不考虑谁应该先做（谁是别人的前置）
3. **无全局规划**：main-loop 每轮只看"下一张"，不知道总共有多少张可执行、有多少张缺 spec、整体路线图是什么样

#### 方案

**改进 1：依赖感知的 getNextCard**

在现有 `getNextCard()` 中增加依赖检查 — 跳过 `dependencies` 中有非 Done 卡片的 card：

```javascript
function getNextCard(projectDir) {
  const board = loadBoard(projectDir);
  const doneIds = new Set(board.cards.filter(c => c.status === 'Done').map(c => c.id));

  function depsReady(card) {
    if (!card.dependencies || card.dependencies.length === 0) return true;
    return card.dependencies.every(depId => doneIds.has(depId));
  }

  const ready = board.cards
    .filter(c => c.status === 'Ready' && depsReady(c))
    .sort(byPriorityThenDeps);  // 优先级内按拓扑排序

  if (ready.length) return { card: ready[0], reason: '...' };
  // ... Backlog 同理
}
```

**改进 2：新增 `solomap.get_execution_plan` MCP 工具**

返回依赖拓扑排序后的完整执行计划：

```javascript
function getExecutionPlan(projectDir) {
  const board = loadBoard(projectDir);
  const doneIds = new Set(board.cards.filter(c => c.status === 'Done').map(c => c.id));

  const executable = [];    // 依赖已满足，可以执行
  const blocked = [];       // 依赖未满足，暂时不可执行
  const needsSpec = [];     // 在 Backlog 且缺少 spec
  const inProgress = [];    // 正在进行中（Running/NeedsEvidence/Review）

  for (const card of board.cards) {
    if (['Done', 'Cancelled'].includes(card.status)) continue;
    if (['Running', 'NeedsEvidence', 'Review'].includes(card.status)) {
      inProgress.push(card);
      continue;
    }
    if (card.status === 'Blocked') {
      blocked.push({ card, reason: 'status_blocked' });
      continue;
    }
    if (!depsReady(card, doneIds)) {
      blocked.push({ card, reason: 'dependency_unmet', pendingDeps: getMissingDeps(card, doneIds) });
      continue;
    }
    if (card.status === 'Backlog' && !specExists(projectDir, card.id)) {
      needsSpec.push(card);
      continue;
    }
    executable.push(card);
  }

  // 拓扑排序 executable
  const sorted = topologicalSort(executable);

  return {
    totalCards: board.cards.length,
    executable: sorted,        // 按依赖拓扑排序的可执行卡片
    needsSpec,                 // 缺 spec 的卡片列表
    blocked,                   // 阻塞的卡片及原因
    inProgress,                // 进行中的卡片
    doneCount: doneIds.size,
    suggestedBatchSize: sorted.length,
    estimatedPhases: countPhases(sorted),  // 按依赖层级估算的批次数
  };
}
```

**改进 3：main-loop 增加"规划扫描阶段"**

在 `solomap-kit-main-loop/SKILL.md` 的主循环之前增加启动阶段：

```
## 启动阶段（新增）

在进入主循环之前，执行一次全局规划扫描：

1. 调用 `solomap.get_execution_plan({ project })` 获取全局视图
2. 向用户报告：
   - 共 N 张可执行卡片，M 张缺 spec，K 张因依赖阻塞
   - 建议执行顺序（拓扑排序结果）
   - 预估批次数（按依赖层级）
3. 如果存在缺 spec 的卡片：
   - 提示用户是否要先批量补写 spec
   - 或跳过这些卡片，只执行已有 spec 的
4. 用户确认后进入主循环
```

#### 影响文件

| 文件 | 改动 |
|------|------|
| `server/lib/operations.js` | 增强 `getNextCard()` 依赖检查；新增 `getExecutionPlan()` |
| `server/lib/mcp-tools.js` | 注册 `solomap.get_execution_plan` 工具 |
| `skills/solomap-kit-main-loop/SKILL.md` | 增加"启动阶段"规划扫描 |
| `skills/solomap-kit-next/SKILL.md` | 在推荐时展示依赖状态 |

---

### 4.2 P1：轻量模式 — 小任务的门禁降级

**优先级**：高 | **工作量**：中等 | **影响**：高

#### 问题

修复一个 README typo 也要：创建卡片 → 写 spec → move Ready → move Running → record run → add evidence × N → check completion → request review → write review result → close card → generate digest。12 步，对 5 分钟的修复来说是巨大的阻力。

这导致两个后果：
1. 小任务不走 SoloMap（绕过系统，失去追踪）
2. 用户因流程负担放弃使用 SoloMap

#### 方案

新增卡片属性 `mode`，两种取值：

| 方面 | `standard`（默认） | `lightweight` |
|------|-------------------|---------------|
| Spec 门禁 | 硬性必须 | 可选（跳过时写入 soft warning 事件） |
| 最少 completionCriteria | 2 条 | 1 条 |
| Review 门禁 | 必须经过 Review + pass | 若 `checkCompletion` 通过且仅 1 条标准 → 自动标记 auto_pass |
| Evidence 匹配 | `criterion` 精确匹配 | `criterion` 精确匹配或 `description` 包含 criterion 子串 |
| 可用类型 | 所有类型 | 仅 `chore`、`docs`、`bug` |
| 可用优先级 | 所有优先级 | 仅 `low`、`medium` |

**安全护栏**：

轻量模式的准入不仅依赖卡片类型和优先级，还应基于**工程风险属性**：

| 准入条件 | 规则 | 理由 |
|----------|------|------|
| 卡片类型 | 仅 `chore`、`docs`、`bug` | feature/infra 影响范围大 |
| 优先级 | 仅 `low`、`medium` | 高优先级任务值得走完整门禁 |
| 变更半径 | 预计修改 ≤ 3 个文件 | 跨模块修改不适合简化流程 |
| 可逆性 | 变更可通过 git revert 回退 | 不可逆操作必须走完整 review |
| 外部副作用 | 不涉及外部系统/生产数据/付费资源 | 有副作用的操作需要完整门禁 |

- 卡片可以从 `lightweight` 升级为 `standard`（任何状态），但不能从 `standard` 降级（进入 Running 后锁定）
- 轻量模式的 auto_pass review 是**满足严格条件时的显式豁免**，不是默认行为 — review record 中标注 `reviewer: "auto_pass"`，事件日志记录 `review.auto_passed`，保持审计完整性
- 如果 `checkCompletion` 发现有 2 条以上标准或多个 evidence，自动升级为 standard 模式（说明任务比预期复杂）

#### 简化后的轻量卡片流程

```
创建卡片(mode=lightweight, type=chore, completionCriteria=["README typo 已修复"])
  → move_card(Ready)            // Spec 门禁跳过，写入 soft warning
  → move_card(Running)
  → 修复 typo
  → record_run(...)
  → add_evidence(criterion="README typo 已修复", type="file_change")
  → check_completion(...)       // pass: true
  → close_card(...)             // auto_pass review, 直接关闭
  → generate_digest(...)
```

从 12 步缩减为 **7 步**，且其中 record_run + add_evidence + check_completion 可以在 Skill 中设计为一个原子操作。

#### 影响文件

| 文件 | 改动 |
|------|------|
| `server/lib/constants.js` | 新增 `CARD_MODES = ['standard', 'lightweight']` |
| `server/lib/operations.js` | `createCard` 接受 `mode` 参数（默认 `standard`，校验类型和优先级约束）；`moveCard` Spec 门禁支持 `lightweight` 跳过；`closeCard` 支持 `lightweight` 的 auto_pass |
| `server/lib/mcp-tools.js` | `create_card` schema 增加 `mode` 属性 |
| `skills/solomap-kit-plan/SKILL.md` | 增加轻量模式使用指南 |
| `skills/solomap-kit-main-loop/SKILL.md` | 自动识别轻量候选 |

---

### 4.3 P2：自动发现层 — 人工门控的工作发现

**优先级**：中 | **工作量**：中等 | **影响**：中

#### 问题

SoloMap 的 main-loop 只执行已有卡片。它不会自己发现"仓库里有 15 个 TODO/FIXME 需要处理"、"上次 CI 跑挂了 3 个测试"、"有个依赖包有安全漏洞"。

Loop Engineering 的 Automations 原语解决这个问题 — 定期扫描仓库状态，主动发现工作。但完全自动创建卡片并执行会脱离掌控，加速代码腐化。

#### 方案：发现 ≠ 创建

借鉴 Loop Engineering 的自动发现能力，但加上 SoloMap 风格的**人工门控**：

```
发现层（自动）         门控层（人工审阅）        执行层（已有流程）
                                              
Agent 扫描仓库 ───→ discoveries.json ───→ 人工审阅 ───→ create_card
  TODO/FIXME            pending_review        promote       → 正常的 SoloMap 流程
  失败测试              dismissed             或 dismiss
  lint 警告
  安全漏洞
  覆盖率缺口
```

**新增数据结构**：

```json
// .solomap/discoveries.json
{
  "discoveries": [
    {
      "id": "disc_abc123",
      "source": "todo_scan",
      "title": "TODO: 优化查询性能",
      "description": "src/api/users.ts:42 — TODO: 优化查询性能，当前是全表扫描",
      "location": { "file": "src/api/users.ts", "line": 42 },
      "severity": "medium",
      "status": "pending_review",
      "discoveredAt": "2026-06-18T10:00:00Z",
      "promotedToCardId": null
    }
  ]
}
```

**新增 MCP 工具**：

| 工具名 | 类型 | 用途 |
|--------|------|------|
| `solomap.list_discoveries` | 读 | 列出发现项（支持按 status/source 过滤） |
| `solomap.promote_discovery` | 写 | 将发现项转化为正式卡片（需人工确认） |
| `solomap.dismiss_discovery` | 写 | 标记发现项为已忽略（需原因） |

**新增 Skill**：

```markdown
# solomap-kit-discover

## 触发时机
- 用户说"扫描一下仓库"、"看看有什么待办"、"发现新任务"
- main-loop 启动阶段（可选，需用户开启）

## 扫描范围
1. TODO/FIXME/HACK 注释
2. 最近 N 天的测试失败
3. lint 警告和安全扫描结果
4. 覆盖率下降的文件
5. 过期的依赖包

## 关键约束
- 发现 ≠ 创建卡片。发现只写入 discoveries.json
- 转化为卡片必须经过 solomap.promote_discovery
- promote_discovery 内部调用 create_card，走正常的卡片创建流程
```

**与 main-loop 的集成**（可选，非默认）：

```
## 主循环结构（增强版）

### 可选：发现阶段
如果用户启用了自动发现（启动时确认）：
1. 调用 solomap-kit-discover 扫描仓库
2. 报告发现的新项目，请用户确认是否 promote
3. 用户 promote 的项目进入正常卡片流程

### 规划阶段（P0 新增）
...

### 主循环（现有）
...
```

#### 为什么不做全自动

Loop Engineering 的 Cron 自动化可以做到"扫描 → 创建卡片 → 分派 → 执行"全自动。但对独立开发者来说：

1. **Review 带宽有限**：一个人一天能审多少 PR？自动生成的卡片越多，审不过来的也越多
2. **噪音问题**：不是每个 TODO 都值得做一张卡片。自动化无法判断"这个 TODO 写了三年了其实已经不重要了"
3. **代码腐化**：Agent 自主发现 + 自主执行 = Agent 在没人监督的情况下改你的代码。改得越多，你理解的越少，代码腐化速度加倍

人工门控是刻意的设计选择，不是能力缺失。

#### 发现层噪音治理

自动发现最大的风险不是"发现不了东西"，而是"发现太多东西"。如果 discoveries.json 变成新的待办垃圾堆，用户会直接忽略它。

噪音治理机制：

| 机制 | 说明 |
|------|------|
| **Fingerprint 去重** | 每条发现项基于 `(source, file, line, content_hash)` 生成指纹，相同指纹不重复写入 |
| **冷却期** | 被 dismiss 的发现项在 30 天内不再重复出现（即使重新扫描也跳过） |
| **同源聚合** | 同一文件中的多个 TODO 聚合为一条发现项，显示计数而非逐条列出 |
| **扫描范围可配置** | 在 `.solomap/config.json` 中配置启用哪些扫描源、排除哪些目录/文件模式 |
| **自动归档** | `pending_review` 状态超过 60 天未处理的发现项自动移入 `archived` 状态 |

#### 影响文件

| 文件 | 改动 |
|------|------|
| 新建 `server/lib/discovery.js` | 发现项的增删改查操作 |
| `server/lib/constants.js` | 新增 `DISCOVERY_STATUSES`、`DISCOVERY_SOURCES` |
| `server/lib/mcp-tools.js` | 注册 3 个新工具 |
| 新建 `skills/solomap-kit-discover/SKILL.md` | 发现层 Skill |
| `skills/solomap-kit-main-loop/SKILL.md` | 可选的发现阶段集成 |

---

### 4.4 P3：Action 层 — 外部系统操作

**优先级**：中 | **工作量**：低 | **影响**：中

#### 问题

SoloMap 只记录发生了什么，不主动操作外部系统。Executor 修完 bug 后，SoloMap 知道 bug 修了（有 run + evidence），但不能自动开 PR 或通知 Slack。这意味着"最后一公里"仍然需要人工手动完成。

#### 方案：Action = 有约束的外部操作

**核心原则**：**Action 是 evidence 的生产者，不是状态的改变者。** Action 发生在 Running 阶段，其结果作为 evidence 进入质量门禁，不引入新的状态机状态。

**实现方式**：

1. **新增 evidence 类型**：在 `EVIDENCE_TYPES` 中追加 `action_result`

```javascript
const EVIDENCE_TYPES = [
  'file_change', 'test_result', 'command_output', 'manual', 'screenshot',
  'action_result'  // 新增
];
```

2. **Action 在 Spec 中声明**（在 Spec 模板的"设计与方案"章节）：

```markdown
## 3. 设计与方案

### 外部操作（Action）
- [ ] 创建 PR（target: main, title: "fix: 修复用户查询性能"）
- [ ] 通知 Slack #dev-channel（内容: "性能修复已提交 review"）
```

3. **Action 执行后记录为 evidence**：

```javascript
solomap.add_evidence({
  cardId: "card_xxx",
  type: "action_result",
  criterion: "创建 PR 并提交 review",
  description: "GitHub PR #42 已创建, target: main",
  data: "https://github.com/org/repo/pull/42"
})
```

4. **安全闸门**（复用现有机制）：
   - 涉及生产环境、付费资源、破坏性操作的 Action → 暂停请求用户确认
   - 确认后写入 `manual` evidence 记录授权
   - 这与 SoloMap 现有的安全约束完全一致，无需新增机制

**优势**：这个方案几乎不需要服务端代码改动 — 只加一个 evidence 类型常量。Action 的实际执行由 Agent 通过宿主环境的 MCP connector（GitHub MCP、Slack MCP 等）完成，SoloMap 只负责把结果纳入质量门禁的证据链。

#### 影响文件

| 文件 | 改动 |
|------|------|
| `server/lib/constants.js` | `EVIDENCE_TYPES` 追加 `'action_result'` |
| Spec 模板 | 增加"外部操作"章节说明 |
| `skills/solomap-kit-execute-card/SKILL.md` | 增加 Action 执行和 evidence 记录指引 |

---

### 4.5 P4：分支纪律

**优先级**：中 | **工作量**：低 | **影响**：中

#### 问题

当前 main-loop 执行多张卡片时，所有卡片在同一个分支上操作。上一张卡的未提交改动可能干扰下一张卡的执行。而且 Inspector 审查时无法清晰界定"这张卡的改动范围" — `baseCommit..headCommit` 的 diff 可能混入其他卡片的改动。

#### 方案（分层）

**Phase 1：分支纪律（本次实施，Skill 级别，不改服务端代码）**

在 `solomap-kit-execute-card/SKILL.md` 和 `solomap-kit-main-loop/SKILL.md` 中增加分支管理步骤：

```
### 分支管理（新增）

1. 执行前：
   - 确保当前在 main/master 分支
   - 创建卡片工作分支：`git checkout -b card/<cardId>`
   - 在 record_run 时记录 baseCommit 和 workingBranch

2. 执行后（关闭成功）：
   - 提交所有改动到 card/<cardId> 分支
   - 在 record_run 时记录 headCommit
   - 切回 main/master 分支
   - 合并 card/<cardId> 分支（或提示用户创建 PR）

3. 执行后（revise/blocked）：
   - 保留 card/<cardId> 分支
   - 下次 revise 时继续在同一分支上工作
```

**数据支撑**：`recordRun` 已经有 `baseCommit`、`headCommit`、`workingBranch` 字段（`operations.js` 第 218-222 行），只是当前 Skill 没有要求 Agent 使用它们。Phase 1 的改动纯粹是在 Skill 文本中加入分支操作步骤。

**Phase 2：Worktree 隔离（后续实施，需 Claude Code 集成）**

利用 Claude Code 的 `EnterWorktree` / `ExitWorktree` 工具，为每张卡片创建独立的 git worktree：

```
1. 执行前：
   - EnterWorktree(name="card-<cardId>")
   - 进入独立的文件系统工作区
2. 执行卡片
3. 执行后：
   - 提交改动
   - ExitWorktree(action="keep") 或 "remove"
```

这提供了真正的文件系统隔离 — 两张卡的改动物理上不可能互相干扰。但需要与 Claude Code 的 worktree 机制深度集成。

**Phase 3：并行执行（远期，依赖 QoderWake Phase 2+）**

多个 Executor 同时在不同 worktree 中执行不同卡片，Conductor 协调合并顺序。依赖分析确保有依赖关系的卡片不会并行执行。

#### 影响文件

| 文件 | 改动（Phase 1） |
|------|------------------|
| `skills/solomap-kit-execute-card/SKILL.md` | 增加分支管理步骤 |
| `skills/solomap-kit-main-loop/SKILL.md` | 增加卡片间的分支切换步骤 |

---

### 4.6 P5：审阅友好性增强 — 让人类看得清、查得快、追得到

**优先级**：高（与 P0 并列） | **工作量**：中 | **影响**：高

> SoloMap 的根本价值不是让 Agent 做得更好，而是让人类审阅时更方便、出问题时 Agent 回溯上下文更容易。如果审阅体验不好，门禁再完整也会变成橡皮图章。

#### 问题：当前审阅体验的 5 个痛点

| # | 痛点 | 表现 |
|---|------|------|
| 1 | **信息散落，审阅者要自己拼图** | Spec/Evidence/Runs/Reviews/Decisions 分散在 5 个 Tab，审阅者需要自己在它们之间跳转组装"这张卡到底做了什么" |
| 2 | **evidence 有无 ≠ evidence 可信** | `checkCompletion` 做字符串匹配，"有记录"就算覆盖。审阅者看到全绿容易放松警惕，但 evidence 质量可能很差 |
| 3 | **diff 不是一等公民** | `diffSummary` 是文字描述，不是代码 diff。审阅者最需要看的是具体改了什么代码，现在要自己跑 `git diff` |
| 4 | **计划偏离无告警** | Architect 写了改 3 个文件，Executor 实际改了 7 个。这种偏离不被主动标记 |
| 5 | **出问题时无法快速定位来源** | 3 天后发现 bug，想知道是哪张卡改了相关文件 — 没有"文件 → 卡片"的反向索引 |

#### 方案 1：审阅摘要视图（Review Brief）

**问题**：审阅者不应该被迫在 5 个 Tab 之间拼图。

**方案**：新增 `solomap.get_review_brief` MCP 工具 + 前端"审阅摘要"视图，为每张进入 Review 的卡片自动生成一页式审阅摘要：

```json
{
  "cardId": "card_xxx",
  "title": "实现用户认证",
  "brief": {
    "specSummary": "Spec 第 2 节验收标准的 3 句话摘要",
    "criteriaStatus": [
      {
        "criterion": "JWT 登录接口返回 token",
        "covered": true,
        "evidenceType": "test_result",
        "evidenceStrength": "strong",
        "evidencePreview": "npm test auth — 5/5 passed"
      },
      {
        "criterion": "Token 刷新在过期前自动触发",
        "covered": true,
        "evidenceType": "manual",
        "evidenceStrength": "weak",
        "evidencePreview": "手动验证通过"
      }
    ],
    "planDeviation": {
      "plannedFiles": ["src/api/auth.ts", "src/components/Login.tsx"],
      "actualFiles": ["src/api/auth.ts", "src/components/Login.tsx", "src/utils/token.ts", "src/middleware/auth.ts"],
      "extraFiles": ["src/utils/token.ts", "src/middleware/auth.ts"],
      "deviationLevel": "medium"
    },
    "diffStats": { "additions": 245, "deletions": 12, "filesChanged": 4 },
    "diffCommand": "git diff abc1234..def5678",
    "risks": ["Token 刷新证据为 manual 类型，未包含自动化测试"],
    "decisions": [{ "question": "JWT vs Session?", "decision": "JWT", "reason": "..." }],
    "reviewSuggestions": [
      "建议重点审阅 src/middleware/auth.ts — 计划外新增文件",
      "Token 刷新标准的证据为 manual 类型，建议要求补充 test_result 证据"
    ]
  }
}
```

**核心设计**：

- **Evidence 强度评估**：根据 evidence 类型自动标记强度 — `test_result`（有可执行命令和输出）= strong，`command_output`（有输出但无断言）= medium，`manual`（纯文字声明）= weak，`screenshot` = medium
- **计划偏离检测**：对比 `agentPrompt` 中列出的文件和 `runs[].touchedFiles` 的实际文件，标记计划外的新增/遗漏
- **风险自动标记**：evidence 强度为 weak 的标准、计划偏离度 > 30%、diffStats 超大但 evidence 很少 — 这些模式自动标记为风险项
- **审阅建议**：基于风险项自动生成 1-3 条具体的审阅建议，告诉审阅者"重点看什么"

**对审阅者的价值**：打开审阅摘要，10 秒内就能看出：哪些标准的证据弱、Agent 是否偏离了计划、具体该重点审查哪些文件。不需要自己在 5 个 Tab 之间拼凑信息。

#### 方案 2：文件-卡片反向索引（File Impact Index）

**问题**：3 天后发现 `src/api/auth.ts` 有 bug，想知道是哪张卡改的 — 目前要遍历所有卡片的 runs 查 touchedFiles。

**方案**：新增 `solomap.get_file_history` MCP 工具，维护文件到卡片的反向索引：

```json
// solomap.get_file_history({ file: "src/api/auth.ts" })
{
  "file": "src/api/auth.ts",
  "touchedBy": [
    {
      "cardId": "card_abc",
      "title": "实现用户认证",
      "status": "Done",
      "runId": "run_123",
      "baseCommit": "abc1234",
      "headCommit": "def5678",
      "touchedAt": "2026-06-15T11:30:00Z"
    },
    {
      "cardId": "card_def",
      "title": "添加权限中间件",
      "status": "Running",
      "runId": "run_456",
      "baseCommit": "def5678",
      "headCommit": "ghi9012",
      "touchedAt": "2026-06-17T09:00:00Z"
    }
  ]
}
```

**实现**：不需要额外的索引文件。在 `get_file_history` 被调用时，遍历 `board.json` 中所有卡片的 `runs[].touchedFiles`，找到包含目标文件的卡片。对于当前的数据规模（独立开发者，几十到几百张卡片），这种实时遍历完全够用。

**对回溯上下文的价值**：

- **人类排查**："这个文件出了问题" → 立刻知道哪几张卡改过它、每次改了什么、当时的 Spec 和决策是什么
- **Agent 回溯**：新 Agent 接手修 bug 时，先查 file history，读到上一张卡的 Spec + decisions + handoff，不需要重新理解整个仓库

#### 方案 3：Evidence 质量信号

**问题**：`checkCompletion` 只验证"有 evidence 存在"，不验证 evidence 质量。

**方案**：在 `checkCompletion` 的返回值中增加**质量信号**，不改变 pass/fail 判定逻辑（避免破坏现有流程），但给审阅者额外的判断依据：

```javascript
function checkCompletion(projectDir, cardId) {
  // ... 现有逻辑不变 ...
  
  // 新增：质量信号
  const qualitySignals = [];
  
  for (const detail of details) {
    if (detail.covered) {
      const ev = detail.matchedEvidence;
      // 信号 1：evidence 类型偏弱
      if (ev.type === 'manual' && !ev.data) {
        qualitySignals.push({
          criterion: detail.criterion,
          signal: 'weak_evidence',
          message: `标准"${detail.criterion}"的证据为 manual 类型且无附加数据，建议补充可验证的证据`
        });
      }
      // 信号 2：evidence 描述过短
      if (ev.description && ev.description.length < 20) {
        qualitySignals.push({
          criterion: detail.criterion,
          signal: 'brief_evidence',
          message: `标准"${detail.criterion}"的证据描述过短（${ev.description.length}字），可能不够具体`
        });
      }
    }
  }
  
  // 信号 3：run 与 evidence 的比例异常
  if (card.runs.length > 0 && card.evidence.length < card.completionCriteria.length) {
    qualitySignals.push({
      signal: 'low_evidence_ratio',
      message: `${card.runs.length} 次执行但仅 ${card.evidence.length} 条证据（${card.completionCriteria.length} 条标准），证据密度偏低`
    });
  }
  
  return {
    cardId, total, satisfied, missing, hasRun, pass, details,
    qualitySignals  // 新增
  };
}
```

**关键原则**：质量信号是**advisory（建议性的）**，不是**mandatory（强制性的）**。它不改变 pass/fail 判定，但在前端和审阅摘要中以黄色警告展示，提醒审阅者"这些地方值得多看一眼"。

#### 方案 4：变更热区视图（Change Heatmap）

**问题**：多张卡片改同一个文件时，审阅者不知道有冲突风险。

**方案**：在 `get_execution_plan`（P0 新增）的返回值中，增加一个**文件热区**分析：

```json
{
  "fileHeatmap": [
    {
      "file": "src/api/auth.ts",
      "recentCards": ["card_abc", "card_def"],
      "heatLevel": "hot",
      "warning": "该文件在最近 2 张卡片中被修改，当前卡 card_ghi 也计划修改它"
    }
  ]
}
```

这让审阅者和 Agent 都能看到："这个文件最近被频繁修改，审阅时要特别注意前后卡片之间的一致性"。

#### 影响文件汇总

| 文件 | 改动 |
|------|------|
| `server/lib/operations.js` | 新增 `getReviewBrief()`、`getFileHistory()`；增强 `checkCompletion()` 返回质量信号；增强 `getExecutionPlan()` 返回文件热区 |
| `server/lib/mcp-tools.js` | 注册 `solomap.get_review_brief`、`solomap.get_file_history` |
| `skills/solomap-kit-review-card/SKILL.md` | 审阅流程增加：先看 review brief → 重点审查风险项 → 写 review result |
| 前端 `CardDetailDrawer.tsx` | 增加"审阅摘要"视图（可作为第六个 Tab 或替代当前 Review Tab 的默认展示） |

---

## 五、不采纳的部分及原因

### 5.1 全自动定时心跳

Loop Engineering 提倡 Cron 式自动化 — 每天早上自动扫描仓库，发现工作，创建卡片，分派执行。

**不采纳的理由**：

1. **Review 带宽是瓶颈**：独立开发者一天能认真审阅多少个 Agent 产出的 PR？自动发现 + 自动执行 = 产出大量等待审阅的工作。审不过来就积压，积压就失控。
2. **加速代码腐化**：定时发现 + 自动执行 = Agent 在没人监督的情况下持续改你的代码。你不理解的代码越多，维护越难。Loop Engineering 文章自己也警告了这一点（"comprehension debt"）。
3. **噪音大于信号**：自动扫描发现的 TODO/FIXME/lint warning 大多数不值得立刻处理。全自动创建卡片会淹没真正重要的工作。

**替代方案**：P2 的人工门控发现层 — Agent 可以帮你扫描和整理，但创建卡片的决定权在你手中。

### 5.2 无约束的自主发现执行

Loop Engineering 的 `/goal` 模式允许 Agent 自己设定子目标并执行直到达成。

**不采纳的理由**：

SoloMap 的核心价值主张是**质量门禁**。如果 Agent 可以自己发现工作、自己创建卡片、自己执行、自己 review — 那门禁形同虚设。

SoloMap 的 main-loop 已经有类似 `/goal` 的能力（执行到全部完成或阻塞），但关键区别是：**卡片是预先规划和人工审批的，不是 Agent 自己发明的**。这是刻意的设计选择。

### 5.3 通用记忆替代事件溯源

Loop Engineering 的 State/Memory 原语建议用 Markdown 文件或 Linear board 记录状态。

**不采纳的理由**：

SoloMap 的事件溯源（追加式 JSONL，带序列号、时间戳、agent 归属）在以下方面远优于通用记忆：

- **不可变性**：事件一旦写入就不可修改，提供了完整的审计链
- **结构化查询**：可以按卡片 ID、事件类型、序列号过滤，而不是全文搜索 Markdown
- **SSE 支持**：基于事件序号的缓冲区，支持前端实时推送和断线重连
- **因果追溯**：从任何一张卡片的当前状态，可以完整追溯所有操作历史

用通用记忆替代事件溯源是一种降级，不是改进。

---

## 六、实施路线图

### 6.1 优先级矩阵

| 优先级 | 改进项 | 工作量 | 影响 | 理由 |
|--------|--------|--------|------|------|
| **P0** | 依赖感知执行计划 | 中 | 高 | 用户明确的首要诉求；依赖检查是正确性修复，执行计划是体验提升 |
| **P5** | 审阅友好性增强 | 中 | 高 | SoloMap 的核心价值 — 让人类审阅更方便、出问题时回溯更容易 |
| **P1** | 轻量模式 | 中 | 高 | 解决小任务的流程阻力，直接影响日常使用意愿 |
| **P2** | 自动发现层 | 中 | 中 | 借鉴 Loop Engineering 最有价值的理念，但需要前后端改动 |
| **P3** | Action 层 | 低 | 中 | 几乎不改代码（只加一个常量），效果取决于宿主 MCP 生态 |
| **P4** | 分支纪律 | 低 | 中 | 纯 Skill 文本改动，零服务端代码，为后续 Worktree 隔离奠基 |

### 6.2 实施建议

**Sprint 1（1 周）— P0 + P5 基础：依赖感知执行计划 + 审阅摘要**
- 增强 `getNextCard()` 依赖检查
- 新增 `getExecutionPlan()` 函数和 MCP 工具
- 新增 `getReviewBrief()` 和 `getFileHistory()`
- 增强 `checkCompletion()` 返回质量信号
- 更新 main-loop 和 review-card Skill
- 验证：创建有依赖关系的卡片确认排序正确；审阅摘要正确生成风险提示

**Sprint 2（1 周）— P1 + P3：轻量模式 + Action 层**
- 新增 `CARD_MODES` 常量，`createCard` 接受 mode 参数
- `moveCard` 和 `closeCard` 实现 lightweight 分支逻辑
- `EVIDENCE_TYPES` 追加 `action_result`
- 更新相关 Skill 文档
- 验证：创建 lightweight 卡片走简化流程；创建 action_result evidence

**Sprint 3（2 周）— P2：发现层**
- 新建 `discovery.js` 模块
- 注册 3 个新 MCP 工具
- 创建 `solomap-kit-discover` Skill
- 前端增加 Discoveries 面板
- 验证：扫描仓库生成发现项，promote 为卡片

**Sprint 4（1 周）— P4：分支纪律**
- 更新 execute-card 和 main-loop Skill 增加分支管理步骤
- 验证：main-loop 执行多张卡片时每张在独立分支
- 注：此阶段实现的是分支规范化，非真正 Worktree 文件系统隔离（后续 Phase 2）

### 6.3 风险评估

| 风险 | 影响 | 缓解措施 |
|------|------|----------|
| 轻量模式被滥用 | 跳过质量门禁导致低质量代码 | 基于工程风险属性准入（变更半径/可逆性/外部副作用），非仅 type/priority；超出预期复杂度自动升级 |
| 发现层产生大量噪音 | 用户被无关发现项淹没 | 发现 ≠ 创建卡片；dismiss 需原因；fingerprint 去重 + 冷却期 + 同源聚合 + 60 天自动归档 |
| 主循环复杂度增加 | 规划扫描阶段引入额外步骤 | `getNextCard` 保持简单（兼容现有调用方）；全局规划用独立的 `get_execution_plan` |
| 分支纪律依赖 Agent 自觉 | Agent 可能忘记切分支 | Skill 文本明确要求；未来可在 record_run 时校验 workingBranch 是否符合 `card/<cardId>` 格式 |
| 拓扑排序在循环依赖时失败 | 无法确定执行顺序 | 检测循环依赖时报错，提示用户修正依赖关系 |

---

## 七、结论

### 互补，而非竞争

Loop Engineering 和 SoloMap 不是同一层面的东西：

- **Loop Engineering** 是一套**描述性框架** — 它命名了已经出现在高效 Agent 工作流中的模式（心跳、隔离、知识、集成、分工、记忆），但不规定具体实现。
- **SoloMap** 是一套**规定性架构** — 它定义了具体的状态机、门禁、工具、Skill，并在代码层面强制执行。

两者的关系是：**SoloMap 可以成为 Loop 内部那个确保质量的骨架。** Loop 解决"怎样让工作自动流转"，SoloMap 解决"流转过程中怎样让人类看得清楚"。

### SoloMap 的价值定位（修正）

通过本次对标分析和评审讨论，SoloMap 的价值定位从"保证 Agent 做得更好"修正为更准确的表述：

> **SoloMap 不保证 Agent 做得好，但保证人类能看清 Agent 做得怎么样。**

具体而言：

1. **降低人类审阅成本**：门禁和证据链不是为了替代人类审阅，而是为了让人类审阅时有结构化的检查框架。审阅摘要、质量信号、风险标记，让审阅者 10 秒内知道该重点看什么。
2. **降低上下文回溯成本**：事件溯源、决策记录、handoff 文档不是为了证明"做对了"，而是为了在出问题时让人类和 Agent 都能快速定位"哪里出了问题、当时为什么这么做"。文件反向索引让回溯从"遍历全部卡片"变成"一次查询"。
3. **让低质量无处藏身**：门禁不能阻止 Agent 写出差的代码，但它让差的代码变得可见 — 证据空洞你看得出来，计划偏离会被标记，evidence 质量弱会有警告。

### 最有价值的改进

本文提出的 5 项改进中，**P0（依赖感知执行计划）** 的价值最高：

- 它让 main-loop 从"给定工作后的逐张执行器"进化为"能看到全局、能规划顺序的智能执行器"
- 它不牺牲任何质量门禁（门禁仍然是硬性的），只是让 Agent 更聪明地选择先做什么
- 它的改动量适中（增强一个函数 + 新增一个工具 + 更新一个 Skill），风险可控

### 必须保持的清醒

SoloMap 的门禁体系让 Agent 的工作变得可追踪、可审计、可复查。但我们必须区分**过程规范**和**产出质量**：

- 门禁保证了"做事的方式是可审计的"，不保证"做出的东西是好的"
- 证据链保证了"有记录可查"，不保证"记录的内容经得起推敲"
- Review 门禁保证了"有人看过了"，不保证"看的人看出了问题"

SoloMap 的价值在于：**它让低质量工作变得可见**。没有门禁，低质量工作隐藏在黑盒对话中；有了门禁，低质量工作至少会暴露在结构化的检查框架下。但暴露 ≠ 解决 — 最终是否有人认真审阅、是否根据审阅结果改进，取决于使用 SoloMap 的人。

### 原则重申

无论吸收多少 Loop Engineering 的理念，SoloMap 的核心原则不变：

1. **Agent 的执行必须可追踪** — 每步都有记录
2. **完成标准必须可验证** — 证据和标准精确匹配
3. **质量门禁必须是代码级强制的** — 在 MCP 协议边界内通过代码抛错实现，而非仅靠 prompt 建议
4. **人类保持在环路中** — 设计门禁、审阅结果、做最终决定

> "Build the loop. But build it like someone who intends to stay the engineer, not just the person who presses go."
>
> — Loop Engineering 原文结语

SoloMap 的目标是通过过程约束、证据链和可追溯机制，让工程师在 Agent 自动化增强的情况下仍保持有效控制与责任承担。门禁不能替你写好代码，但它能确保你有足够的信息去判断代码是否够好。

---

## 附录

### 附录 A：SoloMap 状态机完整定义

```mermaid
stateDiagram-v2
    [*] --> Backlog
    Backlog --> Ready : Spec 门禁（spec 文件必须存在）
    Backlog --> Cancelled : 需提供取消原因
    Ready --> Running
    Ready --> Blocked
    Ready --> Cancelled
    Running --> NeedsEvidence
    Running --> Review : 通过 request_review（原子操作）
    Running --> Blocked
    NeedsEvidence --> Running
    NeedsEvidence --> Review : 通过 request_review（原子操作）
    NeedsEvidence --> Blocked
    Review --> Done : Review 门禁（最近 review 必须 pass）+ Evidence 门禁（所有标准有证据）
    Review --> Running : Inspector revise（由 Conductor 执行）
    Blocked --> Ready : 仅人工可操作
    Blocked --> Backlog : 仅人工可操作
    Blocked --> Cancelled : 需提供取消原因
    Done --> [*]
    Cancelled --> [*]
```

**合法状态流转表**：

| 当前状态 | 可流转到 |
|----------|---------|
| Backlog | Ready, Cancelled |
| Ready | Running, Blocked, Cancelled |
| Running | NeedsEvidence, Review, Blocked |
| NeedsEvidence | Running, Review, Blocked |
| Review | Done, Running |
| Blocked | Ready, Backlog, Cancelled |
| Done | （终态，无出口） |
| Cancelled | （终态，无出口） |

**超时告警阈值**：

| 状态 | 阈值 | 健康降级 |
|------|------|----------|
| Running | 24 小时 | 橙色 |
| NeedsEvidence | 12 小时 | 黄色 |
| Review | 8 小时 | 橙色 |
| Blocked | 48 小时 | 红色 |

### 附录 B：SoloMap 28 个 MCP 工具清单

#### 查询类工具（10 个）

| # | 工具名 | 说明 |
|---|--------|------|
| 1 | `solomap.list_projects` | 列出已注册项目及健康状态 |
| 2 | `solomap.get_dashboard` | 多项目红绿灯仪表盘 |
| 3 | `solomap.get_board` | 看板数据（支持状态过滤、分页、字段选择） |
| 4 | `solomap.get_card` | 单卡完整数据 |
| 5 | `solomap.get_next_card` | 推荐下一张执行卡片 |
| 6 | `solomap.check_completion` | 完成标准校验 |
| 7 | `solomap.get_events` | 事件历史（按卡片/类型/序号过滤） |
| 8 | `solomap.read_spec` | 读取 Spec 文档 |
| 9 | `solomap.list_decisions` | 获取卡片决策记录 |
| 10 | `solomap.read_handoff` | 读取交接文档（可按角色过滤） |

#### 写入类工具（18 个）

| # | 工具名 | 说明 |
|---|--------|------|
| 11 | `solomap.register_project` | 注册新项目 |
| 12 | `solomap.create_card` | 创建卡片（默认 Backlog） |
| 13 | `solomap.update_card` | 更新卡片属性 |
| 14 | `solomap.move_card` | 状态迁移（含门禁检查） |
| 15 | `solomap.cancel_card` | 取消卡片（需原因） |
| 16 | `solomap.write_spec` | 写入 Spec 文档 |
| 17 | `solomap.update_project_name` | 修改项目展示名 |
| 18 | `solomap.add_evidence` | 添加完成证据 |
| 19 | `solomap.record_run` | 记录执行（含 commit/diff） |
| 20 | `solomap.record_decision` | 记录技术决策 |
| 21 | `solomap.request_review` | 提交复核（原子操作 → Review） |
| 22 | `solomap.write_review_result` | 写入复核结果 |
| 23 | `solomap.close_card` | 关闭卡片 |
| 24 | `solomap.generate_digest` | 生成摘要快照 |
| 25 | `solomap.update_orchestration` | 更新编排元数据 |
| 26 | `solomap.write_handoff` | 写入角色交接文档 |
| 27 | `solomap.raise_issue` | 上报执行阻塞 |
| 28 | `solomap.request_spec_change` | 申请 Spec 变更 |

### 附录 C：Loop Engineering 原文核心论点摘要

**来源**：Loop Engineering, June 7, 2026

**核心主张**：
> "You shouldn't be prompting coding agents anymore. You should be designing loops that prompt your agents." — Peter Steinberger

**6 个原语**：
1. Automations — 发现和分诊的心跳调度
2. Worktrees — 并行不混乱的文件系统隔离
3. Skills — 把项目知识写在 Agent 外面，不再每次从零解释
4. Plugins / Connectors — 通过 MCP 连接你的实际工具
5. Sub-agents — 写代码的和查代码的必须是不同的 Agent
6. State — 活在对话之外、记录做了什么和下一步做什么的持久层

**自我警示**：
- 验证仍然是你的事（"done" is a claim, not a proof）
- 理解会腐烂（comprehension debt grows faster with smooth loops）
- 舒适是危险的（cognitive surrender — designing the loop to avoid thinking）

**与 SoloMap 的关系**：Loop Engineering 是描述性框架（命名已有模式），SoloMap 是规定性架构（定义并强制执行规则）。两者互补：Loop 让工作自动流转，SoloMap 确保流转过程中每一步都可验证。
