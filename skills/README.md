# SoloMap Kit Skills

本目录包含 9 个 Skill，引导 AI Agent 通过 MCP 工具读写 `.solomap/` 看板数据，完成从规划到复盘的完整闭环。

## Skill 全景

| Skill | 触发时机 | 主要 MCP 工具 |
| --- | --- | --- |
| `solomap-kit-init` | 首次接入项目 | `solomap.get_board` |
| `solomap-kit-plan` | 拆解少量需求 | `solomap.create_card` |
| `solomap-kit-project-plan` | 规划完整项目 | `solomap.create_card` × N |
| `solomap-kit-spec` | **Backlog → Ready 前必经**：撰写规格说明 | `solomap.write_spec` / `read_spec` / `update_card` |
| `solomap-kit-next` | 寻找下一步 | `solomap.get_next_card` + `read_spec` |
| `solomap-kit-execute-card` | 执行单卡 | `solomap.move_card` / `record_run` / `add_evidence` / `check_completion` |
| `solomap-kit-main-loop` | 自动持续推进 | 上述全部 + `request_review` |
| `solomap-kit-review-card` | 复核 | `solomap.write_review_result` |
| `solomap-kit-close-card` | 关闭卡片 | `solomap.close_card` / `generate_digest` |
| `solomap-kit-reflect` | 复盘 | `solomap.get_board` + `solomap.create_card` |

> ⚠️ **Spec 门禁（硬约束）**：调用 `solomap.move_card` 将卡片从 `Backlog` 移到 `Ready` 时，MCP Server 会校验 `.solomap/specs/<cardId>.md` 是否存在；不存在则报错。前端 Drawer 的 "Spec" Tab 与 `solomap-kit-spec` Skill 都会通过 `solomap.write_spec` 写入该文件。

## 与 `.solomap/` 的协作流程

```
用户话术
   ↓
触发 Skill
   ↓
Skill 调用 MCP 工具（stdio 或 SSE）
   ↓
MCP Server 修改 .solomap/board.json + 子目录
   ↓
前端看板通过 SSE 接收 board.updated 广播 → 实时刷新
```

`.solomap/` 目录结构：

```
.solomap/
  board.json       # 卡片总表（含 projectName 展示名）
  specs/           # 每张卡的 Spec markdown <card_id>.md（Backlog → Ready 必备）
  runs/            # 每次执行记录 <run_id>.json
  evidence/        # 每条证据 <ev_id>.json
  reviews/         # 每次复核 <rev_id>.json
  digests/         # 关闭后的卡片摘要 <card_id>.json
```

## 安装到 MCP Client

### Claude Code / Aone Copilot（项目级 Skill 自动加载）

将本目录复制到目标项目下：

```bash
cp -r skills/ /path/to/$TARGET_PROJECT/.aone_copilot/
# 或
cp -r skills/ /path/to/$TARGET_PROJECT/.claude/
```

### MCP Server 接入

在 MCP Client 配置中加入：

**stdio（本地）：**

```json
{
  "mcpServers": {
    "solomap-board": {
      "command": "node",
      "args": [
        "/abs/path/server/solomap-board-mcp.cjs",
        "mcp",
        "--project",
        "/abs/path/$TARGET_PROJECT"
      ]
    }
  }
}
```

**SSE（Docker / 远程）：**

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

## 推荐口令

```text
给这个项目接入 SoloMap。
帮我把整个项目规划成看板卡片。
给这张卡写一份 spec。
下一步做什么？
执行这张卡。
自动执行整个项目，最多 3 张卡。
检查完成情况。
复核这张卡。
关闭这张卡。
复盘最近完成的卡片。
把这个项目改名为「我的看板」。
```
