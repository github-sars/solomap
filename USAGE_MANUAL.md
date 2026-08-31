# SoloMap 使用手册

> 版本：v3.0 | 适用分支：feat_add_all

---

## 一、概述

SoloMap 是面向独立开发者的 AI Agent 任务追踪系统。通过状态机、质量门禁和事件溯源，让 Agent 的执行过程可控、可追溯、可复核。

### 核心特性

| 特性 | 说明 |
|------|------|
| **8 状态机** | Backlog → Ready → Running → Review → Done，含 NeedsEvidence/Blocked/Cancelled |
| **3 道硬门禁** | Spec 门禁、Review 门禁、Evidence 门禁（代码级强制，Agent 不可绕过） |
| **34 个 MCP 工具** | 10 个读 + 24 个写，覆盖卡片全生命周期 |
| **11 个 Skill** | 标准作业程序，从规划到执行到复盘 |
| **轻量模式** | 小任务简化流程（7 步代替 12 步） |
| **依赖感知** | 拓扑排序 + 依赖检查，防止执行未就绪的卡片 |
| **审阅摘要** | 一页式审阅视图，含证据强度、计划偏离、风险标记 |
| **自动发现** | 扫描仓库发现 TODO/FIXME 等潜在工作项 |
| **事件溯源** | 所有操作追加到不可变日志，支持完整审计 |

---

## 二、快速开始

### 2.1 安装与启动

```bash
# 克隆项目
git clone <repo-url> && cd solomap

# 安装依赖
npm install

# 启动 HTTP 服务（看板 + API + SSE）
cd server && node index.js serve --port 3000

# 或以 MCP stdio 模式启动（供 Claude Code / Cursor 使用）
cd server && node index.js stdio
```

### 2.2 MCP 配置

**Claude Code（推荐）**：在项目的 `.claude/settings.json` 中添加：

```json
{
  "mcpServers": {
    "solomap": {
      "command": "node",
      "args": ["/path/to/solomap/server/index.js", "stdio"],
      "cwd": "/your/project/dir"
    }
  }
}
```

**Cursor**：在 `.cursor/mcp.json` 中配置同样的 stdio 命令。

### 2.3 初始化项目

在目标项目中运行 Skill 或直接调用 MCP：

```
触发 solomap-kit-init
# 或
solomap.get_board({ "project": "/path/to/your/project" })
```

会在项目目录下创建 `.solomap/` 目录结构。

---

## 三、核心概念

### 3.1 卡片状态机

```
Backlog ──[Spec门禁]──→ Ready ──→ Running ──→ Review ──[Review门禁]──→ Done
   │                      │          │  ↑         │
   └──→ Cancelled         └──→ Blocked ←─┘        └──→ Running (revise)
                                   ↑
                           NeedsEvidence
```

| 状态 | 含义 | 超时阈值 |
|------|------|----------|
| **Backlog** | 待规划，需写 Spec 后进入 Ready | — |
| **Ready** | 已规划，可执行 | — |
| **Running** | 执行中 | 24 小时 |
| **NeedsEvidence** | 执行完但缺证据 | 12 小时 |
| **Review** | 等待复核 | 8 小时 |
| **Done** | 已完成（终态） | — |
| **Blocked** | 阻塞中 | 48 小时 |
| **Cancelled** | 已取消（终态） | — |

### 3.2 三道硬门禁

| 门禁 | 触发时机 | 规则 |
|------|----------|------|
| **Spec 门禁** | Backlog → Ready | `.solomap/specs/<cardId>.md` 必须存在（轻量模式可跳过） |
| **Review 门禁** | 关闭卡片 | 最近一条 review 必须为 `pass` 或 `needs_user_confirmation` |
| **Evidence 门禁** | 关闭卡片 | 每条 completionCriteria 必须有对应的 evidence 记录 |

### 3.3 卡片模式

| 属性 | standard（默认） | lightweight |
|------|-----------------|-------------|
| Spec 门禁 | 硬性必须 | 可选（跳过时记录 soft warning） |
| 最少完成标准 | 2 条 | 1 条 |
| Review 门禁 | 必须显式 review | 单条标准时可 auto_pass |
| 适用类型 | 所有 | 仅 chore、docs、bug |
| 适用优先级 | 所有 | 仅 low、medium |

**何时使用轻量模式**：修 typo、补注释、简单 bug 修复等 5 分钟内可完成的小任务。

### 3.4 证据类型

