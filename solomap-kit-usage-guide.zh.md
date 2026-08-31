# SoloMap Kit 看板与 MCP 闭环使用说明

## 1. 文档目的

本文档说明如何在一个项目中使用 SoloMap Kit 完成从"想法/需求"到"卡片规划"、"Agent 执行"、"证据沉淀"、"复核"、"关闭"、"复盘"的完整闭环。

适用对象：

- 独立开发者希望把零散 AI 对话沉淀为可追踪任务。
- 多个 Agent CLI 之间需要交接上下文。
- 希望通过本地文件、MCP 和看板形成可验证执行流程的项目。

核心原则：

- 看板是任务状态的唯一入口。
- MCP 工具是写入看板的唯一推荐方式。
- 每张卡片必须有可验证的完成标准。
- 任务完成必须留下运行记录和证据。
- 关闭卡片前必须经过完成检查与复核。

---

## 2. 核心组件

### 2.1 本地看板与 MCP 工具

核心文件：

```bash
resources/tools/solomap-board-mcp.cjs
```

它同时提供：

- CLI 初始化与摘要命令。
- HTTP 看板服务。
- MCP stdio 服务。
- 看板数据读写能力。

支持的命令：

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
TARGET_PROJECT="填写目标项目的绝对路径"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" init --project "$TARGET_PROJECT"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" serve --project "$TARGET_PROJECT" --port 4321
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" summary --project "$TARGET_PROJECT"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" mcp --project "$TARGET_PROJECT"
```

其中：

- `SOLOMAP_KIT_REPO` 是 SoloMap Kit 工具所在目录。
- `TARGET_PROJECT` 是真正要被初始化、规划和执行的目标项目目录，必须替换为实际绝对路径。

### 2.2 看板数据目录

初始化后会生成：

```bash
.solomap/
  board.json
  runs/
  evidence/
  reviews/
  digests/
```

目录含义：

- `board.json`：卡片列表与状态。
- `runs/`：Agent 执行记录。
- `evidence/`：完成证据。
- `reviews/`：复核结果。
- `digests/`：关闭或复盘摘要。

### 2.3 本地 Web 看板

启动方式：

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
TARGET_PROJECT="填写目标项目的绝对路径"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" serve --project "$TARGET_PROJECT" --port 4321
```

访问：

```text
http://127.0.0.1:4321
```

Docker 启动时，`--project` 应指向容器内挂载的目标项目目录：

```bash
node resources/tools/solomap-board-mcp.cjs serve --project /workspace --port 4321 --host 0.0.0.0
```

### 2.4 项目级 Skills

本项目使用项目级 Skills：

```bash
.aone_copilot/skills/
  solomap-kit-init/SKILL.md
  solomap-kit-plan/SKILL.md
  solomap-kit-project-plan/SKILL.md
  solomap-kit-next/SKILL.md
  solomap-kit-execute-card/SKILL.md
  solomap-kit-main-loop/SKILL.md
  solomap-kit-review-card/SKILL.md
  solomap-kit-close-card/SKILL.md
  solomap-kit-reflect/SKILL.md
```

对应职责：

| Skill | 触发时机 | 主要职责 |
| --- | --- | --- |
| `solomap-kit-init` | 用户要在任意目标项目中启用 SoloMap Kit 时 | 初始化目标项目的 `.solomap/`，验证 MCP 可用性 |
| `solomap-kit-plan` | 用户提出单个想法、需求或要求规划任务时 | 拆解少量卡片并写入看板 |
| `solomap-kit-project-plan` | 用户要把完整项目、产品或大型 SaaS 拆成执行路线图时 | 调研项目目标并批量规划里程碑和功能卡片 |
| `solomap-kit-next` | 用户问下一步、推荐任务、优先级时 | 推荐下一张可执行卡片 |
| `solomap-kit-execute-card` | 用户要求开始执行某张卡片时 | 执行单张任务、记录 run 和 evidence |
| `solomap-kit-main-loop` | 用户要求自动持续推进项目时 | 自动读取下一张卡、执行、校验、复核、关闭并循环 |
| `solomap-kit-review-card` | 用户要求 review、复核、检查时 | 不修改代码，复核证据并写入复核结果 |
| `solomap-kit-close-card` | 用户要求关闭、完成、done 时 | 检查、关闭、生成 digest |
| `solomap-kit-reflect` | 用户要求复盘、总结、反思时 | 从运行记录与复核结果中提炼经验 |

### 2.5 Skill 与 MCP 自动执行语义

SoloMap Kit 的 Skill 不是只输出命令示例，而是应在满足触发条件时主动调用已配置的 MCP 工具。

