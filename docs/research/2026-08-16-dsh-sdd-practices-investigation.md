# 调查报告：DeepSeek Harness 工程实践 × SDD 七步法 → SoloMap 可借鉴点

> 调查日期：2026-08-16
> 调查对象：
> - `~/code/projects/deepseek-harness`（下称 dsh）：DeepSeek 开源的插件化 Agent Harness
> - 《【Qoder/QoderWork实战系列】第2篇：复杂项目团队协作的 SDD 落地》（下称 SDD 文章）
> - `~/code/solomap`（下称 SoloMap）：本项目，作为吸收落地的一方
>
> 本文只做调研与建议，不改任何代码。所有标注 ⚑ 的条目属于方向/契约级决策，需用户拍板后再落地。

**证据等级标注**（每条关键结论必带其一，防止「dsh 事实 / SDD 类比 / 面向 SoloMap 的新设计」混杂）：

- **〔dsh 实证〕**：在 dsh 仓库中直接观察到的机制或明文规则，附文件证据。
- **〔SDD 文章〕**：来自 SDD 文章的提法，dsh 未必有同构实践。
- **〔解读〕**：调查者的分析框架或跨来源类比，可用但非任一来源的原生概念。
- **〔提案〕**：面向 SoloMap 的新设计建议，无 dsh 已验证先例。
- **〔待验证〕**：推测性优势或设想，需小规模试点证实后方可依赖。

默认规则：§3 各节的「机制/证据/设计理由」为〔dsh 实证〕，「与 SoloMap 的关系」段落为〔提案〕；§4 各节为〔SDD 文章〕；§5 全章为〔提案〕。个别结论另有行内标注时以行内为准。

---

## 0. TL;DR —— 最值得关注的 8 个结论

1. **dsh 的 Agent Note 体系比 SoloMap 当前 ADR 实践多出一整套治理机制**〔dsh 实证〕：「目录即生命周期」（proposed/implemented/rejected/archived）、分类闭集、格式门禁、归档冻结规则，并强制每条决策记录「被否决的备选方案」。注意措辞边界：ADR 是决策记录格式，Agent Note 是决策记录治理体系，两者不同类，不宜称「超集」。SoloMap 的 ADR 模板缺 `Alternatives considered` 这一必填节，这是成本最低、价值最高的一个补齐点〔提案〕。
2. **「非平凡变更必须同 PR 携带决策记录」是 dsh 的第一戒律**〔dsh 实证〕，但其执行方式是评审约定 + code-review skill 的语义检查——门禁只校验已存在笔记的格式与分类，「某个 diff 是否非平凡却缺笔记」无法机械判定（已核实 workflows 中无此类检查）。这反而凸显 SoloMap 的机会〔提案〕⚑：把这条接进既有的关闭门禁——某类卡片（架构/契约变更类）关闭时必须关联 DecisionRecord 或 ADR，否则 MCP 拒绝关闭——能做到 dsh 做不到的硬约束。
3. **dsh 的 postmortem 写入标准（subtle + systemic + costly-to-rediscover 三条件）**〔dsh 实证〕**可以直接嫁接到 `solomap-kit-reflect`**〔提案〕，把复盘从「统计+改进卡片」升级为「系统性失效沉淀为 postmortem + 护栏链接」。
4. **「对齐层 / 检查层」双层防线模型可为 SoloMap 既有体系提供统一叙事**〔SDD 文章 + 解读〕：这是 SDD 文章的分析框架，不是 dsh 的原生模型。用它归类 SoloMap 资产（对齐层 = 北极星/术语/ADR/Spec/Skill；检查层 = 状态机门禁/证据精确匹配/AI 复核/CI）是自洽的；但需注意 dsh 的实际实践超出了该框架的假设——dsh 把格式/分类/链接等「软约束」编译成定做的静态门禁，说明两层边界可移动（详见 §4.1 末尾）。
5. **「黄金样本」的完整生命周期仅由 SDD 文章明确提出**〔SDD 文章〕：第一张卡跑通后沉淀「同类卡可抄的参考实现手册」，后续同类卡强制参照。dsh 只有弱化同构〔dsh 实证〕：cookbook 会指向生产级参考实现（如 `packages/shell/tool-bash`），但无「第一张卡」遴选、无样本生命周期、无强制继承机制。SoloMap 引入黄金样本卡片标签 + Spec 强制引用属〔提案〕，与卡片体系兼容。
6. **dsh 的「implemented 笔记必须与现实同步」原则**（事实可就地改写、决策不可改写、反转需新笔记+互链）本身值得引入〔dsh 实证〕。但其同步义务在 dsh 同样靠语义审查维持——机械门禁只覆盖「Markdown 链接目标存活」这一子集（verify-md-links）。「SoloMap 事件溯源可让事实同步机械化」是〔待验证〕推测：事件流能发现「ADR 引用的文件被删/改名」这类机械事实，无法判断「正文描述与代码现实是否一致」。
7. **dsh 测试政策的三条原则与 SoloMap 的证据契约同构**〔dsh 实证〕：「验证世界而非自述」「真实入口路径」「覆盖率必要不充分」。将其引用进 ADR-0007 的证据类型谱系作为证据强弱排序依据属〔提案〕。
8. **不建议照搬**〔解读〕：dsh 的双语 i18n 机制、字数预算门禁、~20 个 verify 脚本的全量门禁栈，对单人项目过重。应只吸收其「机械可检查的不变量必须接入门禁，且证明门禁拦得住」的哲学〔dsh 实证〕，而非具体实现规模。

---

## 1. 调查范围与方法

### 1.1 调查问题

SoloMap 已建立「北极星 → 术语表 → ADR → Spec → 执行 → 复核 → 关闭 → 复盘」的卡片闭环，并有事件溯源和 MCP 硬门禁。本次调查回答三个问题：

1. dsh 在规划、决策留痕（ADR 类）、文档治理上有哪些机制是 SoloMap 没有的？
2. SDD 文章的七步法中，哪些 SoloMap 已覆盖、哪些有缺口？
3. 这些可借鉴点如何翻译成 SoloMap 的语境（卡片 / 事件 / MCP 工具 / Skill）？

### 1.2 信息源

dsh 侧事实均核对于仓库 commit `47f943859b`（2026-08-13）；此后该仓库演进可能使具体数字与路径过时。