| 类型 | 强度 | 说明 |
|------|------|------|
| `test_result` | strong | 有可执行的测试命令和输出 |
| `command_output` | medium | 有命令输出但无断言 |
| `file_change` | medium | 文件修改记录 |
| `screenshot` | medium | 截图证据 |
| `action_result` | medium | 外部系统操作结果（PR、通知等） |
| `manual` | weak | 纯文字声明 |

---

## 四、完整工作流

### 4.1 标准流程（Standard Mode）

```
1. 创建卡片      solomap.create_card({ title, type, priority, completionCriteria })
2. 撰写 Spec     solomap.write_spec({ cardId, content })
3. 进入 Ready     solomap.move_card({ cardId, status: "Ready" })
4. 开始执行       solomap.move_card({ cardId, status: "Running" })
5. 执行真实交付   （修改代码、运行测试）
6. 记录运行       solomap.record_run({ cardId, touchedFiles, baseCommit, headCommit })
7. 添加证据       solomap.add_evidence({ cardId, type, criterion, description })
8. 完成检查       solomap.check_completion({ cardId })
9. 提交复核       solomap.request_review({ cardId })
10. 写入复核       solomap.write_review_result({ cardId, result: "pass" })
11. 关闭卡片       solomap.close_card({ cardId })
12. 生成摘要       solomap.generate_digest({ cardId })
```

### 4.2 轻量流程（Lightweight Mode）

```
1. 创建卡片      solomap.create_card({ title, type: "docs", mode: "lightweight",
                   completionCriteria: ["README typo 已修复"] })
2. 进入 Ready     solomap.move_card({ cardId, status: "Ready" })  ← Spec 门禁跳过
3. 开始执行       solomap.move_card({ cardId, status: "Running" })
4. 修复 + 记录    solomap.record_run(...) + solomap.add_evidence(...)
5. 关闭卡片       solomap.close_card({ cardId })  ← auto_pass review
6. 生成摘要       solomap.generate_digest({ cardId })
```

### 4.3 自动循环（Main Loop）

触发 `solomap-kit-main-loop` 或使用 MCP 工具：

```
1. 启动阶段：solomap.get_execution_plan() 获取全局视图
2. 向用户报告可执行/阻塞/缺Spec 卡片数量
3. 进入循环：get_next_card → execute → check → review → close → 下一张
4. 退出条件：无卡可执行 / 阻塞 / 达到上限 / 用户停止
```

---

## 五、34 个 MCP 工具详解

### 5.1 查询类工具（10 个）

| 工具 | 说明 |
|------|------|
| `solomap.list_projects` | 列出所有已注册项目及健康状态 |
| `solomap.get_dashboard` | 多项目红绿灯仪表盘 |
| `solomap.get_board` | 看板数据（支持状态过滤、分页、字段选择） |
| `solomap.get_card` | 获取单卡完整数据 |
| `solomap.get_next_card` | 推荐下一张可执行卡片（依赖感知 + 拓扑排序） |
| `solomap.check_completion` | 完成标准校验（含质量信号） |
| `solomap.get_events` | 事件历史（按卡片/类型/序号过滤） |
| `solomap.read_spec` | 读取 Spec 文档 |
| `solomap.list_decisions` | 获取卡片决策记录 |
| `solomap.read_handoff` | 读取交接文档 |

### 5.2 写入类工具（18 个）

| 工具 | 说明 |
|------|------|
| `solomap.register_project` | 注册新项目（多项目模式） |
| `solomap.create_card` | 创建卡片（支持 mode: standard/lightweight） |
| `solomap.update_card` | 更新卡片属性 |
| `solomap.move_card` | 状态迁移（含门禁检查） |
| `solomap.cancel_card` | 取消卡片（需原因） |
| `solomap.write_spec` | 写入 Spec 文档 |
| `solomap.update_project_name` | 修改项目展示名 |
| `solomap.add_evidence` | 添加证据（含 action_result 类型） |
| `solomap.record_run` | 记录执行（含 commit/diff/分支信息） |
| `solomap.record_decision` | 记录技术决策 |
| `solomap.request_review` | 提交到 Review 状态 |
| `solomap.write_review_result` | 写入复核结果 |
| `solomap.close_card` | 关闭卡片（轻量模式支持 auto_pass） |
| `solomap.generate_digest` | 生成摘要快照 |
| `solomap.update_orchestration` | 更新编排元数据 |
| `solomap.write_handoff` | 写入角色交接文档 |
| `solomap.raise_issue` | 上报执行阻塞 |
| `solomap.request_spec_change` | 申请 Spec 变更 |