- 读取类动作应自动调用 `solomap.get_board`、`solomap.get_next_card`、`solomap.check_completion`。
- 写入类动作应自动调用 `solomap.create_card`、`solomap.update_card`、`solomap.move_card`、`solomap.record_run`、`solomap.add_evidence`、`solomap.write_review_result`、`solomap.close_card`、`solomap.generate_digest`。
- 写入类动作会改变目标项目 `.solomap/` 数据，Agent 应在执行前说明动作和影响。
- 主执行循环必须设置退出条件，例如达到循环上限、没有可执行卡片、卡片阻塞、用户要求停止。
- 代码块中的 MCP 调用格式表示应真实调用的工具协议，不是让用户手动复制的伪代码。

> [!IMPORTANT]
> 目标项目可以是任意目录，不要求是 SoloMap Kit 工具仓库本身。MCP 配置中的 `--project` 必须指向真正要被管理和执行的项目目录。

---

## 3. 看板状态流转

SoloMap Kit 使用以下状态：

| 内部状态 | 中文含义 | 进入条件 | 下一步 |
| --- | --- | --- | --- |
| `Backlog` | 待规划 | 新建卡片默认状态 | 明确准备执行后进入 `Ready` |
| `Ready` | 可执行 | 范围、提示、标准基本明确 | 开始执行时进入 `Running` |
| `Running` | 执行中 | Agent 正在处理任务 | 完成后进入 `Review`，证据不足进入 `NeedsEvidence`，失败进入 `Blocked` |
| `NeedsEvidence` | 待补证据 | 任务可能已做完但证据不足 | 补充证据后回到 `Running` 或进入 `Review` |
| `Review` | 待复核 | 完成标准和证据初步齐备 | 复核通过后进入 `Done`，不通过回到 `Running` |
| `Done` | 已完成 | 完成检查通过且复核通过 | 生成 digest，进入复盘素材池 |
| `Blocked` | 已阻塞 | 缺少信息、依赖、权限或遇到失败 | 解除阻塞后回到 `Ready` |

推荐流转：

```text
Backlog -> Ready -> Running -> Review -> Done
                         ├──> NeedsEvidence -> Running
                         └──> Blocked -> Ready
```

禁止跳过的关键点：

- 不应从 `Ready` 直接进入 `Done`。
- 不应在没有证据时关闭卡片。
- 不应在没有 run 记录时声明执行完成。

---

## 4. 完整闭环流程

### 阶段 0：通过初始化 Skill 启用目标项目

#### 触发时机

- 第一次在某个目标项目中启用 SoloMap Kit。
- 目标项目不在 SoloMap Kit 工具仓库目录下。
- `.solomap/` 不存在，或 MCP 提示目标项目尚未初始化。
- 用户说“初始化看板”“开始使用 SoloMap”“给这个项目接入 SoloMap”。

#### 使用 Skill

使用：

```text
solomap-kit-init
```

#### 前置条件

- 用户提供或确认目标项目目录，例如 `$TARGET_PROJECT`。
- Node.js 可用。
- SoloMap MCP server 的脚本路径已知，例如 `$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs`。

#### 操作

初始化 Skill 应自动完成：

1. 确认目标项目目录存在。
2. 确认 MCP server 脚本可运行。
3. 调用初始化命令创建目标项目的 `.solomap/`：

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
TARGET_PROJECT="填写目标项目的绝对路径"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" init --project "$TARGET_PROJECT"
```

4. 调用摘要命令验证初始化结果：

```bash
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" summary --project "$TARGET_PROJECT"
```

#### 结果

在目标项目中生成：

```bash
$TARGET_PROJECT/.solomap/
  board.json
  runs/
  evidence/
  reviews/
  digests/
```

#### 验证

如果 summary 输出项目名称、卡片数量和状态统计，说明初始化成功。

> [!IMPORTANT]
> 日常使用时，用户不应手动运行初始化命令。应优先触发 `solomap-kit-init`，由 Skill 检查目标项目、执行初始化并验证结果。

---

### 阶段 1：启动看板与配置 MCP

#### 触发时机

- 用户希望查看卡片、创建卡片或手动操作看板。
- Agent 需要通过 MCP 工具读写目标项目看板。
- 需要在浏览器中观察任务状态。
- 需要把 SoloMap MCP server 接入 Claude Desktop、Cursor、Aone Copilot 或其他 MCP Client。

#### 本地 Web 看板

Web 看板用于浏览器查看，不等于 MCP server。

从 SoloMap Kit 工具仓库启动：

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
TARGET_PROJECT="填写目标项目的绝对路径"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" serve --project "$TARGET_PROJECT" --port 4321
```

访问：

```text
http://127.0.0.1:4321
```

Docker 启动时使用：