| 来源 | 读取内容 |
| --- | --- |
| dsh 根 `AGENTS.md` | 全部约定（注册即 effect、Agent Note 戒律、测试政策等） |
| dsh `.agents/notes/README.md` | Agent Note 完整契约（生命周期/分类/格式/归档/合并规则） |
| dsh `.agents/notes/implemented/AGENTS.md` | implemented 笔记的同步义务 |
| dsh Agent Note 实例 | `2026-07-05-uniform-agent-note-format.md` 等，验证格式实态 |
| dsh `docs/AGENTS.md` | 文档分层 taxonomy、字数预算、slop checklist |
| dsh `docs/defensive-patterns.md` | 缺陷类别规则文档 |
| dsh `docs/testing.md` | 测试分层与证据哲学 |
| dsh `docs/postmortem/README.md` + 4 篇实例 | postmortem 标准 |
| dsh `docs/cookbook/adding-a-tool.md` | cookbook 写法 |
| dsh skills | `dsh-pre-push-checks`、`dsh-code-review`、`dsh-find-simplifications` 等 11 个 |
| dsh `scripts/` | `verify-agent-note-format.ts`、`doc-budgets.manifest.json`、`run-gates.ts` 等门禁实现 |
| SDD 文章 | 全文 771 行 |
| SoloMap 现状 | `DESIGN.md`、`docs/north-star.md`、`docs/glossary.md`、`docs/adr/*`、`skills/*`、`.solomap/` 目录结构 |

---

## 2. SoloMap 现状基线

先盘点已有资产，避免建议重复建设。

### 2.1 已有的（与两个来源对照后确认不缺）

| 资产 | 对应 SDD 七步法 | 对应 dsh 机制 |
| --- | --- | --- |
| `docs/north-star.md`（目标/非目标/成功指标，含"人审契约机审代码"第一原则） | Step 0 北极星 | 根 AGENTS.md 的 standing orders |
| `docs/glossary.md`（含禁用同义词列） | Step 1 术语表 | docs 层的术语纪律 |
| `docs/adr/`（INDEX + 9 份 ADR，append-only + Supersedes 规则已写入 INDEX） | Step 2 ADR | Agent Notes（弱化版） |
| 10 个 `solomap-kit-*` Skill（覆盖 规划→Spec→执行→复核→关闭→复盘 全生命周期） | Step 6 Skills | `.agents/skills/` |
| 8 状态机 + 三道门禁（创建/完成/关闭），MCP 层硬校验 | Step 3 Rules 的「编译产物」 | verify-* 门禁（运行时版） |
| 证据与完成标准精确匹配（ADR-0005）、证据类型谱系（ADR-0007） | 检查层 | 「验证世界而非自述」 |
| 事件溯源 `events.jsonl`（seq + SSE 重连 + 审计查询） | — | session log 事件溯源 |
| 卡片级 `DecisionRecord`（`record_decision` 工具） | — | Agent Note 的卡片粒度类比 |
| Handoff 机制（`.solomap/handoffs/`） | — | — |
| `solomap-kit-reflect`（复盘→改进卡片，已含"复核打回原因反哺对齐层"逻辑） | 闭环反哺 | postmortem 的雏形 |
| spec-changes 目录（Spec 变更留痕） | — | — |
| 发现项机制（Discovery → promote/dismiss） | — | — |

### 2.2 缺口清单（后文逐条展开）

1. ADR 模板缺「被否决的备选方案」必填节。
2. ADR 生命周期靠 INDEX.md 手工维护，无机械校验；无「proposed → implemented 时正文从未来时改写为现在时」的规则。
3. 无 postmortem 概念；reflect 只产出改进卡片，不产出「失效分析 + 护栏链接」文档。
4. 无「黄金样本卡片 / 参考实现手册」概念。
5. 无「缺陷类别规则」文档（defensive patterns）；踩过的坑只留在事件流里，没有提炼成强制阅读层。
6. Spec 模板未要求声明「最小验证证据」（验证方式与变更面匹配）。
7. 关闭门禁未要求「非平凡变更必须关联决策记录」。
8. 无 docs 层的机械校验脚本（ADR 状态一致性、术语禁用词扫描等），检查层全部压在运行时 MCP 门禁上。
9. 「对齐层 / 检查层」双层叙事未显式化，新机制无处归类。
10. Digest 的「归档即冻结」语义未明文规定。

---

## 3. dsh 机制深度拆解

以下每条按「机制 → 实际证据 → 设计理由 → 与 SoloMap 的关系」展开。

### 3.1 Agent Notes：目录即生命周期的决策记录系统

**机制**：每个决策一个文件，路径编码两个轴：`{lifecycle}/{class}/yyyy-mm-dd-topic.md`。

- **Lifecycle 四态**，文件随状态在目录间移动：
  - `proposed/`：实施前评审的提案；
  - `implemented/`：已上线的决策，**必须与现实保持同步**——代码挪了文件、改了包名、换了默认值，笔记在同一次变更里就地更新（只改事实：路径/名称/结构，不改决策本身）；
  - `rejected/`：被否决的提案，冻结保留，仅当其理由能防止「诱人的、有意义的错误」重演；否则完整删除（英文/中文/sidecar 三元组一起删）；
  - `archived/`：已实施但未来指导价值低的记录移入，**永久冻结**——不可编辑、不可翻译、不可视为当前行为的权威来源；门禁跳过归档文件的出站链接；归档动作只允许四处内容变更（移三元组、保留 `Status: implemented`、插入 `Archived: YYYY-MM-DD` 行、修复入站链接）。
- **Class 闭集**：`feature / bug-fix / simplification / architecture / process / testing`，由 `scripts/agent-note-tree.ts` 维护权威集合，分类门禁拒绝其他目录。注意**刻意没有 `refactor`**——因为与 `simplification` 重叠，而 simplification 的判别式「可观察行为是否改变」已覆盖它。
- **刻意不设 INDEX.md**：活跃树就是工作清单，浏览目录或全文搜索即可；有一篇专门的 Agent Note（`2026-07-19-remove-generated-agent-note-index.md`）记录了这个决策的理由——集中索引是第二事实源，必然漂移。

**实际证据**：截至 dsh 仓库 commit `47f943859b`（2026-08-13），库存为 proposed 25 篇 / implemented 506 篇 / rejected 11 篇 / archived 142 篇，全部带中英双语 + i18n sidecar 三元组。（数量为时点快照，仅用于反映规模级别，会随仓库演进过期。）

**设计理由**：路径即状态，使「状态与内容不一致」成为机械可检查项；`verify-agent-note-format.ts` 强制 `Status:` 行语法与所在目录一致（`rejected` 的状态行必须携带一行否决理由，因为「否决的结论是读者来这份文件要找的事实」）。执行方式分层〔dsh 实证〕：门禁机械校验目录/状态/章节结构与 Markdown 链接存活；而「正文事实是否与现实一致」由 `implemented/AGENTS.md` 的同步义务 + 评审维持，dsh 自身也无机械判定。