### 5.3 规划与审阅工具（3 个）

| 工具 | 说明 |
|------|------|
| `solomap.get_execution_plan` | 获取依赖拓扑排序后的完整执行计划 + 文件热区分析 |
| `solomap.get_review_brief` | 获取一页式审阅摘要（证据强度 + 计划偏离 + 风险标记） |
| `solomap.get_file_history` | 查询某文件被哪些卡片修改过（反向索引） |

### 5.4 发现层工具（3 个）

| 工具 | 说明 |
|------|------|
| `solomap.list_discoveries` | 列出自动发现项（按状态/来源过滤） |
| `solomap.promote_discovery` | 将发现项转化为正式卡片 |
| `solomap.dismiss_discovery` | 标记发现项为已忽略（需原因） |

---

## 六、11 个 Skill 使用指南

| Skill | 触发词 | 核心职责 |
|-------|--------|----------|
| `solomap-kit-init` | "初始化项目" | 创建 `.solomap/` 目录，验证 MCP 可用 |
| `solomap-kit-plan` | "帮我规划一下" | 将单个需求拆解为 1-3 张卡片 |
| `solomap-kit-project-plan` | "规划整个项目" | 批量生成阶段化卡片（10+ 张） |
| `solomap-kit-spec` | "写 Spec" | 撰写 Spec 文档（Backlog→Ready 门禁） |
| `solomap-kit-next` | "下一步做什么" | 按优先级 + 依赖推荐下一张卡片 |
| `solomap-kit-execute-card` | "执行这张卡" | 分支管理 + 按 Spec 执行 + 记录证据 |
| `solomap-kit-main-loop` | "自动执行整个项目" | 全局规划扫描 + 循环执行到全部完成 |
| `solomap-kit-review-card` | "复核这张卡" | 审阅摘要 + 逐项检查 + 写入复核结果 |
| `solomap-kit-close-card` | "关闭卡片" | 最终检查、关闭、生成 digest |
| `solomap-kit-reflect` | "复盘总结" | 分析完成/阻塞卡片，提炼经验 |
| `solomap-kit-discover` | "扫描仓库" | 发现 TODO/FIXME/测试失败等潜在工作项 |

---

## 七、前端看板使用

### 7.1 访问方式

启动 HTTP 服务后，浏览器访问 `http://localhost:3000`。

### 7.2 看板视图

- **8 列 Kanban**：每列对应一种状态，卡片按优先级排列
- **卡片标签**：显示优先级、类型、模式（标准/轻量）、依赖数、证据数、Spec 状态
- **下一步推荐**：顶部横幅显示推荐执行的下一张卡片（依赖感知）

### 7.3 新建卡片

点击"新建卡片"按钮：
- 填写标题、描述、类型、优先级
- 选择模式（标准/轻量）
- 填写完成标准（标准模式至少 2 条，轻量模式至少 1 条）
- 填写依赖的卡片 ID（可选）

### 7.4 卡片详情

点击卡片打开详情抽屉：
- **顶部**：状态标签、模式标签（标准/轻量）、Spec 状态
- **Spec Tab**：编辑和保存 Spec 文档
- **证据 Tab**：查看和添加证据（支持 6 种类型含 action_result）
- **运行 Tab**：查看执行记录
- **复核 Tab**：查看复核历史和 auto_pass 记录
- **决策 Tab**：查看技术决策记录
- **操作按钮**：状态迁移、添加证据、记录运行、写入复核、完成检查、关闭/取消卡片

### 7.5 完成检查

点击"完成检查"会显示：
- 每条标准的覆盖状态
- **质量信号**（黄色警告）：弱证据、描述过短、证据密度偏低等

### 7.6 仪表盘

切换到"仪表盘"视图查看多项目健康度：红/橙/黄/绿四级状态。

---

## 八、执行计划与审阅摘要

### 8.1 执行计划（get_execution_plan）

在 main-loop 启动前或手动调用，返回全局视图：

```json
{
  "totalCards": 15,
  "doneCount": 5,
  "executable": [
    { "id": "card_xxx", "title": "...", "priority": "high", "mode": "standard" }
  ],
  "needsSpec": [
    { "id": "card_yyy", "title": "...", "priority": "medium" }
  ],
  "blocked": [
    { "id": "card_zzz", "reason": "dependency_unmet", "pendingDeps": ["card_xxx"] }
  ],
  "inProgress": [],
  "estimatedPhases": 3,
  "fileHeatmap": [
    { "file": "src/api.ts", "recentCards": ["card_a", "card_b"], "heatLevel": "warm" }
  ]
}
```