```bash
node resources/tools/solomap-board-mcp.cjs serve --project /workspace --port 4321 --host 0.0.0.0
```

同一个 `serve` HTTP 服务会同时提供：

- Web 看板：`http://127.0.0.1:4321`
- SSE MCP：`http://127.0.0.1:4321/sse`

#### SSE MCP Server（Docker/HTTP）

如果 MCP Client 支持通过 SSE URL 连接 MCP，Docker 部署后直接填写：

```text
http://127.0.0.1:4321/sse
```

SSE MCP 与 Web 看板共用同一个容器、同一个端口和同一个目标项目目录。当前 Docker 挂载示例中，容器内项目路径为 `/workspace`，对应本机目标项目目录。

重建并启动容器：

```bash
docker build -f Dockerfile.solomap-board -t solomap-board:zh .
docker rm -f solomap-board
docker run -d --name solomap-board -p 4321:4321 -v "/Users/mac/code/GitHub/solopreneur-roadmap-main:/workspace" -w /workspace solomap-board:zh
```

验证 SSE endpoint 是否可访问：

```bash
curl -N http://127.0.0.1:4321/sse
```

连接成功后会收到 `endpoint` 事件，MCP Client 会通过该 endpoint 投递 JSON-RPC 消息。

#### stdio MCP Server

MCP Client 应连接 `mcp` 子命令，而不是连接 `serve` 子命令。

```bash
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" mcp --project "$TARGET_PROJECT"
```

建议始终使用绝对路径变量：

- `SOLOMAP_KIT_REPO`：SoloMap Kit 工具仓库目录，本仓库为 `/Users/mac/code/GitHub/solopreneur-roadmap-main`。
- `TARGET_PROJECT`：真正要管理和执行的目标项目目录，必须由用户提供并确认。

#### 通用 MCP Client 配置

将下面配置加入 MCP Client 的配置文件，并将 `TARGET_PROJECT` 替换为用户确认过的目标项目绝对路径：

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/Users/mac/code/GitHub/solopreneur-roadmap-main/resources/tools/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "TARGET_PROJECT"
      ]
    }
  }
}
```

当前仓库示例：

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/Users/mac/code/GitHub/solopreneur-roadmap-main/resources/tools/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "/Users/mac/code/GitHub/solopreneur-roadmap-main"
      ]
    }
  }
}
```

#### MCP 工具分组

查询类工具：

- `solomap.get_board`
- `solomap.get_next_card`
- `solomap.check_completion`

写入类工具：

- `solomap.create_card`
- `solomap.update_card`
- `solomap.move_card`
- `solomap.add_evidence`
- `solomap.record_run`
- `solomap.close_card`
- `solomap.request_review`
- `solomap.write_review_result`
- `solomap.generate_digest`

> [!WARNING]
> 写入类工具会修改目标项目 `.solomap/` 数据。主循环执行可以自动调用这些工具，但必须有明确退出条件，并在关闭卡片、批量执行或覆盖性更新前说明影响。

#### 验证配置

先验证 MCP server 脚本可用：

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" --help
```

再验证目标项目看板可读取：

```bash
TARGET_PROJECT="填写目标项目的绝对路径"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" summary --project "$TARGET_PROJECT"
```

如果 MCP Client 中可以看到 `solomap.get_board` 等工具，说明接入成功。

#### 常见排障

- 如果 MCP Client 找不到工具，检查 `command` 是否为 `node`，`args` 中脚本路径是否是绝对路径。
- 如果看板写到了错误目录，检查 `--project` 是否指向目标项目，而不是 SoloMap Kit 工具仓库。
- 如果只想打开浏览器看板，使用 Web 看板地址 `http://127.0.0.1:4321`。
- 如果 MCP Client 支持 SSE，优先使用 Docker 中的 `http://127.0.0.1:4321/sse`。
- 如果 MCP Client 只支持本地命令，使用 `mcp` 子命令对应的 stdio 配置。
- 如果目标项目未初始化，先触发 `solomap-kit-init`。

---

### 阶段 2：把需求或完整项目拆成卡片

#### 触发时机

- 用户提出新需求。
- 用户说“规划一下”、“拆解一下”、“做成看板卡片”。
- 用户希望把一个大型产品、完整项目或 SaaS 想法拆成可执行路线图。
- 项目缺少清晰下一步任务。

#### 使用 Skill

小范围需求使用：

```text
solomap-kit-plan
```

完整项目、大型 SaaS 或多阶段产品规划使用：

```text
solomap-kit-project-plan
```

#### 小范围拆卡

适用于单个功能、Bug、研究任务或 1-2 个 Agent 会话内可完成的需求。

每张卡片必须具备：

