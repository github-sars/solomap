# SoloMap 快速上手与部署指南

本指南覆盖 SoloMap 的本地启动、Docker 生产部署、多端 AI 客户端一键接入、CLI 命令与 MCP 工具速查。  
如需了解项目背景、核心架构亮点与设计取舍，请返回 [README.md](../README.md) 或查阅 [DESIGN.md](../DESIGN.md)。

---

## 1. 本地开发与启动

环境要求：Node.js 18+（推荐 Node.js 22）。

```bash
# 1. 安装前端构建依赖（服务端本身零第三方依赖）
npm i --legacy-peer-deps

# 2. 构建前端静态资源（会自动执行 npm run gen 生成前后端共享常量）
npm run build

# 3. 启动 HTTP + SSE MCP 服务端（单项目模式，默认监听 127.0.0.1:4321）
npm run serve
```

如需前后端热更新联动开发：

```bash
# 终端 1：启动服务端
npm run serve

# 终端 2：启动 Vite 前端开发服务（自动代理 /api 和 /sse 到 4321）
npm run dev
```

访问入口：
- **生产 / 单端口模式（Web 看板 + REST API + SSE MCP）**：`http://127.0.0.1:4321`
- **前端开发热更新**：`http://127.0.0.1:3000`
- **SSE MCP Endpoint**：`http://127.0.0.1:4321/sse`

本地自检命令：

```bash
npm run gen          # 从 server/lib/constants.js 重新生成前端共享常量
npm run verify:docs  # 校验 ADR 一致性、术语表约束与 Spec 引用闭合
npm run lint         # ESLint 静态检查
npx tsc --noEmit     # TypeScript 类型检查
npm test             # 运行 165 项后端测试 + 5 项前端测试
```

---

## 2. Docker 生产部署

根目录提供了单镜像构建文件 [`Dockerfile`](../Dockerfile) 与多项目编排模板 [`docker-compose.yml`](../docker-compose.yml)。

### 单容器运行

```bash
# 构建镜像（内置前端构建产物 + 零依赖服务端）
docker build -t solomap-board:latest .

# 挂载目标项目目录到 /workspace 并启动（对外暴露时强烈建议设置 SOLOMAP_TOKEN）
docker run -d --name solomap-board \
  -p 4321:4321 \
  -e HOST=0.0.0.0 \
  -e SOLOMAP_TOKEN=your-secret-token \
  -v "$(pwd):/workspace" \
  -w /workspace \
  solomap-board:latest
```

### Docker Compose（多项目集中看板）

```bash
# 将包含多个子项目仓库的根目录挂载至 /workspace，服务端自动发现各项目的 .solomap/
WORKSPACE_ROOT=/path/to/your/projects docker compose up -d
```

> **安全提示**：`serve` 默认仅监听 `127.0.0.1`。当以 `--host 0.0.0.0` 或容器端口映射方式向局域网/公网暴露时，务必设置 `SOLOMAP_TOKEN` 环境变量；Web 看板首次访问将弹出令牌输入框，代理模式可通过 `--token` 或同名环境变量鉴权。

---

## 3. 多端 AI 客户端接入

### 方式一：一行命令自动接入（推荐）

可先在仓库根目录执行 `npm link` 注册全局 `solomap` 命令，随后在目标项目执行：

```bash
# 支持客户端：cc (Claude Code) | cursor (Cursor) | qoder (Qoder) | aone (Aone Copilot)
solomap init --project /abs/path/to/your/project --client cc

# 或不安装全局命令直接调用
node /abs/path/to/solomap/server/solomap-board-mcp.cjs init \
  --project /abs/path/to/your/project \
  --client cursor \
  --remote http://127.0.0.1:4321
```

该命令会自动完成四件事：
1. 在目标项目初始化 `.solomap/` 目录结构；
2. 将 11 个 SoloMap Kit Skill 复制到对应客户端目录（如 `.claude/commands`、`.cursor/skills`、`.qoder/skills`、`.aone_copilot/skills`）；
3. 合并写入对应客户端的 MCP 配置文件（不覆盖已有其它 MCP 服务）；
4. 自动将项目注册到远端看板服务（失败不影响本地使用）。

### 方式二：手动配置 MCP Client

**本地 stdio 模式**（直接读写目标项目 `.solomap/`，与 `serve` 同时使用时由跨进程文件锁保证写互斥）：

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/abs/path/to/solomap/server/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "/abs/path/to/your/project"
      ]
    }
  }
}
```

**MCP 代理模式**（本地 stdio 接入 Agent，请求统一经远端服务端串行化，写操作成功后自动原子同步副本到本地 `.solomap/board.json`）：

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/abs/path/to/solomap/server/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "/abs/path/to/your/project",
        "--remote",
        "http://127.0.0.1:4321"
      ]
    }
  }
}
```

**SSE 模式**（适用于 Docker 或远程直连）：

```json
{
  "mcpServers": {
    "solomap-board-sse": {
      "type": "sse",
      "url": "http://127.0.0.1:4321/sse"
    }
  }
}
```

---

## 4. CLI 命令速查

统一入口：`node server/lib/cli.js <command> [options]`（或全局 `solomap <command>`，向后兼容入口 `server/solomap-board-mcp.cjs`）。