### 8.2 审阅摘要（get_review_brief）

为进入 Review 的卡片生成一页式审阅视图：

- **证据强度**：每条标准的证据类型和强度（strong/medium/weak）
- **计划偏离**：实际修改文件 vs 计划文件，标记计划外新增
- **风险项**：弱证据标准、高偏离度、质量信号
- **审阅建议**：自动生成 1-3 条具体的"重点看什么"建议
- **diff 命令**：直接给出 `git diff <base>..<head>` 命令

---

## 九、自动发现层

### 9.1 工作流程

```
Agent 扫描仓库 → discoveries.json → 人工审阅 → promote 或 dismiss
```

### 9.2 使用方式

```
# 1. 触发扫描
触发 solomap-kit-discover
# 或让 Agent 直接使用 grep 扫描 TODO/FIXME

# 2. 查看发现项
solomap.list_discoveries({ status: "pending_review" })

# 3. 转化为卡片
solomap.promote_discovery({ discoveryId: "disc_xxx", type: "bug", priority: "medium" })

# 4. 忽略不需要的
solomap.dismiss_discovery({ discoveryId: "disc_yyy", reason: "已过期，不再需要" })
```

### 9.3 噪音治理

| 机制 | 说明 |
|------|------|
| Fingerprint 去重 | 同一位置的同一发现不重复写入 |
| 30 天冷却期 | 被 dismiss 的发现项 30 天内不再出现 |
| 60 天自动归档 | 未处理的发现项自动归档 |

---

## 十、分支纪律

### 10.1 卡片级分支

每张卡片在独立分支上执行：

```bash
# 执行前
git checkout main
git checkout -b card/<cardId>

# 执行后（成功）
git add . && git commit -m "card/<cardId>: <title>"
git checkout main && git merge card/<cardId>

# 执行后（revise/blocked）
# 保留分支，下次继续
```

### 10.2 记录分支信息

```
solomap.record_run({
  cardId: "<id>",
  baseCommit: "<执行前 commit hash>",
  headCommit: "<执行后 commit hash>",
  workingBranch: "card/<cardId>"
})
```

---

## 十一、QoderWake 多 Agent 角色

| 角色 | 模型 | 核心职责 |
|------|------|----------|
| **Conductor** | Haiku | 状态路由、编排控制 |
| **Architect** | Opus | 读 Spec → 输出实施计划 |
| **Executor** | Opus | 按计划编码、收集证据 |
| **Inspector** | Opus | 代码审查、证据校验 |
| **Closer** | Haiku | 关闭卡片、生成摘要 |

28×5 权限矩阵确保角色间物理隔离：Inspector 不能改代码，Executor 不能写 review。

---

## 十二、数据存储

### 12.1 目录结构

```
.solomap/
  board.json           # 核心数据：所有卡片及内嵌记录
  board.json.bak       # 自动备份（每次写入前创建）
  events.jsonl         # 事件溯源日志（追加写入）
  discoveries.json     # 自动发现项
  specs/               # Spec 文档（Markdown）
  runs/                # 运行记录（JSON 冗余副本）
  evidence/            # 证据记录（JSON 冗余副本）
  reviews/             # 复核结果（JSON 冗余副本）
  digests/             # 关闭摘要
  handoffs/            # 角色交接文档
  issues/              # 升级问题记录
  spec-changes/        # Spec 变更申请
```

### 12.2 数据安全

- **原子写入**：board.json 先写 `.tmp` 再 `rename`，防止写入中断导致损坏
- **自动备份**：每次写入前创建 `.bak` 备份
- **加载校验**：读取时验证 board schema（cards 数组、projectName 字符串）
- **损坏恢复**：解析失败时尝试读取 `.bak` 备份
- **路径安全**：cardId 和所有 ID 参数经过 `safeId()` 校验，防止路径遍历

---

## 十三、安全特性

| 特性 | 说明 |
|------|------|
| **路径遍历防护** | `safeId()` 校验所有 ID 参数，拒绝含路径分隔符的输入 |
| **输入长度限制** | title 非空、description ≤ 10000 字、completionCriteria ≤ 50 条、touchedFiles ≤ 200 条 |
| **请求体大小限制** | HTTP API 限制 POST body ≤ 2MB |
| **文件名安全** | `safeFilename()` 过滤路径分隔符，防止写入任意位置 |
| **项目路径约束** | 多项目模式下验证路径包含 `.solomap` 目录，防止访问任意文件系统 |
| **SSE 写入锁** | SSE 消息通道使用 `withLock` 序列化写操作，防止并发数据竞争 |