- `title`：清晰标题。
- `description`：背景和目标。
- `type`：任务类型。
- `priority`：优先级。
- `agentPrompt`：执行 Agent 可直接使用的指令。
- `completionCriteria`：至少 2 条可验证完成标准。
- `dependencies`：依赖卡片，可为空。

#### 整项目规划

适用于“我要做一个大型 SaaS 项目”“把这个仓库变成完整产品”“把整个项目拆成计划卡片”等场景。

`solomap-kit-project-plan` 应自动完成：

1. 读取用户提供的产品目标、业务约束和目标用户。
2. 调研目标项目的 README、docs、package、源码结构和已有 roadmap。
3. 识别项目阶段，例如验证期、MVP、内测、公测、商业化、运维增长。
4. 按模块拆分卡片，例如账号、权限、计费、核心业务、后台管理、通知、数据分析、部署、监控。
5. 为卡片设置优先级、依赖关系和可验证完成标准。
6. 使用 MCP 自动写入看板，并在写入后读取看板摘要。

大型 SaaS 项目建议至少覆盖：

- 产品定位与用户旅程。
- 数据模型与核心领域对象。
- 认证、权限与组织空间。
- 核心业务闭环。
- 计费、订阅与用量限制。
- 管理后台与运营工具。
- 日志、监控、告警与审计。
- 部署、备份、迁移与安全。
- 测试、验收与发布计划。

#### MCP 写入

Skill 必须对每张卡片真实调用 MCP 工具：

```text
solomap.create_card({
  "title": "实现某功能",
  "description": "说明为什么做、做什么",
  "type": "feature",
  "priority": "high",
  "agentPrompt": "请修改本卡片要求的具体文件，完成对应功能或文档交付，并运行与本卡完成标准直接相关的验证命令。",
  "completionCriteria": [
    "功能可以通过指定入口访问",
    "相关测试或命令通过"
  ],
  "dependencies": []
})
```

#### 结束条件

- 卡片已写入目标项目看板。
- 大型项目已形成阶段化执行路径。
- 用户确认拆解合理，或看板已具备可从第一张卡开始执行的路线。
- 不清楚的需求已被追问并澄清。

---

### 阶段 3：选择下一张卡片

#### 触发时机

- 用户问"下一步做什么"。
- 当前任务完成后需要继续推进。
- 看板上有多张卡片，需要选择优先级。

#### 使用 Skill

使用：

```text
solomap-kit-next
```

#### 推荐规则

当前实现优先：

1. 选择优先级最高的 `Ready` 卡片。
2. 如果没有 `Ready`，选择优先级最高的 `Backlog` 卡片。
3. 如果没有可推进卡片，提示需要新建卡片或解除阻塞。

#### 输出内容

应向用户展示：

- 推荐卡片标题。
- 当前状态、优先级、类型。
- 推荐原因。
- 完成标准。
- 可直接给 Agent 使用的执行提示。

#### 结束条件

- 用户接受推荐并进入执行。
- 或用户选择其他卡片。
- 或发现没有可执行卡片，回到阶段 2 创建新卡片。

---

### 阶段 4：执行卡片

#### 触发时机

- 用户说"执行这张卡"、"开始这个任务"。
- 推荐卡片已被用户接受。
- 卡片状态为 `Backlog` 或 `Ready`。

#### 使用 Skill

使用：

```text
solomap-kit-execute-card
```

#### 状态进入条件

如果卡片在 `Backlog`：

```text
solomap.move_card({ "cardId": "<card_id>", "status": "Ready" })
```

然后进入执行：

```text
solomap.move_card({ "cardId": "<card_id>", "status": "Running" })
```

#### 执行内容

执行 Agent 应根据 `agentPrompt` 做真实交付，例如：

- 修改代码。
- 新增文档。
- 运行测试或构建。
- 产出设计或分析结果。

#### 记录 run

执行结束后必须记录：

```text
solomap.record_run({
  "cardId": "<card_id>",
  "agentCli": "Aone Copilot",
  "command": "执行过的主要命令或操作",
  "status": "success",
  "outputSummary": "执行结果摘要",
  "touchedFiles": ["修改过的文件"]
})
```

#### 结束条件

- 任务执行完成并记录 run。
- 或执行失败并记录失败原因。
- 或遇到阻塞并进入 `Blocked`。

---

### 阶段 4B：主执行循环

#### 触发时机

- 用户说“自动执行项目”“持续推进看板”“执行到全部完成”。
- 已完成项目级规划，目标项目看板中存在多张 `Ready` 或 `Backlog` 卡片。
- 用户希望 Agent 自动读取最应该执行的卡片，而不是逐张手动指定。

#### 使用 Skill

使用：

```text
solomap-kit-main-loop
```

