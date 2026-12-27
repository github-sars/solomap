# SoloMap

**AI Agent 自主开发工程控制面（Engineering Control Plane for Autonomous AI Coding）**

![Node.js Zero-Dep](https://img.shields.io/badge/Server-Zero%20Dependencies-10b981?style=flat-square)
![MCP Tools](https://img.shields.io/badge/MCP%20Protocol-34%20Tools-3b82f6?style=flat-square)
![Frontend](https://img.shields.io/badge/UI-React%2018%20%2B%20TypeScript-6366f1?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-170%20Passing-22c55e?style=flat-square)
![Docker](https://img.shields.io/badge/Deploy-Docker%20Ready-0ea5e9?style=flat-square)

> **人审契约，机审代码。**  
> 将 AI 辅助编码从「黑盒对话」升级为**可约束、可验证、可无损交接、可审计回溯**的工程流水线——人类只定义方向与契约（北极星 / ADR / Spec / 完成标准），AI 按状态机与代码级门禁自主执行、提交结构化证据并闭环交付。

[解决什么问题](#为什么做-solomap) · [核心工程亮点](#核心工程亮点) · [界面预览](#界面预览) · [系统架构](#系统架构) · [快速开始](#快速开始) · [文档索引](#文档索引)

![SoloMap 六列工作流看板全景](./docs/images/board.png)

---

## 为什么做 SoloMap

用 AI Agent（Claude Code / Cursor / Qoder 等）做真实工程开发时，本质矛盾在于：**AI 是每次新会话都零记忆的新员工**。SoloMap 针对这一根源解决四个高频工程痛点：

| AI 编码痛点 | SoloMap 的工程解法 |
| --- | --- |
| **口头完成、难以信任** — Agent 声称「已做好」，实际漏边界或破坏单测 | **代码级 8 状态硬状态机 + 四道不可绕过门禁**：`Running` 严禁直达 `Done`，每条完成标准必须有结构化证据精确匹配并通过复核 |
| **跨会话失忆、决策黑盒** — 换会话或换 Agent 后不知为何选 A 不选 B | **Append-only 事件溯源 + DecisionRecord + 角色交接（Handoff）**：所有状态变更、方案权衡与执行记录落盘，新会话零信息损失接手 |
| **需求漂移、无序改动** — Agent 越界造轮子或并发改爆同一核心文件 | **北极星目标/非目标冲突检测 + DAG 拓扑调度 + 多卡文件热区预警**：创建即拦偏离，执行前按依赖排期并暴露高冲突文件 |
| **多项目并行失控** — 一人同时推进多个仓库，状态分散难全局感知 | **多项目四级红绿灯仪表盘 + SSE 实时广播**：红（阻塞）/ 橙（停留超时）/ 黄（缺少证据）/ 绿（健康）一屏收口，异常即时定位 |

---

## 核心工程亮点

### 1. 零第三方依赖内核与单源真理架构
- **极简可靠**：后端（[`server/lib/`](./server/lib/)）不依赖任何第三方 npm 包，仅用 Node.js 内置模块实现完整能力（[ADR-0001](./docs/adr/0001-zero-dependency.md)），一套内核同时支撑 **CLI / HTTP REST / SSE MCP / stdio MCP / 远端 Proxy MCP** 五种模式。
- **结构级消除漂移**：全部 **34 个 MCP 工具**（14 读 / 20 写）、REST 路由、写锁标记与代理映射均由 [`tool-definitions.js`](./server/lib/tool-definitions.js) 单表派生；前端 TypeScript 状态枚举与合法流转表由 [`scripts/gen-constants.mjs`](./scripts/gen-constants.mjs) 在构建期自动生成，彻底消灭前后端双份同步问题。

### 2. 「双层防线」质量体系与四道代码级硬门禁
- **对齐层**（北极星 / 术语表 / ADR / Spec / 11 个可组合 Skill）在生成前收窄 AI 输出方差；**检查层**（服务端状态机 + 精确证据校验 + AI 复核 + CI）在执行后硬拦截，且每次拦截都反哺契约改进（[DESIGN.md](./DESIGN.md)）：
  1. **北极星冲突门禁**（[`north-star.js`](./server/lib/north-star.js)）：创建卡片自动比对 `docs/north-star.md` 目标与非目标，命中疑似冲突直接阻断；仅在用户确认后允许通过 `northStarOverride` 显式越过，并自动写入决策记录与审计事件。
  2. **Spec 准入门禁**（[`operations.js`](./server/lib/operations.js)）：`Backlog → Ready` 强制校验 `.solomap/specs/<cardId>.md` 存在；针对低风险小改动提供 `lightweight` 轻量模式，但在服务端严格限定类型（`chore/docs/bug`）与优先级（`low/medium`）。
  3. **证据精确匹配与质量信号**（[ADR-0005](./docs/adr/0005-evidence-exact-match.md)）：逐条精确匹配完成标准与证据（拒绝子串投机），同时自动识别 `weak_evidence`、`brief_evidence`、`low_evidence_ratio` 等低质证据信号。
  4. **复核闭环与不可变归档**：关闭卡片强制校验完成检查与 `Review` 通过，关闭瞬间原子生成冻结态 `Digest` 归档快照。

### 3. 生产级并发互斥、跨进程事件溯源与防损坏存储
每条核心可靠性约束均沉淀为可核验的缺陷类别防复发规则（[`docs/defensive-patterns.md`](./docs/defensive-patterns.md)）：
- **进程内 + 跨进程双重锁**（[`lock.js`](./server/lib/lock.js)）：HTTP `serve` 与 `stdio MCP` 双进程并发读写同一项目时，通过按项目隔离的 `AsyncMutex` + `O_EXCL` 文件锁（`.solomap/.lock`）在入口层统一串行化；内置指数退避与持有者崩溃后的 stale 锁自动回收（严格保证 `35s 获取超时 > 30s stale 阈值` 不变式）。
- **跨进程单调事件溯源 & SSE 无损重连**（[`event-store.js`](./server/lib/event-store.js)、[`sse-hub.js`](./server/lib/sse-hub.js)）：`events.jsonl` 仅追加不改写；写前通过 64KB 文件尾读 + `events.seq` sidecar 对齐跨进程单调递增 `seq`，单文件超 5MB 自动轮转归档；配合 100 条环形缓冲支持浏览器 `Last-Event-ID` 断线补发。
- **崩溃安全原子写**（[`storage.js`](./server/lib/storage.js)）：全部 JSON 状态文件采用 `tmp + rename` 原子替换与写前 `.bak` 自动备份；读取执行 `readJsonStrict`，损坏且无可用备份时立即抛错阻止空数据覆盖写。

### 4. 依赖感知拓扑调度、审阅增强与反向追溯
- **DAG 调度与文件热区预警**（[`operations.js`](./server/lib/operations.js)）：写前 DFS 拦截自依赖与依赖环；`get_execution_plan` 基于 Kahn 算法输出分阶段拓扑执行队列，并自动计算多卡重叠修改的**文件热区预警**（`fileHeatmap`）。
- **一页式审阅与缺陷溯源**：`get_review_brief` 汇总证据强度与实际改动相对 Spec 的计划偏离；`get_file_history` 建立文件 → 卡片反向索引；[`discovery.js`](./server/lib/discovery.js) 支持仓库待办/失败扫描的指纹去重、忽略冷静期与幂等转卡。

### 5. 纵深安全边界、多端 Agent 生态与自动化验证
- **HTTP 纵深防御**（[`http-server.js`](./server/lib/http-server.js)）：默认仅监听 `127.0.0.1`、可选 `SOLOMAP_TOKEN` Bearer 鉴权、反 CSRF（写操作限 `POST` + 同源 `Origin` 校验）、编码路径穿越拦截与 2MB 请求体上限。
- **多端一键接入与代理同步**（[`client-setup.js`](./server/lib/client-setup.js)、[`mcp-proxy.js`](./server/lib/mcp-proxy.js)）：一条 `solomap init --client` 自动安装 11 个 Skill 与 MCP 配置，支持 **Claude Code / Cursor / Qoder / Aone Copilot**；提供本地 stdio → 远端集中看板的 MCP 代理模式，写操作成功后自动原子同步本地副本。
- **工程化自检基线**：**170 项自动化测试**（165 项服务端 `node:test` + 5 项前端 `vitest`，覆盖并发锁崩溃恢复、HTTP 安全边界、状态机与门禁负样本）+ 零依赖文档机械校验（[`verify-docs.mjs`](./scripts/verify-docs.mjs)：ADR 索引与 `Supersedes` 闭合、术语表禁用词扫描、Spec→ADR 引用闭合）+ CI 流水线（[`.woodpecker.yml`](./.woodpecker.yml)）。

---

## 界面预览

### 卡片生命周期详情与证据链闭环
> 逐条展示完成标准覆盖状态（绿点），聚合 `Spec`、`证据`、`运行`、`复核`、`决策` 五类结构化上下文，并按状态机动态收敛可执行流转动作。

![卡片详情与证据链](./docs/images/card-detail.png)

### Spec 门禁在线编辑
> `Backlog → Ready` 前必须完成规格说明并落盘 `.solomap/specs/<cardId>.md`，支持 Web 端与 Agent MCP 双向同步编辑。

![Spec 门禁编辑页](./docs/images/card-spec.png)

### 多项目四级红绿灯仪表盘
> 一人多项目并行时统一聚合项目健康度（红：存在阻塞 / 橙：停留超时 / 黄：缺少证据 / 绿：健康），点击直达对应项目看板。

![多项目四级红绿灯仪表盘](./docs/images/dashboard.png)

---

## 系统架构

```mermaid
flowchart LR
    subgraph Clients["多端交互层"]
        Web["Web 看板 / 仪表盘<br/>React 18 + TS + Antd"]
        Agents["AI Agents<br/>Claude Code / Cursor / Qoder / Aone"]
        CLI["CLI 工具<br/>init / serve / mcp / dashboard"]
    end

    subgraph Core["零依赖核心层 (server/lib/)"]
        Entry["统一入口层<br/>REST + SSE + stdio + Proxy<br/>CSRF / Token 鉴权"]
        Lock["双重并发锁<br/>AsyncMutex + O_EXCL 文件锁"]
        Engine["状态机 & 四道硬门禁<br/>北极星 / Spec / 证据 / 复核"]
        Registry["34 MCP Tools 单表定义<br/>+ Kahn 拓扑调度 / 热区分析"]
    end

    subgraph Storage["项目内持久化 (.solomap/)"]
        Board["board.json<br/>tmp+rename 原子写 + .bak"]
        Events["events.jsonl<br/>Append-only + 5MB 轮转"]
        Specs["specs/ · runs/ · evidence/<br/>reviews/ · digests/ · handoffs/"]
    end

    Web <-->|"HTTP API + SSE (Last-Event-ID)"| Entry
    Agents <-->|"MCP JSON-RPC + 11 Skills"| Entry
    CLI --> Entry
    Entry --> Lock --> Engine --> Registry
    Registry --> Board
    Registry --> Events
    Registry --> Specs
```

**卡片 8 状态硬约束流转**（`Done` 与 `Cancelled` 为不可逆终态，`Running` 禁止跳过 `Review` 直达 `Done`）：

```text
Backlog ──[Spec 门禁]──▶ Ready ──▶ Running ──▶ Review ──[证据 + 复核门禁]──▶ Done
   │                      │         │  ▲         │
   ▼                      ▼         ▼  │         └──(revise)──▶ Running
Cancelled ◀─────────── Blocked ◀── NeedsEvidence
```

---

## 快速开始

```bash
npm i --legacy-peer-deps && npm run build
npm run serve   # 启动 Web 看板与 SSE MCP：http://127.0.0.1:4321
```

完整的本地开发、Docker 部署、多端 AI 客户端一键接入（`solomap init --client`）、安全令牌配置、CLI 命令与 34 个 MCP 工具速查，请参阅：

👉 **[快速上手与部署指南（docs/getting-started.md）](./docs/getting-started.md)**

---

## 文档索引

| 文档 | 内容说明 |
| --- | --- |
| [docs/getting-started.md](./docs/getting-started.md) | 本地启动、Docker 部署、多端 MCP/Skill 一键接入、CLI 与 34 个 MCP 工具速查 |
| [DESIGN.md](./DESIGN.md) | 架构契约、双层防线质量体系与文档分层约定 |
| [docs/north-star.md](./docs/north-star.md) | 项目北极星：核心原则、目标边界与非目标定义 |
| [docs/adr/INDEX.md](./docs/adr/INDEX.md) | 架构决策记录（ADR-0001 ~ ADR-0009，append-only 决策演化史） |
| [docs/defensive-patterns.md](./docs/defensive-patterns.md) | 缺陷类别防复发规则（并发锁 / 事件只追加 / 原子写与防损坏） |
| [docs/glossary.md](./docs/glossary.md) | 领域术语唯一事实源（配合 `verify-docs.mjs` 机械校验） |
| [skills/README.md](./skills/README.md) | 11 个 SoloMap Kit Skill 触发时机与标准协作闭环 |
| [USAGE_MANUAL.md](./USAGE_MANUAL.md) | 完整端到端工作流与模式详解手册 |