**与 SoloMap 的关系**：SoloMap 的 ADR 用 `INDEX.md` 手工维护「生效/已提议/已废弃」三态表格——这正是 dsh 判定会漂移的模式。⚑ 决策点：SoloMap 规模小（9 份 ADR），INDEX 的总览价值可能仍大于漂移风险；可选方案见 §5.1 A5。

### 3.2 Alternatives considered 必填：防止重复争议

**机制**：每篇 Agent Note 必须携带 `## Alternatives considered`，每个真实的备选方案一段（粗体开头）或一个 `### Why not <X>?` 子节，说明它为什么输了。dsh 的原话：

> A decision recorded without what it beat invites re-litigation — the failure Agent Notes exist to prevent.
> （不记录「击败了谁」的决策会引来重新争议——这正是 Agent Note 存在要防止的失败。）

配套规则：**Alternatives are recorded, never invented**（只记录真实考虑过的，绝不事后编造）。2026-07-05 之前无法重建备选方案的旧笔记，携带一行精确的祖父豁免注释，门禁只对旧文件接受该注释——宁可诚实地留一个缺口，也不伪造理由。

**实际证据**：`2026-07-05-uniform-agent-note-format.md` 自身就是范例——8 个被否决的备选方案逐一列出（全刚性模板 / 只做头部归一 / 无 Status 行 / 带日期状态 / 裸 H1 / `What we give up` 收尾 / 无门禁的约定 / 独立 FORMAT.md），每条一句话说清为什么输。

**与 SoloMap 的关系**：SoloMap ADR 模板目前是「背景/决策/后果」三段式，无备选方案节。`DecisionRecord`（卡片级决策）同样没有 alternatives 字段。这是**全文成本最低、价值最高的借鉴点**。

### 3.3 生命周期移动 = 正文重写（proposed → implemented）

**机制**：文件在 lifecycle 目录间移动时，必须在同一次变更中把正文改写满足目标目录的骨架，否则门禁失败：

- `proposed/` 骨架：`## Problem` → `## Proposal` →（自由技术节）→ `## Alternatives considered` → `## Acceptance criteria` → `## Risks`（允许未来时——计划、迁移步骤、开放问题）。
- `implemented/` 骨架：`## Problem` → `## Decision`（**现在时**描述已上线现实）→（自由技术节）→ `## Alternatives considered` → `## Consequences`（记录代价**和**收益）。提案时代的标题被门禁明文拒绝：`## Proposal`、`## Plan`、`## Migration plan`、`## Acceptance criteria` 不得出现（理由：这些是 spec-speak，已上线的东西不需要「应该」）。
- `rejected/`：冻结提案原文，只改 Status 行。

**设计理由**：防止「提案通过了但正文永远停留在计划态」的腐烂；移动时刻就是还债时刻，而不是无人追踪的延期清理。

**与 SoloMap 的关系**：这精确映射到 SoloMap 的 **Spec → Digest** 关系。Spec 是计划态（未来时），Digest 是交付态（现在时）。目前 digest 由 `generate_digest` 生成，但没有「必须用现在时描述实际交付、禁止照抄 spec 计划」的明文契约。⚑ 可在 digest 生成规则/skill 中加入这条改写义务。

### 3.4 第一戒律：非平凡变更必须同 PR 携带 Agent Note

**机制**（根 AGENTS.md 原文）：

> Every non-trivial change MUST add or update at least one Agent Note in the same PR. A change is non-trivial when it alters behavior, architecture, a contract shared across files or packages, process or tooling, testing strategy, an on-disk, wire, or configuration format, or another decision a maintainer may reasonably revisit.

「非平凡」的定义列举得非常具体（行为、架构、跨文件契约、流程工具、测试策略、落盘/线上/配置格式、或任何维护者可能合理重访的决策）。更新「已经拥有该决策的笔记」即满足规则，禁止重复造新笔记；纯机械/局部编辑豁免。code-review skill 把「PR 实现了 proposed 笔记时，必须在同一 diff 里移动并重写为现在时」列为人工检查项。

**执行方式**〔dsh 实证〕：这条戒律**没有机械门禁**——`verify-agent-note-format.ts` 只校验已存在笔记的结构与路径，无法判断「某个 diff 是否非平凡却缺笔记」；后者由评审约定与 review skill 承担。

**与 SoloMap 的关系**：SoloMap 的对应物是「卡片关闭门禁」。目前关闭门禁 = 完成检查通过 + 复核 pass + digest 已生成。可以增加一条：**对 architecture/contract 类卡片，关闭时必须存在关联的 DecisionRecord 或 ADR 引用**。这把 dsh 靠 CI+review 维持的戒律变成 SoloMap 的 MCP 运行时硬门禁——比 dsh 的实现更彻底，且完全符合「人审契约、机审代码」第一原则（ADR-0006）。⚑ 决策点：哪些卡片类型/标签触发此门禁，需用户定。

### 3.5 门禁哲学：机械可检查 → 必须接入门禁 → 证明拦得住

**机制**：dsh 有约 20 个 `verify-*` 脚本（格式、分类、归档冻结、双语配对、链接活性、字数预算、Markdown 不换行、mermaid、JSDoc 覆盖……），由 `run-gates.ts` 聚合成 `doc-sync` 等模式。根 AGENTS.md 的要求是：

> Wire mechanically checkable invariants into an executed top-level gate and prove each changed acceptance path rejects an invalid case.

三个要点：(1) 凡是机械可检查的不变量，必须变成被执行的门禁，不靠评审记忆；(2) 门禁要有「负样本证明」——故意构造非法案例，看它红；(3) 用窄的、有理由的豁免，而不是全局禁用规则。

**实际证据**：`verify-agent-note-format.ts` 把 §3.1-3.3 的所有机械条款（首行 `# Agent Note: `、第 2 行空、第 3 行状态语法、各生命周期必备/禁备标题、祖父注释的日期门槛、围栏代码块内的格式 token 不算文档结构）全部编码。