#### 循环策略

主执行 Skill 应按以下顺序形成闭环：

1. 调用 `solomap.get_next_card` 获取当前最应该执行的卡片。
2. 读取卡片依赖、完成标准和 `agentPrompt`。
3. 为当前卡片生成本轮执行路径，包括要修改的文件、要运行的命令和要沉淀的文档。
4. 调用 `solomap.move_card` 将卡片移动到 `Running`。
5. 执行真实交付，例如修改代码、补充文档、运行测试或生成设计。
6. 自动整理本轮交付文档，例如更新 README、设计说明、运行记录或决策记录。
7. 调用 `solomap.record_run` 记录执行过程和 touched files。
8. 调用 `solomap.add_evidence` 为每条完成标准补充证据。
9. 调用 `solomap.check_completion` 校验完成情况。
10. 校验通过后调用 `solomap.move_card` 进入 `Review`。
11. 触发复核流程，写入 `solomap.write_review_result`。
12. 复核通过或用户确认后调用 `solomap.close_card`。
13. 调用 `solomap.generate_digest` 生成摘要。
14. 回到第 1 步读取下一张卡片。

#### 退出条件

满足任一条件时必须停止循环并报告结果：

- 没有 `Ready` 或 `Backlog` 卡片可执行。
- 下一张卡存在未满足依赖。
- 当前卡片进入 `Blocked`。
- 完成检查或复核连续失败，需要用户决策。
- 达到用户指定的循环上限，例如只执行 1 张、3 张或 1 小时。
- 用户要求停止。

#### 安全约束

- 主执行 Skill 可以自动调用 MCP，但不能无限循环。
- 关闭卡片前必须有完成检查结果、run、evidence 和复核结果。
- 如果卡片涉及外部服务、生产数据、付费资源或破坏性命令，必须暂停并请求用户确认。
- 每执行一张卡都必须整理文档或摘要，避免跨 Agent 接手时丢失上下文。

#### 结束条件

- 所有可执行卡片均已进入 `Done`，或剩余卡片均不可执行。
- 每张已执行卡片都有 run、evidence、review 和 digest。
- 用户获得本轮循环摘要，以及下一步是继续规划、解除阻塞还是复盘。

---

### 阶段 5：补充证据

#### 触发时机

- 卡片已有执行结果，但完成标准没有证据支撑。
- `solomap.check_completion` 返回未完成。
- 用户或复核者质疑"凭什么算完成"。

#### 证据类型

常用类型：

| 类型 | 适用场景 |
| --- | --- |
| `file_change` | 修改或新增文件 |
| `test_result` | 测试、构建、lint 结果 |
| `command_output` | CLI 命令输出 |
| `manual` | 用户确认、人工说明 |
| `screenshot` | UI 页面截图或视觉证据 |

#### 添加证据

```text
solomap.add_evidence({
  "cardId": "<card_id>",
  "type": "test_result",
  "description": "核心测试通过，覆盖状态流转和关闭规则",
  "data": "node --test test/solomap-board-mcp.test.js: 15/15 pass"
})
```

#### 进入 `NeedsEvidence` 的条件

- 代码或文档已完成，但缺少测试结果。
- 有执行记录，但没有对应完成标准的证据。
- 复核认为证据过于笼统。

#### 结束条件

- 每条完成标准至少有一条可验证证据。
- 再次执行完成检查时通过。

---

### 阶段 6：完成检查

#### 触发时机

- Agent 声称任务已完成前。
- 用户要求关闭卡片前。
- 卡片准备从 `Running` 进入 `Review` 前。

#### 操作

```text
solomap.check_completion({ "cardId": "<card_id>" })
```

#### 判断结果

| 检查结果 | 下一步 |
| --- | --- |
| 全部满足 | 移动到 `Review` |
| 部分满足 | 补充证据或进入 `NeedsEvidence` |
| 无法判断 | 请求用户确认或补充标准 |
| 任务失败 | 移动到 `Blocked` |

#### 结束条件

只有完成检查通过，才可以进入复核阶段。

---

### 阶段 7：复核卡片

#### 触发时机

- 卡片状态为 `Review`。
- 用户要求"检查一下"、"review"、"复核"。
- 关闭卡片前需要二次确认。

#### 使用 Skill

使用：

```text
solomap-kit-review-card
```

#### 复核原则

复核 Agent 只读：

- 不修改文件。
- 不执行破坏性命令。
- 不替执行者补证据。
- 只判断完成标准、run 和 evidence 是否充分。

#### 复核检查项

- 是否有完成标准。
- 是否有 run 记录。
- 每条完成标准是否有证据。
- 证据是否具体、可验证。
- 最近一次 run 是否成功。
- 修改文件是否符合卡片范围。

