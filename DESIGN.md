# SoloMap 设计理念

## 概述

SoloMap 是一套面向独立开发者的 AI Agent 任务追踪系统。它的核心命题是：**如何让 AI Agent 的执行过程变得可追踪、可复核、可交接、可复盘**。

在实际使用 AI Agent 编码时，开发者常遇到四个痛点：

1. **上下文丢失**：一个 Agent 会话做完的事，切换到另一个 Agent 或新会话后就无法追溯。
2. **完成标准模糊**：Agent 声称"做完了"，但缺乏可验证的证据。
3. **决策不透明**：Agent 为什么选了方案 A 而不是方案 B，下一个接手的 Agent 无从得知。
4. **流程不可控**：多个 Agent 并行推进时，缺乏统一的任务状态视图。

SDD 实践的观察印证了这些痛点的根源：**「AI 是每次对话都零记忆的新员工」**——传统软工文档是可选品（人会去看），AI 时代是必选品，规则的物化密度从可选变为必选。这是 SoloMap 方法论的存在论依据（转引自 `docs/research/2026-08-16-dsh-sdd-practices-investigation.md` §4.5）。

SoloMap 用四个相互协作的组件解决这些问题：

- **主 MCP Server**：将文件系统变为可查询、可写入的任务数据层，同时提供 stdio 和 HTTP 两种接入方式。
- **前端看板**：以可视化方式呈现所有任务的状态、证据和运行记录，支持多项目红绿灯仪表盘。
- **Skill 引导系统**：通过一组可灵活组合的 Skill，引导 Agent 在合适的时机执行合适的操作，形成从规划到复盘的安全闭环。
- **事件溯源引擎**：所有变更以追加写入的事件日志记录，提供变更历史查询和数据回溯能力。

四个组件通过 MCP 协议互通：Skill 通过 MCP 工具读写看板数据，前端看板通过 HTTP API 查询同一份数据，事件日志记录每一次变更，最终形成"Skill 驱动 → MCP 写入 → 事件记录 → 看板呈现"的完整链路。

### 适用场景

- 1-3 人的独立开发/小团队
- AI Agent 辅助编码的任务追踪
- 单仓库或少量仓库的项目管理
- 需要跨 Agent/会话保持上下文的场景

### 不适用场景

- 大型团队（>5人）协作 → 建议使用 Linear/Jira
- 跨组织项目管理 → 建议使用企业级 PM 工具
- 需要 RBAC 权限控制 → 当前版本无认证机制

---

## 架构总览

```mermaid
flowchart TB
    subgraph User["用户层"]
        UI["前端看板<br/>仪表盘 + 看板 + 卡片管理"]
        CLI["命令行工具<br/>init / summary / serve"]
    end

    subgraph Core["核心层"]
        MCP["主 MCP Server<br/>模块化架构 server/lib/"]
        State["状态机引擎<br/>8 状态 + 流转规则"]
        Store["文件存储层<br/>.solomap/ 目录"]
        Events["事件溯源引擎<br/>events.jsonl 追加日志"]
        Lock["并发锁<br/>进程内异步互斥"]
    end

    subgraph Agent["Agent 层"]
        Skills["Skill 引导系统<br/>10 个 Skill 灵活组合"]
    end

    UI -->|HTTP API| MCP
    CLI -->|直接调用| MCP
    Skills -->|MCP 协议 stdio| MCP
    MCP --> State
    MCP --> Lock
    Lock --> Store
    Lock --> Events
    MCP -->|SSE / HTTP| UI
```

SoloMap 的核心是 `server/lib/` 下的模块化 Node.js 代码。各模块职责单一，不依赖任何第三方 npm 包（仅使用 Node.js 内置模块），使其可以在任何安装了 Node.js 的环境中零配置运行。

### 模块化架构