**与 SoloMap 的关系**：SoloMap 的检查层全部在运行时（MCP 状态机、spec 门禁、证据精确匹配），但 **docs 层（docs/adr、docs/glossary、docs/north-star）没有任何机械校验**。以下三条是〔提案〕——由 dsh 的门禁哲学推导，但 dsh 并无这些具体检查的先例（dsh 刻意无 ADR INDEX，也无术语 grep 门禁），其误报率与维护成本未经任何仓库验证：
- ADR 状态一致性：INDEX.md 表格 ↔ 各 ADR 文件状态行 ↔ Supersedes 引用闭合；
- 术语禁用词扫描：grep 禁用同义词列，扫 `server/`、`src/`、`skills/`、`docs/`（豁免 glossary 自身）；
- Spec 门禁已有（MCP 强制），可补「Spec 引用的 ADR 编号必须存在且生效」。
这些可以是一个轻量 `scripts/verify-docs.mjs` 挂进既有 `.woodpecker.yml` CI，不需要 dsh 那样的 20 脚本规模。

### 3.6 文档分层：one home per fact

**机制**：dsh 的 `docs/AGENTS.md` 定义了一张 tier 表，每个事实有且只有一个家，其他地方只放链接：

| Tier | 职责 | 明确排除 |
| --- | --- | --- |
| 根 AGENTS.md | 每 session 都需要的 standing orders，每条 1-3 行并链接到其家 | 故事、示例、从链接的家复述的任何内容 |
| 子树 AGENTS.md | 该子树特有的规则 | 根文件已有的仓库级规则 |
| architecture.md | 有序地图：组合、核心包、循环、接缝、扩展点 | 类型定义（→subsystems）、决策理由（→Agent Notes）、实现状态标注 |
| subsystems/ | 每子系统一页参考：类型定义与语义 | 行为叙事（→architecture.md） |
| Agent Notes | 决策记录：why、放弃了什么、所需验证 | 迁移计划、验收清单（一旦上线） |
| postmortem/ | 事故故事——唯一允许 war-story 叙事的层 | — |
| cookbook/ | 带编号验证步骤的 how-to | 设计理由（→链接的 Agent Note） |
| 包 README | 包级契约：配置、语义、限制、扩展点 | JSDoc 复述、生成目录复述 |

配套 **slop checklist**（淤积清单），在任何文档里猎杀：同一规则多处安家、叙事历史（"previously/now/no longer"）、实现状态标注、手工复述的目录、推理过程 transcript、段落墙、强调通胀、implemented 笔记里的 spec-speak。

**与 SoloMap 的关系**：SoloMap 的文档现状：`DESIGN.md`（大而全）+ `README.md` + `USAGE_MANUAL.md` + `docs/{north-star,glossary,adr}` + `LOOP_ENGINEERING_COMPARISON.md` / `QODERWAKE_*.md` 等历史调研文档散落根目录。存在分层不清的风险（DESIGN 与 README/USAGE_MANUAL 的边界、调研文档的归宿）。可借鉴一个轻量版 placement 规则表（见 §5.6）。

### 3.7 Postmortem：三条件 + 执行摘要 + 护栏链接

**机制**（`docs/postmortem/README.md`）：

- **写入条件**（三个同时满足）：
  - **subtle**：机制非显然，一个细心的工程师会重新艰难地推导一遍；
  - **systemic**：它逃逸的原因是测试/工具/约定的缺口，不是一次性笔误；
  - **costly to rediscover**：花了真实调试时间，且还会再花。
- **与 Agent Note 的界限**：Agent Note 记录「深思熟虑的设计决策及其被否决的备选」；postmortem 是后视的失效记录——什么坏了、机制是什么、**为什么每一道安全网都没拦住**、加了什么具体护栏让这类 bug 下次响亮地失败。
- **格式**：开篇必须是 Executive summary——一段话让忙的读者 30 秒吸收（什么坏了 + 根因 + 为什么逃逸 + 持久教训），然后才是 Summary / Timeline / Root cause / Guardrails。末尾链接它催生的护栏（测试、AGENTS.md 规则、ADR）。

**实际证据**：仅 4 篇（0001-0004），说明门槛被真实执行——不是每个 bug 都写。例：0001「ACP server 一连就崩：default export 丢了 inject」，催生了「真实入口路径测试」这条测试政策（testing.md 明文引用该 postmortem）。

**与 SoloMap 的关系**：`solomap-kit-reflect` 目前产出「改进卡片」，但缺少「失效分析文档」这一产物类型。映射关系：reflect 发现同一类复核打回原因反复出现（systemic）、机制非显然（subtle）、调试费时（costly）时 → 写 `docs/postmortem/NNNN-<slug>.md` → 链接到它催生的护栏（新 ADR / 新门禁 / Spec 模板修改）→ 同时生成改进卡片跟踪护栏落地。这是 reflect skill 的直接增强，且三条件可直接写入 skill 文案作为判断标准。

### 3.8 Defensive patterns：缺陷类别规则文档

**机制**：`docs/defensive-patterns.md` 把「实际上线过或差点上线的缺陷类别」提炼成规则，每条一段：规则名 + 缺陷类别描述 + 防复发规则。要求「写生命周期、并发、子进程、拆卸代码前必读」。当前 7 条，示例：

- **Report orthogonal outcomes independently**：一个结果可以同时是多个状态（进程可以超时 AND 退出码 0）。每个独立事实（`timedOut`、`signal`、`exitCode`）独立上报；永远不要把一个标志的报告嵌套在另一个的分支里。
- **Dispose must reach quiescence, not just request it**：发了 kill/abort 但在工作停止前就返回的拆卸会留孤儿。清理必须是 async 并 await 子进程退出；先关监听器注册表再杀，使迟到的完成保持静默。
- **Never hand untrusted output the ambient environment or predictable paths**：spawn 的命令拿擦洗过的 env（丢弃 `*KEY*`/`*SECRET*`/`*TOKEN*`）；临时文件用 0700 私有目录 + 随机名 + 独占打开。

**设计理由**：bug 修复只消除一个实例；缺陷类别规则消除一族实例。它是 postmortem 的下游沉淀物——postmortem 讲单个事故的故事，defensive patterns 把故事提炼成检查规则。

**与 SoloMap 的关系**：SoloMap 服务端是零依赖 Node（ADR-0001），并发锁、事件追加、JSON 解析、文件原子写正是同类高风险区。建议建立 `docs/defensive-patterns.md`（或并入 DESIGN.md 一节），由 postmortem 喂养；同时把它列为 `solomap-kit-execute-card` 处理服务端卡片时的强制阅读材料（写入 skill 文案）。

### 3.9 Cookbook：带编号验证步骤的 how-to

**机制**：`docs/cookbook/` 收录「如何添加一个工具/包/LLM 适配器」等操作手册。特征：
- 面向「第一次做这件事的人」的有序步骤；
- 每步带验证方法（编号 verify steps）；
- 设计理由不内联，链接到拥有该理由的 Agent Note；
- 指向一个生产级参考实现（如「`packages/shell/tool-bash` 是三个包的生产级范例」）。