#### 写入复核结果

```text
solomap.write_review_result({
  "cardId": "<card_id>",
  "result": "pass",
  "comments": "完成标准均有证据支撑，测试通过"
})
```

结果含义：

| result | 含义 | 下一步 |
| --- | --- | --- |
| `pass` | 复核通过 | 可以关闭 |
| `revise` | 需要修改 | 回到 `Running` |
| `needs_user_confirmation` | 需要用户确认 | 等待用户决策 |

#### 结束条件

- `pass`：进入关闭阶段。
- `revise`：返回执行阶段。
- `needs_user_confirmation`：等待用户确认。

---

### 阶段 8：关闭卡片

#### 触发时机

- 用户说"完成"、"关闭卡片"、"done"。
- 卡片已通过完成检查。
- 卡片已通过复核。

#### 使用 Skill

使用：

```text
solomap-kit-close-card
```

#### 操作步骤

第一步，再次检查完成标准：

```text
solomap.check_completion({ "cardId": "<card_id>" })
```

第二步，关闭卡片：

```text
solomap.close_card({ "cardId": "<card_id>" })
```

第三步，生成摘要：

```text
solomap.generate_digest({ "cardId": "<card_id>" })
```

第四步，推荐下一张卡：

```text
solomap.get_next_card()
```

#### 关闭条件

只有满足以下条件才建议关闭：

- 卡片在 `Review` 或已处于 `Done`。
- 完成检查通过。
- 证据充分。
- 复核通过或用户明确确认。

#### 结束条件

- 卡片状态为 `Done`。
- digest 已生成。
- 用户知道下一张推荐卡片。

---

### 阶段 9：复盘与改进

#### 触发时机

- 完成一批卡片后。
- 某张卡片多次返工后。
- 用户要求"复盘"、"总结"、"反思"。
- 项目阶段性结束，需要提炼方法论。

#### 使用 Skill

使用：

```text
solomap-kit-reflect
```

#### 分析对象

- `Done` 卡片。
- `Blocked` 卡片。
- `runs/` 执行记录。
- `evidence/` 证据。
- `reviews/` 复核意见。
- `digests/` 摘要。

#### 输出内容

复盘报告应包含：

- 完成情况。
- 成功经验。
- 失败原因。
- 常见阻塞。
- 后续改进建议。
- 是否需要创建新的改进卡片。

#### 结束条件

- 用户获得可复用经验。
- 重要改进项被创建为新卡片。
- 后续优先级被更新。

---

## 5. 跨 Agent 接手流程

### 5.1 触发时机

使用跨 Agent 接手流程的典型场景：

- 一个 Agent 执行到一半，另一个 Agent 需要继续。
- 用户要求 review 或 repair 之前的 Agent 工作。
- 当前会话上下文不足，需要从历史运行记录恢复状态。
- 同一个任务被 Claude Code、Aone Copilot、Codex 等不同 CLI 交替处理。

### 5.2 使用 Skill

使用：

```text
resources/skills/solomap-cross-agent-handoff/SKILL.md
```

### 5.3 首选命令

从项目根目录运行：

```bash
node resources/tools/solomap-experience.cjs handoff --project . --limit 3
```

如果知道路线图节点：

```bash
node resources/tools/solomap-experience.cjs handoff --project . --node <node-id> --limit 3
```

### 5.4 继续深入

只有在 handoff 包不够时才运行：

```bash
node resources/tools/solomap-experience.cjs summary --project .
node resources/tools/solomap-experience.cjs failures --project . --limit 5
node resources/tools/solomap-experience.cjs latest-changes --project . --limit 20
node resources/tools/solomap-experience.cjs search --project . --query "<file-or-topic>" --limit 5
node resources/tools/solomap-experience.cjs history --project . --node <node-id> --limit 5
```

### 5.5 接手原则

- 最新用户请求、当前文件、测试结果优先于历史记录。
- 不要因为历史记录显示 Completed 就直接认为当前任务完成。
- 历史信号用于避免重复失败路径，而不是替代验证。
- 不要把原始执行日志、内部 prompt 或冗长运行细节直接暴露给普通用户。

---

## 6. 常见触发条件速查表

