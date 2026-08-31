---
name: solomap-kit-discover
description: 扫描仓库发现潜在工作项（TODO/FIXME/测试失败/lint警告等），写入发现列表供人工审阅。当用户说"扫描一下仓库"、"看看有什么待办"、"发现新任务"时触发。
---

# solomap-kit-discover

## 触发时机

- 用户说"扫描一下仓库"、"看看有什么待办"、"发现新任务"。
- main-loop 启动阶段（可选，需用户开启）。
- 用户想了解仓库中潜在的改进点。

## 核心原则

**发现 ≠ 创建卡片。** 发现项只写入 `.solomap/discoveries.json`，不会自动创建看板卡片。转化为卡片必须经过 `solomap.promote_discovery`，由用户审阅确认。

## Agent 执行流程

### 第 1 步：扫描仓库

使用宿主环境的工具扫描以下内容：

1. **TODO/FIXME/HACK 注释**：`grep -rn "TODO\|FIXME\|HACK" --include="*.ts" --include="*.js" --include="*.tsx" --include="*.py" src/ server/ skills/`
2. **最近的测试失败**：检查最近的测试运行结果。
3. **lint 警告**：运行项目配置的 linter。
4. **安全扫描**：检查依赖包的已知漏洞（如 `npm audit`）。
5. **覆盖率缺口**：识别缺乏测试覆盖的关键文件。

### 第 2 步：去重和聚合

扫描结果自动去重（基于文件+行号+内容的指纹），同一文件的多个同类发现会聚合。

已经被 dismiss 的发现项在 30 天冷却期内不会重复出现。

### 第 3 步：呈现发现结果

调用 `solomap.list_discoveries({ project })` 获取当前发现项列表，向用户展示：

- 新发现了多少项，按严重度排序。
- 每项的来源、位置、描述。
- 已有多少项等待审阅。

### 候选分级（发现 ≠ 该做）

**强候选**（值得 promote）：

- 有生产消费者证据的缺陷；
- 真实测试失败；
- 可复现的 lint / 安全问题；
- 影响正确性的 TODO。

**弱候选**（默认不 promote，减少审阅噪音）：

- 拼写 / 格式类 TODO；
- 无调用点证据的“看着复杂”；
- 个人风格偏好；
- 已被豁免 / 冷却期内的重复项。

### 第 4 步：引导用户操作

对每条发现项，用户可以：

- **Promote**：`solomap.promote_discovery({ discoveryId, ... })` → 转化为正式卡片，进入正常的 SoloMap 流程。
- **Dismiss**：`solomap.dismiss_discovery({ discoveryId, reason })` → 标记为已忽略（需提供原因）。
- **跳过**：暂不处理，保留在 pending_review 状态。

## 安全约束

- 扫描是只读操作，不修改任何代码文件。
- 不自动创建卡片 — 所有 promote 操作需要用户明确确认。
- 超过 60 天未处理的发现项自动归档（archived）。

## 结束条件

- 扫描完成，发现项已写入 discoveries.json。
- 用户已收到发现结果报告。
- 用户已对需要处理的发现项做出 promote/dismiss 决定（或选择稍后处理）。