**与 SoloMap 的关系**：SoloMap 的 skill 是给 Agent 的流程说明书；cookbook 是给人（和 Agent）看的「这类事在本项目应该怎么做」的参考。dsh cookbook 与 SDD 文章的「黄金样本手册」**部分同构**〔解读〕：两者都强调「规范文档 + 真实参考实现」，但 dsh 没有「第一张黄金样本」的遴选时机、没有手册生命周期、也没有「同类工作必须参照」的强制机制——完整闭环仅见于 SDD 文章。SoloMap 可引入完整版〔提案〕：一张代表性卡片（黄金样本卡）关闭后，由 close-card 或 reflect 沉淀 `docs/reference-features/<name>.md`，声明「本卡确立的契约（不可动）/ 可扩展点」，后续同类卡的 Spec 模板必须引用它。⚑ 是否引入「黄金样本卡」标签见 §5.4。

### 3.10 Skill 写作方式：guidance, not checklist + 证据门槛

**机制**：dsh 的 skill 普遍声明「This skill is guidance, not a complete checklist」，并包含：

- **强候选标准**（`dsh-find-simplifications`）：什么算强候选（有生产消费者缺失的证据、测试/文档是唯一消费者且行为不承重、两个表示镜像同一事实……）、什么算弱候选（改一个错别字、跑一次 knip、「看着复杂」但无调用点证据）；
- **证据义务**：每个候选必须分类消费者（生产语料/非生产语料/歧义语料）再动笔；
- **反面清单**：明确「不要做什么」（双胞胎适配器/双持久化后端是刻意设计，默认不得提议删除）。

`dsh-pre-push-checks` 的核心是**最小证据集选择**：

> There is no universal local baseline beyond the hooks. Every behavior change needs the narrowest available test or purpose-built check that would fail for its regression; add broader checks only for surfaces the diff actually reaches. … Do not manually repeat a passing check merely because commit or push follows.

并且把「测试选择」与「覆盖率选择」分开：`--coverage.include` 精确圈定受影响源文件。

`dsh-code-review` 的结构：Sources of truth 清单 → Blocking requirements（6 条硬性）→ Manual checks（13 类语义检查，每类一句话说清查什么）→ Reporting findings（缺陷/位置/影响/证据四要素；blocker 与建议分开；已被绿色门禁覆盖的问题直接省略）。

**与 SoloMap 的关系**：SoloMap 的 skill 偏「第 1 步/第 2 步」流程体，可吸收：
1. **`solomap-kit-review-card` 增加 blocking checks 清单**：dsh-code-review 的 manual checks 里有多条可直接翻译（意图与接口双侧追踪、执行策略的每条拒绝路径走到执行点、测试断言能因预期回归而失败而非复述实现、未被触及文件字节级不变——这条与 ADR-0005 完全同构）。
2. **`solomap-kit-execute-card` 增加「最小验证证据」义务**：Spec 的验证方式应与变更面匹配，不得「反正全量跑一遍」。
3. **`solomap-kit-discover` 增加强弱候选标准**：发现项目前靠 TODO/测试失败等机械信号，可加「什么不值得 promote」的反面标准，减少用户审阅噪音。

### 3.11 测试政策的证据哲学

**机制**（`docs/testing.md`），三条与 SoloMap 直接同构的原则：

1. **Verify the world, not the self-report**：e2e 断言重新执行命令或重新读文件；对 agent 自己输出的关键词探测会让作弊的 agent 通过。断言未触及的文件字节级不变。
2. **Test the real entry path**：产品可见的插件需要真实组合测试——手工 `ctx.plugin(...)` 抓不到「default export 顶替了 named export」这类加载失败（postmortem 0001 的教训）；发布的 bin 要用构建产物在纯 node 下跑。
3. **Line coverage is necessary, never sufficient**：100% 覆盖率证明行被执行过，不证明功能如发布形态工作；未覆盖的行常常是该删的死代码，而不是该补的测试。

另有「with-key 政策」：作为 DeepSeek 自家项目，真实 API 测试不配给——无 key 测试只证明管道通了，有 key 才证明 agent 对真实模型工作。最高价值的是 smoke：起真实示例、发一个 prompt、检查世界——它专杀「单测全绿、产品坏了」这一类。

**与 SoloMap 的关系**：SoloMap 的北极星成功指标已经写明「证据 100% 来自可机器验证的来源，不接受 Agent 自述」——这就是原则 1 的 SoloMap 表达。建议把这三条原则显式引用进 ADR-0007 的证据类型谱系，作为证据强弱排序的理论锚点（测试输出/外部命令结果/走查截图 > Agent 自述）；「真实入口路径」原则对 SoloMap 自身测试（MCP server 的 stdio/http 双入口）也有直接指导意义。

### 3.12 事件格式的演进纪律

**机制**：dsh 的 session log（同为 JSONL 事件溯源）有两条规则：
- 事件类型**默认 required-on-read**：不认识该类型的构建拒绝读这份日志；除非事件信封携带 `ignorable: true`；
- 只有结构性格式变更才 bump `SESSION_FORMAT_VERSION`；预发布期明确不承诺兼容（`SESSION_FORMAT_VERSION` 保持 0）。

**与 SoloMap 的关系**：SoloMap 的 `events.jsonl` 目前无版本/可忽略语义。随着 MCP 工具演进，事件类型会增加。借鉴：为事件格式定义 `formatVersion` 与「读取端遇到未知事件类型的行为契约」（拒绝 or 跳过），写进 ADR。⚑ 这是一个格式契约决策，宜早不宜迟——单人项目现在改成本极低。

### 3.13 「Model-visible ⟺ logged」原则

**机制**（根 AGENTS.md）：任何到达模型请求的内容，必须能从 session log 重建；新的模型可见输入需要新的 session 事件。

**与 SoloMap 的关系**：SoloMap 的同构表达是「**Agent 可见的上下文 ⟺ `.solomap/` 中已留痕**」。当前 handoff 机制、spec、决策记录都在践行它，但没有明文。建议作为一条设计原则写入 DESIGN.md 或新 ADR：任何注入 Agent 上下文的看板数据（卡片、证据、复核意见、handoff），都必须能从 `.solomap/` 重建；新增 Agent 可见输入（如新 MCP 查询工具返回的新字段）需要对应事件或数据落盘。这保证了「新会话无损接手」的北极星指标可机械验证。

### 3.14 归档冻结与合并规则（决策记录的卫生）