| 用户说法 / 场景 | 应触发的动作 | 推荐 Skill / 工具 |
| --- | --- | --- |
| "给这个项目接入 SoloMap" | 初始化目标项目看板 | `solomap-kit-init` |
| "帮我规划一下" | 拆解少量卡片 | `solomap-kit-plan` |
| "我要做一个大型 SaaS 项目" | 生成项目级路线图和计划卡片 | `solomap-kit-project-plan` |
| "下一步做什么" | 推荐下一张卡 | `solomap-kit-next` |
| "开始执行这张卡" | 移动到 Running 并执行单卡 | `solomap-kit-execute-card` |
| "自动执行整个项目" | 循环读取、执行、校验、关闭卡片 | `solomap-kit-main-loop` |
| "补一下证据" | 添加 evidence | `solomap.add_evidence` |
| "检查是否完成" | 完成检查 | `solomap.check_completion` |
| "review 一下" | 复核并写入复核结果 | `solomap-kit-review-card` |
| "完成/关闭" | 检查、关闭、生成 digest | `solomap-kit-close-card` |
| "总结/复盘" | 提炼经验与改进项 | `solomap-kit-reflect` |
| "接着上个 Agent 做" | 跨 Agent handoff | `solomap-cross-agent-handoff` |
| "看一下看板" | 启动 Web 看板 | `solomap-board-mcp.cjs serve` |
| "怎么配置 MCP" | 配置 stdio MCP server | `solomap-board-mcp.cjs mcp` |

---

## 7. 一次完整闭环示例

### 7.1 初始化目标项目

用户：

```text
给目标项目接入 SoloMap。目标项目绝对路径是 $TARGET_PROJECT。
```

触发：

```text
solomap-kit-init
```

Skill 自动检查目标项目并初始化：

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
TARGET_PROJECT="填写目标项目的绝对路径"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" init --project "$TARGET_PROJECT"
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" summary --project "$TARGET_PROJECT"
```

### 7.2 配置 MCP

在 MCP Client 中配置：

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/Users/mac/code/GitHub/solopreneur-roadmap-main/resources/tools/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "TARGET_PROJECT"
      ]
    }
  }
}
```

### 7.3 生成完整项目卡片

用户：

```text
我要做一个面向独立开发者的 SaaS 项目，帮我一次性规划成可执行看板卡片。
```

触发：

```text
solomap-kit-project-plan
```

Skill 自动调研目标、阶段、功能模块和依赖关系，然后通过 MCP 写入卡片：

```text
solomap.create_card({
  "title": "设计账号与工作区模型",
  "type": "feature",
  "priority": "high",
  "agentPrompt": "请调研当前项目的数据层和认证方案，设计账号、组织、工作区和成员角色的数据模型，补充设计文档，并列出权限边界、迁移风险和后续实现卡片依赖。",
  "completionCriteria": [
    "产出数据模型说明和关系图",
    "列出权限边界和迁移风险"
  ],
  "dependencies": []
})
```

### 7.4 启动主执行循环

用户：

```text
按看板自动执行，最多连续执行 3 张卡，遇到阻塞就停。
```

触发：

```text
solomap-kit-main-loop
```

主执行 Skill 自动循环：

```text
solomap.get_next_card()
solomap.move_card({ "cardId": "<实际卡片 ID>", "status": "Running" })
执行真实交付和文档整理
solomap.record_run({
  "cardId": "<实际卡片 ID>",
  "agentCli": "Aone Copilot",
  "command": "记录本轮执行过的主要命令或操作",
  "status": "success",
  "outputSummary": "说明本轮交付、验证结果和剩余风险",
  "touchedFiles": ["本轮修改或新增的文件路径"]
})
solomap.add_evidence({
  "cardId": "<实际卡片 ID>",
  "type": "file_change",
  "description": "说明该文件变更支撑了哪条完成标准",
  "data": "填写可核验的文件路径、命令输出或截图路径"
})
solomap.check_completion({ "cardId": "<实际卡片 ID>" })
solomap.request_review({ "cardId": "<实际卡片 ID>" })
solomap.write_review_result({
  "cardId": "<实际卡片 ID>",
  "result": "pass",
  "comments": "说明每条完成标准均已由 run 和 evidence 覆盖"
})
solomap.close_card({ "cardId": "<实际卡片 ID>" })
solomap.generate_digest({ "cardId": "<实际卡片 ID>" })
```

然后继续读取下一张卡，直到达到循环上限、全部完成或遇到阻塞。

### 7.5 复盘

完成一批卡片后触发：

```text
solomap-kit-reflect
```

复盘输出应说明：

- 本轮完成了哪些卡片。
- 哪些证据最有效。
- 哪些卡片返工或阻塞。
- 是否需要创建新的改进卡片。

---

## 8. 质量门禁

### 8.1 卡片创建门禁

创建卡片前检查：

- 是否有明确目标？
- 是否能在 1-2 个 Agent 会话内完成？
- 是否有至少 2 条完成标准？
- 是否能提供可验证证据？

### 8.2 执行完成门禁

执行完成前检查：

- 是否记录 run？
- 是否有 touched files？
- 是否执行了必要测试或验证命令？
- 是否为每条完成标准添加证据？