```
server/
  lib/
    constants.js        常量定义（状态、类型、阈值）
    storage.js          文件存储层（读写 JSON、目录管理）
    event-store.js      事件溯源（追加日志、历史查询、SSE 缓冲）
    lock.js             并发控制（进程内异步互斥锁）
    state-machine.js    状态机（流转校验、超时检测）
    operations.js       业务操作（卡片 CRUD、证据、复核、决策）
    project-resolver.js 多项目解析（注册表、自动发现）
    mcp-tools.js        MCP 工具注册与分发
    http-server.js      HTTP + SSE 服务
    mcp-stdio.js        stdio MCP 服务
    cli.js              CLI 入口
  index.js              公开 API 聚合
  solomap-board-mcp.cjs 向后兼容入口
```

---

## 主 MCP Server 设计

### 模块化架构

主 MCP Server 通过 `cli.js` 的 `main()` 函数统一调度，根据命令行子命令分发到不同运行模式：

| 子命令 | 运行模式 | 用途 |
| --- | --- | --- |
| `init` | CLI 一次性命令 | 在目标项目中创建 `.solomap/` 目录结构 |
| `serve` | 常驻 HTTP 服务 | 同时提供 Web 看板页面和 REST API + SSE MCP |
| `mcp` | stdio 进程 | 通过标准输入/输出接入 MCP Client，供 Agent 读写看板 |
| `summary` | CLI 一次性命令 | 输出目标项目的看板统计摘要 |
| `register` | CLI 一次性命令 | 在多项目模式下注册新项目 |
| `dashboard` | CLI 一次性命令 | 输出多项目红绿灯仪表盘 |

### 状态机设计

SoloMap 定义了 8 种卡片状态，每种状态都有明确的进入条件和允许的流转路径：

```mermaid
stateDiagram-v2
    [*] --> Backlog
    Backlog --> Ready
    Backlog --> Cancelled
    Ready --> Running
    Ready --> Blocked
    Ready --> Cancelled
    Running --> NeedsEvidence
    Running --> Review
    Running --> Blocked
    NeedsEvidence --> Running
    NeedsEvidence --> Review
    NeedsEvidence --> Blocked
    Review --> Done
    Review --> Running
    Blocked --> Ready
    Blocked --> Backlog
    Blocked --> Cancelled
    Done --> [*]
    Cancelled --> [*]
```

**关键流转规则**：

- **Running 不能直接到 Done**：必须经过 Review，且最近一条复核结果为 pass 或 needs_user_confirmation。这是硬性约束，杜绝绕过复核的路径。
- **Backlog → Ready 需 Spec 门禁**：spec 文件必须存在，否则 MCP 拒绝流转。
- **Done 和 Cancelled 是终态**：一旦进入，不可逆。Done 代表"做完了"（有证据链），Cancelled 代表"决定不做了"（有取消原因）。
- **Cancelled 需要原因**：取消卡片必须提供 reason，记录在卡片的 `cancellationReason` 字段中。

**超时告警**：状态机内置超时检测，当卡片在 Running/NeedsEvidence/Review/Blocked 状态停留超过阈值时，健康状态降级为"橙色"。

### MCP 工具系统

MCP Server 暴露了 23 个工具，分为三类：

**查询类工具**（只读）：

| 工具名 | 用途 |
| --- | --- |
| `solomap.list_projects` | 列出所有已注册项目及其健康状态 |
| `solomap.get_dashboard` | 获取多项目红绿灯仪表盘 |
| `solomap.get_board` | 获取看板状态（支持按状态过滤和分页） |
| `solomap.get_card` | 获取单张卡片完整数据 |
| `solomap.get_next_card` | 推荐下一张应执行的卡片 |
| `solomap.check_completion` | 检查某张卡片的完成标准是否满足 |
| `solomap.get_events` | 获取事件历史（变更日志） |
| `solomap.list_decisions` | 获取某张卡片的所有决策记录 |

**写入类工具**：

| 工具名 | 用途 |
| --- | --- |
| `solomap.register_project` | 注册新项目到多项目注册表 |
| `solomap.create_card` | 创建新卡片 |
| `solomap.update_card` | 更新卡片属性 |
| `solomap.move_card` | 移动卡片到新状态 |
| `solomap.cancel_card` | 取消卡片（需提供原因） |
| `solomap.add_evidence` | 为卡片添加证据 |
| `solomap.record_run` | 记录一次 Agent 执行 |
| `solomap.close_card` | 关闭卡片（需完成检查通过） |
| `solomap.request_review` | 将卡片提交到复核状态 |
| `solomap.write_review_result` | 写入复核结果 |
| `solomap.generate_digest` | 生成卡片摘要 |
| `solomap.write_spec` | 写入 Spec 文档 |
| `solomap.read_spec` | 读取 Spec 文档 |
| `solomap.update_project_name` | 修改项目展示名 |
| `solomap.record_decision` | 记录一条决策 |