**机制**：dsh 对决策记录的「死亡方式」规定得极细：
- 归档 = 冻结：一旦封存，永不编辑/翻译/移动/删除，不作为当前行为的权威；
- 被完全取代的 implemented 笔记可以**合并**进当前拥有者笔记后删除，但合并前必须保全每一段独特的理由/备选/后果/所需验证，修复每个入站链接——「合并不得把旧文件改写成它的反面，也不得以 git 历史作为理由的唯一副本」；
- rejected 笔记只在「防止一个可信的错误」期间保留，否则删除——保留它不是收藏，是有保质期的事。

**与 SoloMap 的关系**：SoloMap 的 digest 和 ADR 可借鉴「冻结语义」：digest 生成后不可变（后续修订走新 DecisionRecord）；被 Supersede 的 ADR 只改状态行（已有此规则），可补「移入 `docs/adr/archived/` 子目录」的物理隔离。⚑ 优先级低，属于卫生项。

---

## 4. SDD 文章核心思想提炼

文章本身 SoloMap 已部分实践（docs/ 三件套的存在即证明），以下只提炼**尚未吸收或值得强化**的思想。

### 4.1 四层抽象模型与「对齐层 / 检查层」双层防线

文章的骨架模型：L1 共识层（北极星）→ L2 定义层（术语表 + ADR）→ L3 约束层（Rules）→ L4 执行层（代码），顺序不可逆。

双层防线：**对齐层**（北极星/术语/ADR/Rules/骨架/黄金样本，让 AI 大概率一次写对）与**检查层**（CI/Pre-commit/review-agent，让偶尔写错的进不了主干）。缺一不可：缺对齐层 → CI 每天拦 50 个 PR 团队崩溃；缺检查层 → 偶发跑偏直接污染主干。

关键洞察是 **CI 的覆盖面很窄**：术语不一致、选型漂移、分层违规、偏题 Feature、重复造轮子——CI 全都拦不住，必须靠对齐层预防 + review-agent 拦软违规。

**对 SoloMap 的意义**〔解读〕：SoloMap 的两层已经存在但没有被命名——对齐层 = 北极星/术语/ADR/Spec/Skill/完成标准软引导（ADR-0007）；检查层 = 状态机门禁/证据精确匹配/AI 复核/超时降级。显式命名后获得两个好处：(1) 新机制来了知道放哪层、该层该有什么强度；(2) reflect 的「打回原因反哺对齐层」逻辑（skill 里已有雏形）有了理论框架——**检查层拦截的每一次失败都是对对齐层的一次投票**。

**框架的边界**〔解读〕：这是分析框架而非物理定律，且 dsh 的实践恰好超出其假设——文章的「CI 拦不住软违规」表格针对的是通用 CI（lint/test/格式），而 dsh 把格式合规、分类闭集、链接存活、双语配对、字数预算等「软约束」全部编译成定做的 `verify-*` 静态门禁。也就是说，**两层之间的边界是可移动的：投入定做门禁，就能把一部分「只能靠对齐层预防的软违规」变成检查层的硬拦截**。SoloMap 的 docs 层校验设想（§5.2）正是沿这个方向的移动。

### 4.2 Rules vs Memory 的分工

文章最容易搞混的一对：**Rules 是「做的时候不能越过哪些线」（约束、强制），Memory 是「项目里有哪些东西」（共识、事实）**。硬禁忌/命名/分层 → Rules；领域术语/技术栈元信息/北极星 → Memory。Rules 里只用 `@` 引用事实源，**只引用不拷贝**（所有激活 rule 加起来有 10 万字符红线）。冲突时 Rules 优先。

四种 trigger 分层：始终生效（3-5 条全局合规）/ 指定文件生效（glob 命中才加载，模块级约定）/ 模型决策（AI 按场景描述自判）/ 手动引入（特殊任务模板）。

**对 SoloMap 的意义**：SoloMap 把硬约束编译进了 MCP server（状态机/门禁），这比 Rules 更强；但**目标项目侧**的 `.qoder/rules/` 目前是空白。`solomap-kit-init` 可以为接入项目生成推荐的 rules 模板：
- 始终生效：`north-star-compliance`（产出可溯源到 @docs/north-star.md）、`glossary-compliance`（命名用 @docs/glossary.md 英文名）、`adr-compliance`（选型以 @docs/adr/INDEX.md 为准）；
- 指定文件生效：如 `solomap-board-writes`（凡写 `.solomap/**` 必须走 MCP 工具，禁止手改 board.json）；
- 这正是 SDD 文章 Step 3 在 SoloMap 生态的落地形态——SoloMap 不只要管理任务，还应该**为被管理项目生成对齐层资产**。⚑ 方向决策：init 生成 rules 模板是否是 SoloMap 的职责边界内（对照非目标「不做代码生成器」——但生成的是规则而非业务代码，需用户拍板）。

### 4.3 黄金样本与「版本迭代不扩脚本」

文章 Step 5：第一个真实业务切片（黄金样本）把前五步跑通一遍，暴露契约漏洞反哺上游；完成后沉淀**实现手册**（`docs/reference-features/`），声明「本 Feature 确立的契约（不可动）/ 可扩展点」；后续所有同类 Feature 照此复制，「同类 Feature 必参照手册」写成指定文件生效 Rule。

案例项目的理想结局：V2-V4.5 迭代**零新增脚本文件**，只扩 output 目录和配置——`legacy/` 目录始终不存在。

**对 SoloMap 的意义**：这是 SoloMap 缺失的概念。建议形态：
- 卡片层面：一种 `golden` 标签（或卡片类型），项目的第一张代表性卡标记为黄金样本；
- 产物层面：该卡关闭时，close-card/reflect 额外生成 `docs/reference-features/<slug>.md` 参考手册（确立的契约 + 可扩展点 + 踩过的坑）；
- 门禁层面：同类卡的 Spec 模板增加「参照的黄金样本」字段，review-card 复核时检查「是否偏离黄金样本确立的契约」。
这把 SoloMap 从「逐卡闭环」升级为「卡与卡之间的风格遗传」。

### 4.4 review-agent 拦截的五类软违规

文章给 review-agent 的拦截清单：违反 ADR / 绕过骨架契约 / 黄金样本漂移 / Rules 违规 / 术语不一致。「CI 管能不能编译运行，review-agent 管跟团队的契约对不对齐。」

**对 SoloMap 的意义**：`solomap-kit-review-card` 正是这个角色，且 skill 里已有按违规类别（adr/glossary/contract/criteria）统计打回原因的逻辑。可直接吸收这张五类清单作为 Inspector 的标准检查类目，与 §3.10 的 dsh-code-review manual checks 合并成一份「复核检查手册」。