### 8.3 关闭门禁

关闭前检查：

- `check_completion` 是否通过？
- 复核是否通过？
- 是否生成 digest？
- 是否推荐下一步？

---

## 9. 常见问题

### Q1：可以直接编辑 `.solomap/board.json` 吗？

不推荐。应通过 MCP 工具读写，避免状态流转被破坏。

### Q2：为什么不能没有证据就关闭？

SoloMap Kit 的目标是让 AI 执行可追踪、可复核。没有证据的完成只是口头声明，无法被下一个 Agent 或用户验证。

### Q3：什么时候进入 `NeedsEvidence`？

当任务看起来做完，但缺少测试结果、文件引用、命令输出或其他证据时。

### Q4：什么时候进入 `Blocked`？

当缺少权限、外部依赖、需求不清、测试环境不可用或技术方案失败时。

### Q5：复核 Agent 可以顺手修代码吗？

不建议。复核不应修改代码文件，也不应替执行者补证据；但可以通过 `solomap.write_review_result` 将复核结论写入看板。如果需要修改，应写入 `revise`，让执行 Agent 或下一轮执行流程处理。

### Q6：跨 Agent 接手时应该先看什么？

先运行 handoff 命令获取摘要，不要直接读取大量原始日志。只有摘要不够时再深入查询。

---

## 10. 推荐日常工作方式

首次接入目标项目：

1. 使用 `solomap-kit-init` 初始化目标项目。
2. 配置 stdio MCP server，并确认 `solomap.get_board` 可用。
3. 使用 `solomap-kit-project-plan` 将完整项目规划为看板卡片。
4. 人工确认关键里程碑、优先级和依赖关系。
5. 使用 `solomap-kit-main-loop` 按设定上限持续执行。

每天开始：

1. 启动 Web 看板或调用 `solomap.get_board` 查看状态。
2. 使用 `solomap-kit-next` 或 `solomap-kit-main-loop` 获取下一张卡。
3. 执行卡片并自动记录 run 和 evidence。
4. 完成检查、复核、关闭并生成 digest。
5. 每完成一批卡片后使用 `solomap-kit-reflect` 复盘。

推荐口令：

```text
给这个项目接入 SoloMap。
帮我把整个 SaaS 项目规划成看板卡片。
下一步做什么？
执行这张卡。
自动执行整个项目，最多执行 3 张卡。
补充证据。
检查完成情况。
复核这张卡。
关闭这张卡。
复盘最近完成的卡片。
怎么配置 MCP？
```

---

## 11. 最小可用命令清单

以下命令使用两个变量：

- `SOLOMAP_KIT_REPO`：SoloMap Kit 工具仓库，本仓库为 `/Users/mac/code/GitHub/solopreneur-roadmap-main`。
- `TARGET_PROJECT`：要被初始化、规划和执行的目标项目，必须填写为实际绝对路径。

```bash
SOLOMAP_KIT_REPO=/Users/mac/code/GitHub/solopreneur-roadmap-main
TARGET_PROJECT="填写目标项目的绝对路径"

# 初始化目标项目
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" init --project "$TARGET_PROJECT"

# 启动本地 Web 看板
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" serve --project "$TARGET_PROJECT" --port 4321

# 启动 stdio MCP server
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" mcp --project "$TARGET_PROJECT"

# 查看目标项目摘要
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-board-mcp.cjs" summary --project "$TARGET_PROJECT"

# Docker 构建 Web 看板镜像
cd "$SOLOMAP_KIT_REPO" && docker build -f Dockerfile.solomap-board -t solomap-board:zh .

# Docker 启动 Web 看板，挂载目标项目到 /workspace
docker run -d --name solomap-board -p 4321:4321 -v "$TARGET_PROJECT:/workspace" -w /workspace solomap-board:zh

# 跨 Agent 接手
node "$SOLOMAP_KIT_REPO/resources/tools/solomap-experience.cjs" handoff --project "$TARGET_PROJECT" --limit 3
```

通用 MCP Client 配置：

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/Users/mac/code/GitHub/solopreneur-roadmap-main/resources/tools/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "TARGET_PROJECT"
      ]
    }
  }
}
```

---

## 12. 闭环完成定义

一条卡片真正完成，不是 Agent 说"做完了"，而是满足以下全部条件：

1. 状态已进入 `Done`。
2. 有至少一条 run 记录。
3. 每条完成标准都有对应证据。
4. 完成检查通过。
5. 复核结果为 `pass`，或用户明确确认。
6. 已生成 digest。
7. 已给出下一张卡片或明确暂无下一步。

只有满足以上条件，SoloMap Kit 的执行闭环才算完成。