### 事件溯源

所有写入操作在更新 `board.json` 的同时，向 `.solomap/events.jsonl` 追加一条事件记录：

```jsonl
{"seq":1,"ts":"2026-06-15T10:00:00Z","type":"card.created","cardId":"card_aaa","payload":{"title":"..."},"agent":"architect-1"}
{"seq":2,"ts":"2026-06-15T10:01:00Z","type":"card.moved","cardId":"card_aaa","payload":{"from":"Backlog","to":"Ready"},"agent":"architect-1"}
```

事件日志提供以下能力：
- **变更审计**：谁在什么时间做了什么操作
- **历史查询**：通过 `solomap.get_events` 工具按卡片/类型/序号过滤
- **SSE 断线重连**：基于事件序号的缓冲区，客户端重连时补发缺失事件

### 并发控制

HTTP API 的写入操作通过进程内异步互斥锁（`AsyncMutex`）序列化，防止并发请求导致 board.json 的 last-write-wins 数据丢失。锁按项目目录隔离，不同项目的操作互不阻塞。

### 文件存储层

所有看板数据存储在目标项目的 `.solomap/` 目录下：

```
.solomap/
  board.json          核心数据：卡片列表与全部内嵌记录
  events.jsonl        事件日志：追加写入的变更记录
  runs/               Agent 执行记录（冗余副本）
  evidence/           完成证据（冗余副本）
  reviews/            复核结果（冗余副本）
  digests/            关闭摘要（冗余副本）
  specs/              Spec 文档（Markdown）
  snapshots/          定期快照（预留）
```

### 降级策略

**MCP Server 不可用时**：
- Agent 可直接读写 `.solomap/board.json`（绕过状态机校验，需人工复核）
- `board.json` 是纯 JSON，任何文本编辑器都能操作
- 恢复后可通过 `events.jsonl` 与 `board.json` 的一致性检查修复数据

**board.json 损坏时**：
- 从 `runs/` + `evidence/` + `reviews/` + `digests/` 的冗余副本重建
- 未来可增加 CLI 命令 `solomap rebuild` 自动化此过程

**Spec 文件丢失时**：
- 卡片不可从 Backlog 进入 Ready（Spec 门禁拦截）
- 需重新撰写 Spec 后才能继续推进

---

## 前端看板设计

### 双视图设计

前端看板是一个 React + Ant Design 单页应用，通过 HTTP API 与后端通信。它提供两种视图：

**仪表盘视图**：多项目总览页面，以红/橙/黄/绿四级健康状态展示每个项目：
- **红**：存在 Blocked 卡片
- **橙**：有超时卡片（Running/Review 等状态停留过久）
- **黄**：存在 NeedsEvidence 卡片
- **绿**：正常

**看板视图**：单项目的列式看板，8 列对应 8 种状态（Backlog → Ready → Running → NeedsEvidence → Review → Done → Blocked → Cancelled）。

### 卡片生命周期可视化

点击卡片打开详情侧栏，包含五个 Tab：
- **Spec**：规格说明文档的编辑与查看
- **证据**：完成证据列表
- **运行**：Agent 执行记录
- **复核**：复核结果列表
- **决策**：决策记录列表（记录方案选择的原因）

侧栏底部根据卡片当前状态动态显示操作按钮，包括状态流转、添加证据、记录运行、写入复核、完成检查、关闭卡片、取消卡片等。

---

## Skill 引导系统设计

### 设计理念：灵活可变，而非固定规则

SoloMap 定义了 10 个 Skill，覆盖从初始化到复盘的完整生命周期：

