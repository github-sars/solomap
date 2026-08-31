---
name: solomap-kit-spec
description: 为 Backlog 状态的卡片撰写 Spec（规格说明文档），写入 `.solomap/specs/<cardId>.md`。Spec 是 Backlog → Ready 的硬门禁。当用户说"规划这张卡"、"写 spec"、"出方案"、"细化任务"，或试图把卡片移到 Ready 时缺失 spec 时触发。
---

# solomap-kit-spec

## 触发时机

- 用户说"规划这张卡"、"写 spec"、"出实现方案"、"细化任务"。
- 调用 `solomap.move_card` 把 Backlog 卡移动到 Ready 时收到"未发现 Spec 文件"错误。
- `solomap-kit-execute-card` / `solomap-kit-main-loop` 启动前发现卡片没有 spec。

## 为什么需要 Spec

SoloMap 采用 **Spec 驱动开发**：先把要做什么、怎么做、如何验证写明白，再让 Agent 执行。这能：

- 让用户在实现前审查方案，避免 Agent 自由发挥。
- 形成需求 / 接口 / 数据模型的契约，便于跨 Agent 接手。
- 把"我做完了"对齐到可被独立验证的标准。

为保证质量，**从 Backlog 进入 Ready 必须存在 spec 文件**，否则 MCP `move_card` 会直接报错。

## Spec 文件保存位置

由 MCP Server 统一管理，写入到：

```
$TARGET_PROJECT/.solomap/specs/<cardId>.md
```

**严禁手工建文件**：必须通过 `solomap.write_spec` 工具写入，工具会同步更新 `board.json` 中的 `specPath` 与 `specWrittenAt`。

## Spec 模板（推荐结构）

```markdown
# Spec：<卡片标题>

## 1. 背景与目标
- 为什么做：…
- 期望结果：…
- 影响范围：…

## 2. 需求与验收
- 功能点：…
- 边界场景：…
- 验收标准（与卡片 completionCriteria 对齐）：
  - …

## 3. 设计与方案
- 数据模型 / 接口契约（含字段、类型、错误码）：…
- 关键交互或流程：…
- 依赖与外部影响（生产数据 / 第三方 / 付费资源）：…
- 项目级契约：关联的 ADR 编号（如 ADR-0003）；命名遵循 docs/glossary.md 术语表
- 已否决的备选方案（只记真实考虑过的，各一句话说清为何落选）：…

## 4. 实现拆解
- 要修改 / 新增的文件：
  - path/to/file.ts
- 关键代码片段或步骤（伪代码）：
- 验证方式（命令、测试、截图）：

## 5. 风险与回滚
- 主要风险：…
- 回滚方案：…
```

不同类型卡片可裁剪：

- 纯文档卡：可省略"设计与方案"和"实现拆解"中的代码细节。
- 纯研究卡：增加"调研问题清单"和"结论结构"章节。
- API 类卡：在"设计与方案"中给出完整 OpenAPI 片段或 Schema。

## Agent 执行流程

### 第 1 步：读取卡片与现有 Spec

```text
solomap.get_board({ "project": "$TARGET_PROJECT" })
solomap.read_spec({ "project": "$TARGET_PROJECT", "cardId": "<id>" })
```

如果 `exists: true` 表示已有 spec，应在其基础上增量修订；否则按模板新建。

### 第 2 步：调研代码与上下文

在写 spec 前完成：

- 阅读卡片 `description`、`agentPrompt`、`completionCriteria`、`dependencies`。
- 阅读相关源码、README、已有设计文档。
- 若项目存在 `docs/adr/INDEX.md` 与 `docs/glossary.md`，必须阅读：Spec 中的选型不得与生效 ADR 冲突，命名遵循术语表。
- 必要时检查依赖卡片的 spec 与 digest。

### 第 3 步：与用户对齐

如果发现需求模糊，主动追问；常见模糊点：

- 验收标准是否可被 evidence 量化？
- 是否会影响外部服务、生产数据、付费资源？
- 是否有未明确的依赖卡片？

Spec 中的重大选型同时用 `solomap.record_decision` 留痕（含 `alternatives`，即被否决的备选方案，只记真实考虑过的）。

### 第 4 步：写入 Spec

调用：

```text
solomap.write_spec({
  "project": "$TARGET_PROJECT",
  "cardId": "<id>",
  "content": "<完整 markdown>"
})
```

成功后会返回 `specPath`，卡片记录中的 `specPath` 也会被自动更新。

### 第 5 步（可选）：刷新 completionCriteria

如果在写 spec 时发现验收标准应当细化或调整，调用：

```text
solomap.update_card({
  "project": "$TARGET_PROJECT",
  "cardId": "<id>",
  "patch": { "completionCriteria": ["…", "…"] }
})
```

让 `completionCriteria` 与 Spec 中"验收标准"小节保持一致。

### 第 6 步：推进到 Ready

Spec 就绪后即可推进：

```text
solomap.move_card({ "project": "$TARGET_PROJECT", "cardId": "<id>", "status": "Ready" })
```

紧接着可触发 `solomap-kit-next` 或 `solomap-kit-execute-card` 进入执行。

## 安全约束

- Spec 中如涉及生产数据、付费资源、破坏性命令，**必须**在"风险与回滚"章节明确，并在 `agentPrompt` 中要求执行 Agent 暂停请用户确认。
- 不要把临时性命令、密钥、令牌、内部链接写入 spec；spec 会被同步到 `.solomap/`，可能被分享。
- 不要绕过门禁直接修改 `board.json` 的 `specPath`；必须通过 `solomap.write_spec`。

## 结束条件

- `.solomap/specs/<cardId>.md` 已存在且包含至少 1./2./4. 三个章节。
- 卡片 `specPath` 与 `specWrittenAt` 已更新。
- 用户确认 spec 合理，或已自动推进卡片到 Ready。
