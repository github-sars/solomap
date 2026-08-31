---
name: solomap-kit-init
description: 首次在某个目标项目中启用 SoloMap Kit 时使用。负责创建 `.solomap/` 目录结构、验证 MCP 可用性，并给出 MCP Client 配置片段。当用户说"初始化看板"、"开始使用 SoloMap"、"给这个项目接入 SoloMap"时触发。
---

# solomap-kit-init

## 触发时机

满足任一条件即触发本 Skill：

- 用户提出"初始化看板"、"接入 SoloMap"、"开始使用 SoloMap"。
- 目标项目根目录下不存在 `.solomap/` 目录。
- 通过 MCP 调用其他 solomap 工具时返回"未初始化"错误。

## 前置条件

- 用户已提供或确认目标项目的绝对路径，下文称为 `$TARGET_PROJECT`。
- 当前环境可执行 `node`。
- 已知 MCP Server 脚本的访问方式：
  - 本地 stdio：`/path/to/server/solomap-board-mcp.cjs`
  - Docker / SSE：`http://127.0.0.1:4321/sse`

## Agent 执行流程

> 本 Skill 的核心目标是真实创建 `$TARGET_PROJECT/.solomap/` 目录结构，并验证 MCP 工具可正常调用。Agent 应主动调用工具，而非把命令打印给用户复制。

### 第 1 步：确认目标项目

- 询问或确认 `$TARGET_PROJECT` 绝对路径，禁止默认指向 SoloMap 工具仓库本身。
- 检查目录存在；若不存在则提示用户先创建或更换路径。

### 第 2 步：通过 CLI 初始化目录

优先使用全局 `solomap` 命令：

```bash
solomap init --project "$TARGET_PROJECT"
```

若全局命令不可用，回退到脚本路径：

```bash
node /path/to/server/solomap-board-mcp.cjs init --project "$TARGET_PROJECT"
```

> 不建议用 `create_card` 创建占位卡片触发初始化：占位卡片会污染看板，且项目存在北极星文档时会被冲突检测阻断。

执行后应能在 `$TARGET_PROJECT/` 下看到：

```text
.solomap/
  board.json
  runs/
  evidence/
  reviews/
  digests/
```

### 第 3 步：验证 MCP 可用

调用：

```text
solomap.get_board({ "project": "$TARGET_PROJECT" })
```

如果返回的 `cards` 数组为空、`projectName` 与目录一致，则视为初始化成功。

若使用 SSE 接入，可以同时验证：

```bash
curl -N http://127.0.0.1:4321/sse
```

成功时会立刻收到 `event: endpoint` 帧。

### 第 4 步：给出 MCP Client 接入片段

向用户输出可直接复制的配置：

**stdio 接入（Claude Desktop / Cursor / Aone Copilot）：**

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/path/to/server/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "$TARGET_PROJECT"
      ]
    }
  }
}
```

**SSE 接入（Docker / 远程 MCP Client）：**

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

## 结果与结束条件

- `$TARGET_PROJECT/.solomap/` 已创建且 `solomap.get_board` 可读。
- 用户已收到 MCP Client 配置片段。
- 引导用户进入 `solomap-kit-plan` 或 `solomap-kit-project-plan` 开始规划。

## 注意事项

- 不要在 SoloMap Kit 工具仓库自身路径上初始化，除非用户明确要求。
- 初始化是幂等的，已存在 `.solomap/` 不会覆盖 `board.json`。
- 不要把 `init` 命令打印让用户复制，应由 Agent 通过工具真实执行。