| Skill | 触发时机 | 核心职责 |
| --- | --- | --- |
| `solomap-kit-init` | 首次接入项目 | 创建 `.solomap/` 目录结构 |
| `solomap-kit-plan` | 拆解小范围需求 | 将单个需求拆解为 1-3 张卡片 |
| `solomap-kit-project-plan` | 规划完整项目 | 批量生成阶段化卡片 |
| `solomap-kit-spec` | 规划卡片细节 | 撰写 Spec 文档（Backlog→Ready 硬门禁） |
| `solomap-kit-next` | 寻找下一步任务 | 推荐下一张最应执行的卡片 |
| `solomap-kit-execute-card` | 执行单张卡片 | 按 Spec 执行、记录 run 和 evidence |
| `solomap-kit-main-loop` | 自动持续推进 | 循环：选卡→执行→校验→复核→关闭 |
| `solomap-kit-review-card` | 复核已完成任务 | 只读检查，写入复核结果 |
| `solomap-kit-close-card` | 关闭卡片 | 最终检查、关闭、生成 digest |
| `solomap-kit-reflect` | 复盘总结 | 分析完成/阻塞卡片，提炼经验 |

---

## 文档分层（每个事实有且只有一个家）

同类信息只允许有一个权威存放位置，写作时先查本表决定去向，避免同一事实多处抄写后漂移：

| 信息类型 | 权威位置 |
| --- | --- |
| bug / 失效分析 | `docs/postmortem/`（规划中，待拍板卡裁决） |
| 决策理由 | `docs/adr/` |
| 操作流程 | `skills/` |
| 架构契约 | `DESIGN.md` |
| 项目共识 | `docs/north-star.md` |
| 命名 | `docs/glossary.md` |
| 历史调研 | `docs/research/` |
| 同类卡参考手册 | `docs/reference-features/`（规划中，待拍板卡裁决） |
| 缺陷类别规则 | `docs/defensive-patterns.md`（卡 5 建立） |

---

## 质量保障体系

本项目的质量保障是**双层防线**架构：**对齐层**（北极星 / 术语表 / ADR / Spec / Skill / 完成标准软引导）负责在生成前收窄 AI 的输出方差，让 AI 大概率一次写对；**检查层**（状态机门禁 / 证据精确匹配 / AI 复核 / CI）负责在执行后拦截漏网，让偶尔写错的进不了主干。两层缺一不可：缺对齐层，检查层会被海量低级错误打爆；缺检查层，偶发跑偏直接污染主干。**检查层拦截的每一次失败都是对对齐层的一次投票**——打回原因应反哺对齐层契约。

### 三道门禁

**卡片创建门禁**：明确目标、有限范围、至少 2 条可验证完成标准。

**执行完成门禁**：有 run 记录、有 touched files、每条完成标准有对应证据（精确匹配，非子串匹配）。

**关闭门禁**：完成检查通过、复核结果为 pass（必须经过 Review 状态）、已生成 digest。digest 描述关闭时点的实际交付事实（现在时），不回写 Spec 的计划态措辞；digest 生成后不可变（归档即冻结），后续修订走新 DecisionRecord，不改写既有 digest。

### 闭环完成定义

一张卡片真正完成必须满足：状态为 Done、有 run 记录、每条标准有证据、完成检查通过、复核通过、已生成 digest。只有经过 Review → Done 路径才能到达终态，杜绝"口头完成"。

---

## 总结

SoloMap 的设计哲学概括为四个关键词：

**可追踪**：每一次 Agent 执行都有 run 记录和事件日志，每一个状态变更都经过状态机校验。

**可复核**：完成标准与证据之间的精确对应关系可被任何 Agent 或用户独立验证。

**可交接**：决策记录（DecisionRecord）保留了"为什么这样做"的上下文，事件日志保留了完整变更历史，新 Agent 接手时不会丢失关键信息。

**可复盘**：执行记录、复核意见、决策记录和 digest 摘要构成了完整的复盘素材。

通过模块化 MCP + 事件溯源 + 看板 + Skill 四层架构，SoloMap 让 AI Agent 的执行从"黑盒对话"变成了"透明流水线"，在保持 Agent 灵活性的同时，引入了工程化的质量保障机制。