### 4.5 其他零散但精准的点

- **「AI 是每次对话都零记忆的新员工」**：传统软工文档是可选品（人会去看），AI 时代是必选品——「规则的物化密度」从可选变必选。这是 SoloMap 整个项目的存在论依据，值得引用进 DESIGN.md 的动机部分。
- **Skill/Subagent 沉淀时机**：重复 ≥3 次再固化，早了没素材、晚了重复劳动。SoloMap 自身 skill 的演进可遵循同一节奏。
- **Token 经济**：拍板/出方案用强模型，执行用轻量模型。对 `solomap-kit-main-loop` 的模型选择策略有参考价值（规划卡用强模型、执行卡用轻量模型）。
- **七步法的人机分工**：人做北极星/术语/ADR/骨架/黄金样本 review/Memory 维护；Agent 按 Rules 产代码、按 Spec 执行、按 Skill 走流程。与 SoloMap 的 ADR-0006 完全一致，互相印证。

---

## 5. 融合建议清单

按「建议落地形态」分组，每条标注成本/价值与是否需要拍板（⚑）。**本章全部为〔提案〕**：即使灵感来自 dsh 实证机制，落地形态本身均无 dsh 先例背书。

### 5.1 ADR 体系增强（对应 §3.1-3.4）

| # | 建议 | 落地形态 | 成本/价值 |
| --- | --- | --- | --- |
| A1 | ADR 模板增加 `## 已否决的备选方案` 必填节，写明「只记录真实考虑过的，不事后编造」 | 改 ADR 模板 + 既有 9 份 ADR 能补则补、补不了加豁免注释（学 dsh 的祖父条款） | 成本极低 / 价值最高 |
| A2 | Spec 模板「设计与方案」节同样增加「已否决的备选方案」子节 | 改 `solomap-kit-spec` 的模板 | 极低 / 高 |
| A3 | `record_decision` 工具参数增加可选 `alternatives` 字段 | MCP 工具 schema 扩展（向后兼容） | 低 / 中 |
| A4 ⚑ | 非平凡卡片关闭门禁：architecture/contract 类卡片关闭时必须存在关联 DecisionRecord 或 ADR 引用 | 状态机/关闭门禁增强 + 卡片类型约定 | 中 / 高（把 dsh 靠纪律维持的戒律变成硬门禁） |
| A5 ⚑ | ADR 生命周期物理化：`docs/adr/{active,proposed,archived}/` 子目录，或维持 INDEX 但加校验脚本 | 二选一；单人项目 INDEX 总览价值仍在，建议「保留 INDEX + 加一致性校验」 | 低 / 中 |
| A6 | digest 生成契约补「现在时义务」：digest 描述实际交付（现在时），禁止照抄 spec 的计划态措辞 | 改 `generate_digest` 文档/skill 文案 | 极低 / 中 |

### 5.2 Docs 层机械校验（对应 §3.5）

> 再次提醒：以下三条检查均为本报告的〔提案〕，dsh 无对应先例；误报率与维护成本未经验证，建议先小范围试点再门禁化。

新增一个轻量 `scripts/verify-docs.mjs`（挂入 `.woodpecker.yml`），只做三件机械可检的事：

1. **ADR 一致性**：INDEX 表格 ↔ 文件状态行 ↔ Supersedes 引用闭合（被 Supersede 的文件状态行必须已改）；
2. **术语禁用词扫描**：glossary 禁用同义词列作为 grep 模式，扫 `server/ src/ skills/ docs/`，豁免 glossary 自身与历史调研文档；
3. **Spec 引用闭合**：`.solomap/specs/*.md` 中引用的 ADR 编号必须存在且未废弃。

配套纪律（写入贡献文档）：**每个门禁合并前必须构造一个负样本证明它会红**（dsh 的 prove-it-rejects 原则）。成本中 / 价值高——把检查层从运行时延伸到 docs 层，且完全符合「机审代码」原则。

### 5.3 Reflect 升级：postmortem + defensive patterns（对应 §3.7、§3.8）

| # | 建议 | 落地形态 |
| --- | --- | --- |
| C1 ⚑ | `solomap-kit-reflect` 新增产出类型：当失效满足三条件（subtle/systemic/costly）时写 `docs/postmortem/NNNN-<slug>.md`，格式 = 执行摘要开头 + Summary/Timeline/Root cause/Guardrails + 护栏链接 | 改 reflect skill 文案 + 建目录与编号约定 |
| C2 | 新建 `docs/defensive-patterns.md`，由 postmortem 喂养；execute-card 处理 server/ 卡片时列为强制阅读 | 文档 + skill 文案各一行引用 |
| C3 | reflect 的统计逻辑已有「打回类别反哺对齐层」，补一条规则文案：**检查层拦截的每一次失败都是对对齐层的一次投票**——同一类别打回 ≥2 次即触发对齐层修订卡（ADR/Rules/术语/Spec 模板） | skill 文案 |

### 5.4 黄金样本机制（对应 §4.3、§3.9）

| # | 建议 | 落地形态 |
| --- | --- | --- |
| D1 ⚑ | 新增卡片标签 `golden`（或类型），项目的代表性首卡标记为黄金样本 | board schema 扩展（向后兼容的标签） |
| D2 | 黄金样本卡关闭时生成 `docs/reference-features/<slug>.md`：「本卡确立的契约（不可动）/ 可扩展点 / 踩过的坑」 | close-card skill 增强 |
| D3 | Spec 模板增加「参照的黄金样本」可选字段；review-card 复核清单加「是否偏离黄金样本契约」 | spec skill + review skill 文案 |

### 5.5 Skill 文案增强（对应 §3.10、§3.11、§4.4）

| # | 建议 | 落地形态 |
| --- | --- | --- |
| E1 | `solomap-kit-review-card` 增加 blocking checks 手册（吸收 dsh-code-review 的 manual checks + SDD 五类软违规）：接口双侧追踪、每条拒绝路径走到执行点、测试断言能因预期回归而失败、未触及文件字节级不变、ADR/glossary/黄金样本/Spec 四类契约对齐 | review skill 重写检查章节 |
| E2 | `solomap-kit-execute-card` 增加「最小验证证据」义务：验证方式与变更面匹配；已通过的证据不因流程动作重复索取 | execute skill 文案 |
| E3 | `solomap-kit-discover` 增加强弱候选标准（什么值得 promote、什么是噪音） | discover skill 文案 |
| E4 | ADR-0007 证据谱系引用三条原则锚点：验证世界而非自述 / 真实入口路径 / 覆盖率必要不充分 | ADR 增补 |
| E5 ⚑ | main-loop 增加模型选择策略建议：规划/spec 阶段强模型、执行阶段轻量模型 | main-loop skill 文案 |