```bash
# 初始化项目 .solomap/（可选 --client 自动安装 Skills 与 MCP 配置）
solomap init --project /abs/path/to/project [--client cc|cursor|qoder|aone] [--remote <url>]

# 启动单项目 HTTP + SSE 服务（默认 127.0.0.1:4321）
solomap serve --project /abs/path/to/project --port 4321

# 对外暴露 + 启用访问令牌校验
SOLOMAP_TOKEN=your-secret solomap serve --project /abs/path/to/project --host 0.0.0.0 --port 4321

# 多项目集中服务（自动发现根目录下含 .solomap/ 的所有子项目）
solomap serve --projects-root /abs/path/to/workspace --port 4321

# 启动 stdio MCP 服务（加 --remote 切换代理模式，加 --token 携带访问令牌）
solomap mcp --project /abs/path/to/project [--remote http://127.0.0.1:4321] [--token <secret>]

# 输出单项目健康状态 JSON / 多项目仪表盘 JSON / 注册新项目
solomap summary --project /abs/path/to/project
solomap dashboard --projects-root /abs/path/to/workspace
solomap register --projects-root /abs/path/to/workspace --name my-app --path /abs/path/to/workspace/my-app
```

---

## 5. MCP 工具分类速查（共 34 个）

全部工具由 [`server/lib/tool-definitions.js`](../server/lib/tool-definitions.js) 单表定义，自动暴露为 MCP JSON-RPC 工具与 `/api/*` REST 接口。

### 查询类（14 个，只读）

| 分类 | 工具名 | 说明 |
| --- | --- | --- |
| 项目与全局 | `solomap.list_projects`、`solomap.get_dashboard` | 获取项目列表与四级健康状态统计 |
| 看板与卡片 | `solomap.get_board`、`solomap.get_card`、`solomap.read_spec` | 分页/按状态过滤读取看板、单卡与 Spec |
| 调度与规划 | `solomap.get_next_card`、`solomap.get_execution_plan` | 依赖感知推荐下一张卡、拓扑排序与文件热区分析 |
| 质量与审阅 | `solomap.check_completion`、`solomap.get_review_brief` | 完成标准精确匹配校验、一页式审阅风险评估 |
| 溯源与交接 | `solomap.get_events`、`solomap.list_decisions`、`solomap.read_handoff`、`solomap.get_file_history` | 事件回溯、决策查询、角色交接读取、文件→卡片反向索引 |
| 自动发现 | `solomap.list_discoveries` | 按状态/来源检索仓库自动发现项 |

### 写入类（20 个，入口层强制加跨进程写锁并触发 SSE 广播）

| 分类 | 工具名 | 说明 |
| --- | --- | --- |
| 项目管理 | `solomap.register_project`、`solomap.update_project_name` | 注册项目、修改展示名（不影响路径定位） |
| 卡片生命周期 | `solomap.create_card`、`solomap.update_card`、`solomap.move_card`、`solomap.cancel_card`、`solomap.close_card` | 含北极星冲突门禁、依赖环校验、状态机门禁与自动归档 |
| 规格与证据 | `solomap.write_spec`、`solomap.add_evidence`、`solomap.record_run`、`solomap.generate_digest` | 落盘 Spec、结构化证据、执行记录与冻结态 Digest |
| 复核与决策 | `solomap.request_review`、`solomap.write_review_result`、`solomap.record_decision` | 提交复核、写入复核结论、记录关键技术决策 |
| 多角色编排 | `solomap.update_orchestration`、`solomap.write_handoff`、`solomap.raise_issue`、`solomap.request_spec_change` | 编排元数据、角色交接文档、阻塞上报、Spec 变更申请 |
| 发现项流转 | `solomap.promote_discovery`、`solomap.dismiss_discovery` | 将发现项幂等转卡或带原因忽略（进入冷静期） |

---

## 6. 常用自然语言触发口令与目录结构

接入 Skill 后，可在 AI 客户端直接用自然语言驱动完整工程闭环（详见 [`skills/README.md`](../skills/README.md)）：

```text
给这个项目接入 SoloMap。          → solomap-kit-init
帮我把整个项目规划成看板卡片。    → solomap-kit-project-plan
给这张卡写一份 Spec。             → solomap-kit-spec
下一步做什么？                    → solomap-kit-next
执行这张卡。                      → solomap-kit-execute-card
自动执行整个项目，最多 3 张卡。   → solomap-kit-main-loop
复核这张卡。                      → solomap-kit-review-card
关闭这张卡。                      → solomap-kit-close-card
复盘最近完成的卡片。              → solomap-kit-reflect
```

### 仓库目录概览

```text
.
├── server/
│   ├── lib/                     # 零依赖模块化服务端（状态机 / 并发锁 / 事件溯源 / MCP / HTTP / Proxy）
│   ├── test/                    # 165 项 node:test 自动化测试
│   └── solomap-board-mcp.cjs    # 向后兼容入口
├── src/                         # React 18 + TypeScript + Ant Design 前端看板
├── skills/                      # 11 个可组合 SoloMap Kit Skill
├── scripts/
│   ├── gen-constants.mjs        # 前后端状态机常量单源真理代码生成
│   └── verify-docs.mjs          # ADR / 术语表 / Spec 引用机械校验
├── docs/
│   ├── getting-started.md       # 本文档
│   ├── north-star.md            # 项目北极星契约
│   ├── glossary.md              # 领域术语表
│   ├── defensive-patterns.md    # 缺陷类别防复发规则
│   ├── adr/                     # 架构决策记录（ADR-0001 ~ ADR-0009）
│   └── images/                  # Web 看板与仪表盘界面截图
├── Dockerfile / docker-compose.yml
└── DESIGN.md
```
