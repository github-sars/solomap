# SoloMap Board

面向独立开发者与 AI Agent 的可追踪任务看板。包含三个相互协作的组件：

- **MCP Server**（`server/solomap-board-mcp.cjs`）：单文件 Node.js 脚本，同时提供 CLI / HTTP REST / SSE MCP / stdio MCP 四种入口，零第三方依赖。
- **前端看板**（React + Antd + Vite）：看板视图（7 列状态）+ 多项目仪表盘（红绿灯）+ 卡片详情侧栏。
- **Skill 系统**（`skills/`）：9 个 SoloMap Kit Skill，引导 Agent 在合适时机调用 MCP 工具，操作目标项目的 `.solomap/` 看板数据。

## 快速开始

### 本地开发

```bash
# 安装依赖
npm i --legacy-peer-deps

# 启动 MCP Server（后台）
npm run serve &

# 启动前端开发服务（Vite 会代理 /api 和 /sse 到 4321）
npm run dev
```

访问：

- 前端开发：http://127.0.0.1:3000
- MCP Server + Web 看板：http://127.0.0.1:4321
- SSE MCP endpoint：http://127.0.0.1:4321/sse

### 生产部署（Docker）

```bash
# 构建镜像
docker build -t solomap-board:latest .

# 运行容器，挂载目标项目目录到 /workspace
docker run -d --name solomap-board \
  -p 4321:4321 \
  -v "$(pwd):/workspace" \
  -w /workspace \
  solomap-board:latest

# 或使用 docker-compose
TARGET_PROJECT=/path/to/your/project docker compose up -d
```

访问 http://127.0.0.1:4321 即可使用 Web 看板，SSE MCP 同端口的 `/sse` 路径。

## MCP Client 接入

### stdio（本地）

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/abs/path/server/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "/abs/path/to/your/project"
      ]
    }
  }
}
```

### SSE（Docker / 远程）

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

## CLI 命令

```bash
# 在目标项目创建 .solomap/
node server/solomap-board-mcp.cjs init --project /abs/path/to/project

# 启动 HTTP + SSE 服务（Web 看板 + REST API + SSE MCP）
# 默认仅监听 127.0.0.1；对外暴露请显式 --host 0.0.0.0 并设置 SOLOMAP_TOKEN
node server/solomap-board-mcp.cjs serve --project /abs/path/to/project --port 4321

# 对外暴露 + 访问令牌（Web 看板首次打开时输入令牌；MCP 代理用 --token 或同名环境变量）
SOLOMAP_TOKEN=your-secret node server/solomap-board-mcp.cjs serve --project /abs/path/to/project --host 0.0.0.0

# 启动 stdio MCP Server（与 serve 同时使用时，写操作由跨进程文件锁互斥）
node server/solomap-board-mcp.cjs mcp --project /abs/path/to/project

# 输出项目摘要
node server/solomap-board-mcp.cjs summary --project /abs/path/to/project

# 多项目仪表盘（指定根目录，自动发现 .solomap/）
node server/solomap-board-mcp.cjs serve --projects-root /abs/path/to/root --port 4321
node server/solomap-board-mcp.cjs dashboard --projects-root /abs/path/to/root
```

## MCP 工具一览

查询类：

- `solomap.list_projects`
- `solomap.get_dashboard`
- `solomap.get_board`
- `solomap.get_next_card`
- `solomap.check_completion`

写入类：

- `solomap.register_project`
- `solomap.create_card`
- `solomap.update_card`
- `solomap.move_card`（Backlog → Ready 会校验 spec 文件是否存在）
- `solomap.add_evidence`
- `solomap.record_run`
- `solomap.request_review`
- `solomap.write_review_result`
- `solomap.close_card`
- `solomap.generate_digest`
- `solomap.write_spec` / `solomap.read_spec`（Spec 驱动开发）
- `solomap.update_project_name`（仅修改展示名，不影响 MCP 路径定位）

## 卡片状态机

```
Backlog → Ready → Running → Review → Done
                     ├──→ NeedsEvidence → Running / Review
                     └──→ Blocked → Ready / Backlog
```

7 种状态、合法流转通过 `VALID_TRANSITIONS` 硬约束，不允许跨步跳转。

## Skill 系统

`skills/` 目录下的 9 个 Skill 是 Agent 的引导手册。每个 Skill 都明确：

- 触发时机（自然语言关键词）
- 前置条件
- 应调用的 MCP 工具序列
- 安全约束（破坏性操作、外部副作用、关闭门禁）
- 结束条件

详细说明见 [skills/README.md](./skills/README.md)。

## 设计文档

- [DESIGN.md](./DESIGN.md)：整体设计理念与架构。
- [solomap-kit-usage-guide.zh.md](./solomap-kit-usage-guide.zh.md)：使用指南。

## 目录结构

```
.
├── server/
│   └── solomap-board-mcp.cjs   # MCP Server（CLI / HTTP / SSE / stdio 四合一）
├── src/                         # React + Antd 前端
│   ├── App.tsx
│   ├── api/
│   ├── pages/Board/
│   └── pages/Dashboard/
├── skills/                      # 9 个 SoloMap Kit Skill
├── Dockerfile                   # 单镜像运行：前端构建产物 + MCP Server
├── docker-compose.yml
├── DESIGN.md
└── solomap-kit-usage-guide.zh.md
```