---

## 十四、测试

```bash
# 运行测试
cd server && npm test

# 76 个测试，覆盖：
# - 状态机流转（13 个）
# - 核心操作（42 个）
# - 自动发现（12 个）
# - 安全校验（10 个）
```

---

## 十五、API 路由表

HTTP API 路由（`http://localhost:<port>/api/...`）：

| 路由 | MCP 工具 | 方法 |
|------|----------|------|
| `/api/projects` | `list_projects` | GET |
| `/api/dashboard` | `get_dashboard` | GET |
| `/api/board` | `get_board` | GET |
| `/api/card/get` | `get_card` | GET |
| `/api/next` | `get_next_card` | GET |
| `/api/check` | `check_completion` | GET |
| `/api/plan` | `get_execution_plan` | GET |
| `/api/card/create` | `create_card` | POST |
| `/api/card/update` | `update_card` | POST |
| `/api/card/move` | `move_card` | POST |
| `/api/card/cancel` | `cancel_card` | POST |
| `/api/card/evidence` | `add_evidence` | POST |
| `/api/card/run` | `record_run` | POST |
| `/api/card/close` | `close_card` | POST |
| `/api/card/review/request` | `request_review` | POST |
| `/api/card/review/write` | `write_review_result` | POST |
| `/api/card/review-brief` | `get_review_brief` | GET |
| `/api/card/digest` | `generate_digest` | POST |
| `/api/card/spec/write` | `write_spec` | POST |
| `/api/card/spec/read` | `read_spec` | GET |
| `/api/card/file-history` | `get_file_history` | GET |
| `/api/card/decision/record` | `record_decision` | POST |
| `/api/card/decision/list` | `list_decisions` | GET |
| `/api/events` | `get_events` | GET |
| `/api/card/orchestration` | `update_orchestration` | POST |
| `/api/card/handoff/write` | `write_handoff` | POST |
| `/api/card/handoff/read` | `read_handoff` | GET |
| `/api/card/issue/raise` | `raise_issue` | POST |
| `/api/card/spec-change` | `request_spec_change` | POST |
| `/api/discoveries` | `list_discoveries` | GET |
| `/api/discovery/promote` | `promote_discovery` | POST |
| `/api/discovery/dismiss` | `dismiss_discovery` | POST |
| `/api/project/rename` | `update_project_name` | POST |

---

## 十六、常见场景

### 场景 1：修复一个简单 bug

```
用户：帮我修复 README 中的 typo
Agent：
  1. solomap.create_card({ title: "修复 README typo", type: "docs", mode: "lightweight",
       priority: "low", completionCriteria: ["README typo 已修复"] })
  2. solomap.move_card({ cardId: "...", status: "Ready" })  ← Spec 跳过
  3. solomap.move_card({ cardId: "...", status: "Running" })
  4. 修改 README.md
  5. solomap.record_run({ cardId: "...", touchedFiles: ["README.md"], status: "success" })
  6. solomap.add_evidence({ cardId: "...", type: "file_change", criterion: "README typo 已修复" })
  7. solomap.close_card({ cardId: "..." })  ← auto_pass
```

### 场景 2：实现一个新功能

```
用户：添加用户登录功能
Agent：
  1. 触发 solomap-kit-plan → 拆解为 2-3 张卡片
  2. 对每张卡片触发 solomap-kit-spec → 撰写 Spec
  3. 触发 solomap-kit-main-loop → 自动循环执行
     - 启动阶段：get_execution_plan 获取全局视图
     - 每轮：创建分支 → 执行 → 记录 → 证据 → 检查 → 复核 → 关闭
     - 复核时：get_review_brief 获取审阅摘要
  4. 循环结束后报告执行结果
```

### 场景 3：排查 bug 来源

```
用户：src/api/auth.ts 出了问题，是哪个改动引起的？
Agent：
  solomap.get_file_history({ file: "src/api/auth.ts" })
  → 返回所有修改过该文件的卡片列表
  → 按时间排序，定位到最近的改动
  → 读取对应卡片的 Spec、decisions、handoff 了解改动原因
```

### 场景 4：扫描仓库发现待办

```
用户：看看仓库里有什么需要处理的
Agent：
  1. 触发 solomap-kit-discover
  2. 扫描 TODO/FIXME/测试失败
  3. solomap.list_discoveries({ status: "pending_review" })
  4. 用户审阅后 promote 或 dismiss 每条发现
```