### 5.6 文档分层与叙事（对应 §3.6、§4.1）

| # | 建议 | 落地形态 |
| --- | --- | --- |
| F1 | DESIGN.md 或 README 增加一张轻量 placement 表：bug/失效 → postmortem；决策理由 → ADR；操作流程 → skill/cookbook；契约 → DESIGN.md；项目共识 → north-star；命名 → glossary；历史调研 → docs/research/ | 文档 |
| F2 | 根目录历史调研文档（`LOOP_ENGINEERING_COMPARISON.md`、`QODERWAKE_*.md`）移入 `docs/research/` 并在来源处留链接 | 目录整理 |
| F3 | DESIGN.md 显式命名「对齐层 / 检查层」双层防线，把既有机制归类入层 | DESIGN.md 增节 |
| F4 | DESIGN.md 动机部分引用「AI 是每次对话零记忆的新员工，规则物化密度从可选变必选」 | DESIGN.md 增句 |

### 5.7 格式契约（对应 §3.12、§3.13）

| # | 建议 | 落地形态 |
| --- | --- | --- |
| G1 ⚑ | 新 ADR：`events.jsonl` 格式版本与未知事件类型的读取端行为契约（建议：默认拒绝 + 信封级 `ignorable` 豁免） | ADR + 后续 MCP 实现卡 |
| G2 ⚑ | 新 ADR：「Agent 可见 ⟺ 已落盘」原则——任何注入 Agent 上下文的看板数据必须可从 `.solomap/` 重建 | ADR |
| G3 | digest 冻结语义明文：digest 生成后不可变，修订走新 DecisionRecord | DESIGN.md 或 ADR 一句 |

### 5.8 init 为被管理项目生成对齐层资产（对应 §4.2）

⚑ 方向决策（需拍板，涉及产品边界）：`solomap-kit-init` 除创建 `.solomap/` 外，可选生成目标项目的 `.qoder/rules/` 模板三件套（north-star-compliance / glossary-compliance / solomap-board-writes）。这超出「任务追踪」进入「项目对齐层资产生成」，与北极星非目标「不做代码生成器」的边界需要用户裁决——生成的不是业务代码而是规则文本，但确实是「生成」。

---

## 6. 明确不建议照搬的

| dsh 做法 | 不照搬的理由 |
| --- | --- |
| 双语 i18n 机制（每文档三文件 + pairing 门禁） | SoloMap 单人中文项目，无双语消费者 |
| 字数预算门禁（doc-budgets.manifest.json） | 文档量小，靠 F1 的 placement 表 + 人工即可；可留存思想「超限先搬家再精简最后才抬预算」 |
| ~20 个 verify 脚本的全量门禁栈 | 只取 §5.2 的三条高价值校验；规模按真实漂移风险增长，不按 dsh 的存量抄 |
| Agent Note 无 INDEX 的决策 | dsh 有 100+ 篇笔记，INDEX 必漂移；SoloMap ADR 仅 9 份，INDEX 的总览价值大于漂移风险（用校验脚本兜住漂移即可） |
| cookbook 独立目录 | 并入 D2 的 `docs/reference-features/` 一层即可，不再分 cookbook/reference 两层 |
| rejected 笔记三元组删除规则 | SoloMap 无三元组；只取「rejected 记录有保质期，不再防错就删」的卫生观 |
| 快照测试体系（snapshot record/replay） | dsh 是 Agent harness，模型输出是其产品表面；SoloMap 的产品表面是看板 API/UI，常规单测+走查截图已够 |

---

## 7. 建议的落地顺序（供拍板后卡片化）

> 前置提醒：本节是实施候选清单而非实施指令。落地前先按证据等级分拣——标〔dsh 实证〕的机制可直接采用；标〔提案〕的逐条过审；标〔待验证〕的（如事件溯源辅助文档同步）必须先做小范围试点。

按「价值/成本」排序，每组可独立成卡：

1. **第一组（纯文档，立即）**：A1、A2、A6、E4、F3、F4、G3——模板与叙事补齐，零代码。
2. **第二组（skill 文案，低成本）**：E1、E2、E3、C3——review/execute/discover/reflect 四个 skill 的检查手册升级。
3. **第三组（校验脚本）**：§5.2 的 verify-docs.mjs 三条校验 + 负样本证明。
4. **第四组（需拍板 ⚑）**：A4（关闭门禁加决策记录要求）、A5（ADR 生命周期形态）、C1（postmortem 引入）、D1-D3（黄金样本）、E5（模型选择策略）、G1/G2（两条新 ADR）、§5.8（init 生成 rules 模板）。

---

## 附录 A：关键文件索引

**dsh 侧**（均相对 `~/code/projects/deepseek-harness/`）：

- `AGENTS.md` — 根约定全集（Agent Note 戒律、测试政策、注册即 effect 等）
- `.agents/notes/README.md` — Agent Note 完整契约
- `.agents/notes/implemented/AGENTS.md` — implemented 同步义务
- `.agents/notes/implemented/process/2026-07-05-uniform-agent-note-format.md` — 格式决策的范例笔记（含 8 条被否决备选）
- `.agents/notes/implemented/process/2026-07-19-remove-generated-agent-note-index.md` — 无 INDEX 决策
- `docs/AGENTS.md` — 文档分层 + 字数预算 + slop checklist
- `docs/defensive-patterns.md` — 7 条缺陷类别规则
- `docs/testing.md` — 测试分层与证据哲学
- `docs/postmortem/README.md` + `0001-0004` — postmortem 标准与实例
- `docs/cookbook/adding-a-tool.md` — cookbook 范例
- `.agents/skills/dsh-pre-push-checks/SKILL.md` — 最小证据集选择
- `.agents/skills/dsh-code-review/SKILL.md` — 复核 blocking/manual checks 结构
- `.agents/skills/dsh-find-simplifications/SKILL.md` — 强弱候选标准
- `scripts/verify-agent-note-format.ts`、`scripts/doc-budgets.manifest.json`、`scripts/run-gates.ts` — 门禁实现

**SoloMap 侧现状**：

- `DESIGN.md`（架构总览）、`docs/north-star.md`、`docs/glossary.md`、`docs/adr/{INDEX.md,0001-0009}`
- `skills/solomap-kit-*/SKILL.md` × 11（含 README）
- `.solomap/`（board.json、events.jsonl、runs/、evidence/、reviews/、digests/、specs/、handoffs/、spec-changes/、issues/、snapshots/）
