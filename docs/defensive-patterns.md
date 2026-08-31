# SoloMap · 缺陷类别规则（Defensive Patterns）

> 本文档收录从「实际上线过或差点上线的缺陷类别」中提炼出的防复发规则。
> 写生命周期、并发、文件写、事件追加代码前**必读**；违反本文规则视同违反 ADR。
> 每条规则 = 规则名 + 缺陷类别描述 + 防复发规则；每条必须引用具体文件与机制、可独立核验，不写空泛口号。

## 规则格式约定

- **规则名**：一句话说清必须遵守的约束。
- **缺陷类别**：这条规则防的是哪一族缺陷——不是一个 bug 实例，而是一类会反复出现的错误模式。
- **防复发规则**：新增/修改代码时的具体检查要求，执行者与复核者都可据此核验。
- 每条规则注明事实依据（文件 / 机制 / ADR）；新增规则时先打开所引源码核对，不编造机制。

## 与 postmortem 的喂养关系

规则主要由 postmortem（C1，待拍板，见 card_2c2aba316c2a）提炼产生：postmortem 讲单个事故的故事（时间线、根因、修复过程），本文档把故事提炼成可重复检查的规则。bug 修复只消除一个实例，缺陷类别规则消除一族实例（机制背景见 `docs/research/2026-08-16-dsh-sdd-practices-investigation.md` §3.8）。

## 种子规则

### DP-1 写路径必须持有并发锁

- **缺陷类别**：并发 last-write-wins 丢数据。HTTP serve 进程与 stdio MCP 进程会同时读写同一项目的 `board.json`，无锁时后写覆盖先写，卡片状态与证据静默丢失。
- **事实依据**：`server/lib/lock.js`——`withLock(projectDir, fn)` 提供双重保护：进程内 `AsyncMutex`（按 `path.resolve(projectDir)` 隔离，每个项目一把锁）+ 跨进程文件锁（`.solomap/.lock` 以 `O_EXCL` 创建，EEXIST 则退避重试；持有者崩溃残留的锁文件超过 `LOCK_STALE_MS`（30s）视为死锁强制清除；`LOCK_ACQUIRE_TIMEOUT_MS`（35s）必须大于 stale 阈值，否则等待者会在 stale 清理生效前先超时失败）。加锁点在入口层而非存储层：`server/lib/http-server.js` 中 `isWriteTool(name)` 为真的工具调用统一以 `withLock(dir, () => callTool(...))` 序列化（MCP `tools/call` 与 HTTP `/api/` 两处入口；stdio 经 `handleMcpJsonRpc` 复用同一入口）。`server/lib/operations.js` 的 14 处 `saveBoard` 调用点本身不加锁，锁由入口层持有。
- **防复发规则**：任何新增写路径（新写工具、新 HTTP 路由）必须登记为写工具并经入口层 `withLock` 序列化，禁止绕过入口层直接调用 operations 写 `board.json`；`withLock` 的 `fn` 必须 `await`——否则 `fn` 返回 Promise 时 `finally` 会提前释放锁（见 `lock.js` 注释）。

### DP-2 events.jsonl 只追加不改写

- **缺陷类别**：改写/重排历史事件破坏审计链与 SSE seq 重连。事件是系统唯一事实源（ADR-0004），历史事件一旦被改写，复核追溯与断线重放（`fromSeq` 过滤）即不可信。
- **事实依据**：`server/lib/event-store.js`——`appendEvent` 只用 `fs.appendFileSync` 追加一行 JSONL；seq 每次写入前从文件尾部对齐（`readLastSeqFromTail`，`TAIL_READ_BYTES` = 64KB）并与 sidecar 文件（`events.seq`）取最大值再加一——HTTP 与 stdio 是两个进程，各自缓存的计数器互不感知，seq 以文件实际状态为准才能跨进程单调；单文件超过 `MAX_EVENTS_BYTES`（5MB）时 rename 轮转归档、seq 由 sidecar 延续，不改写当前文件。
- **防复发规则**：事件只 append；需要新语义时新增事件类型，绝不变更、删除或重排历史事件行；需要纠正已发生的事实时，追加一条新的修正事件，而不是改旧行。

### DP-3 JSON 状态文件必须原子写，损坏即抛错

- **缺陷类别**：进程中断写出半截 JSON → 下次读取解析失败 → 若静默回退到空 fallback，后续 save 会把空数据覆盖写回，真实数据不可逆丢失。
- **事实依据**：`server/lib/storage.js`——`writeJson` 先写 `file + '.tmp'` 再 `renameSync` 原子替换；`saveBoard` 写前 `copyFileSync` 备份 `.bak`；`readJsonStrict` 在文件存在但解析失败时先尝试从 `.bak` 恢复，恢复不了则抛错阻止后续覆盖写（仅文件不存在时才返回 fallback）。
- **防复发规则**：任何新增 JSON 状态文件必须经 `writeJson`（tmp + rename）写入；读取承载真实数据的 JSON 必须用 `readJsonStrict` 语义（损坏即抛错或从备份恢复）；禁止裸 `writeFileSync` 直接写状态文件，禁止解析失败后静默 fallback 再覆盖写。
