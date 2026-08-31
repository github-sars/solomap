'use strict';

/**
 * 工具单表定义：每个 MCP 工具的 name / REST route / 写标记 / schema / handler
 * 只在这里定义一次。listTools、callTool、isWriteTool、HTTP apiMap、
 * mcp-proxy 的 TOOL_ROUTE_MAP 全部由此派生，杜绝多处手工同步漂移。
 */

const path = require('path');
const {
  CARD_STATUSES, CARD_TYPES, CARD_PRIORITIES,
  REVIEW_RESULTS, EVIDENCE_TYPES,
  HANDOFF_TYPES, ISSUE_TYPES, ISSUE_SEVERITIES,
  CARD_MODES,
} = require('./constants');
const { loadBoard, initProject, nowIso, ensureDir } = require('./storage');
const { readEvents, hasArchivedEvents } = require('./event-store');
const { resolveProjectDir, loadRegistry, saveRegistry, autoDiscoverProjects } = require('./project-resolver');
const discovery = require('./discovery');
const ops = require('./operations');

/** register_project：解析并校验目标路径必须位于根目录内 */
function resolveRegisterPath(ctx, rawPath) {
  const absPath = path.isAbsolute(rawPath) ? rawPath : path.join(ctx.rootDir, rawPath);
  const resolved = path.resolve(absPath);
  const resolvedRoot = path.resolve(ctx.rootDir);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`注册路径超出根目录范围: ${rawPath}`);
  }
  return resolved;
}

const TOOLS = [
  {
    name: 'solomap.list_projects',
    route: 'projects',
    write: false,
    description: '列出所有已注册项目及其健康状态（仅在多项目模式生效）',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      if (ctx.mode === 'single') {
        const board = loadBoard(ctx.projectDir);
        return [{
          name: path.basename(ctx.projectDir),
          displayName: board.projectName,
          path: ctx.projectDir,
          health: ops.computeProjectHealth(ctx.projectDir),
        }];
      }
      autoDiscoverProjects(ctx.rootDir);
      const reg = loadRegistry(ctx.rootDir);
      return reg.projects.map((p) => {
        const board = loadBoard(p.path);
        return { ...p, displayName: board.projectName, health: ops.computeProjectHealth(p.path) };
      });
    },
  },
  {
    name: 'solomap.get_dashboard',
    route: 'dashboard',
    write: false,
    description: '获取多项目红绿灯仪表盘数据',
    inputSchema: { type: 'object', properties: {} },
    handler(ctx) {
      const list = TOOLS_BY_NAME.get('solomap.list_projects').handler(ctx, {});
      const overall = { red: 0, orange: 0, yellow: 0, green: 0 };
      for (const p of list) overall[p.health.level] = (overall[p.health.level] || 0) + 1;
      return { projects: list, overall };
    },
  },
  {
    name: 'solomap.get_board',
    route: 'board',
    write: false,
    description: '获取看板数据，支持按状态过滤和分页',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '可选项目名/路径' },
        status: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: '按状态过滤' },
        limit: { type: 'number', description: '返回卡片数量上限' },
        offset: { type: 'number', description: '分页偏移' },
        fields: { type: 'array', items: { type: 'string' }, description: '只返回指定字段' },
      },
    },
    handler(ctx, params) {
      const dir = resolveProjectDir(ctx, params);
      return ops.getBoard(dir, {
        status: params.status,
        limit: params.limit,
        offset: params.offset,
        fields: params.fields,
      });
    },
  },
  {
    name: 'solomap.get_card',
    route: 'card/get',
    write: false,
    description: '获取单张卡片的完整数据',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.getCard(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.get_next_card',
    route: 'next',
    write: false,
    description: '推荐下一张应执行的卡片',
    inputSchema: { type: 'object', properties: { project: { type: 'string' } } },
    handler(ctx, params) {
      return ops.getNextCard(resolveProjectDir(ctx, params));
    },
  },
  {
    name: 'solomap.check_completion',
    route: 'check',
    write: false,
    description: '检查某卡片完成标准是否满足',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.checkCompletion(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.register_project',
    route: 'register',
    write: true,
    description: '在多项目模式注册新项目',
    inputSchema: {
      type: 'object',
      required: ['name', 'path'],
      properties: { name: { type: 'string' }, path: { type: 'string' } },
    },
    handler(ctx, params) {
      if (ctx.mode !== 'multi') throw new Error('register_project 仅在多项目模式可用');
      const reg = loadRegistry(ctx.rootDir);
      if (reg.projects.find((p) => p.name === params.name)) {
        throw new Error(`项目名已存在: ${params.name}`);
      }
      const absPath = resolveRegisterPath(ctx, params.path);
      ensureDir(absPath);
      initProject(absPath);
      reg.projects.push({ name: params.name, path: absPath, registeredAt: nowIso() });
      saveRegistry(ctx.rootDir, reg);
      return reg;
    },
  },
  {
    name: 'solomap.create_card',
    route: 'card/create',
    write: true,
    description: '创建新卡片，需提供 title、description、agentPrompt、completionCriteria 等。若目标项目存在北极星文档（docs/north-star.md），创建时会检测卡片与非目标的疑似冲突及与项目目标的关联性，命中嫌疑将阻断创建，需传 northStarOverride 显式越过',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        type: { type: 'string', enum: CARD_TYPES },
        priority: { type: 'string', enum: CARD_PRIORITIES },
        agentPrompt: { type: 'string' },
        completionCriteria: { type: 'array', items: { type: 'string' } },
        dependencies: { type: 'array', items: { type: 'string' } },
        mode: { type: 'string', enum: CARD_MODES, description: '卡片模式：standard（默认完整门禁）或 lightweight（简化门禁，仅限 chore/docs/bug + low/medium）' },
        northStarOverride: { type: 'string', description: '北极星冲突越过理由。仅在与用户讨论确认后使用，理由将记入卡片决策与事件日志；禁止未经用户确认自行越过' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      const dir = resolveProjectDir(ctx, params);
      initProject(dir);
      return ops.createCard(dir, params);
    },
  },
  {
    name: 'solomap.update_card',
    route: 'card/update',
    write: true,
    description: '更新卡片属性（title/description/priority/agentPrompt/completionCriteria 等）',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: { type: 'string' },
        patch: { type: 'object' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.updateCard(resolveProjectDir(ctx, params), params.cardId, params.patch || params);
    },
  },
  {
    name: 'solomap.move_card',
    route: 'card/move',
    write: true,
    description: '移动卡片到新状态，会按状态机校验流转合法性',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'status'],
      properties: {
        cardId: { type: 'string' },
        status: { type: 'string', enum: CARD_STATUSES },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.moveCard(resolveProjectDir(ctx, params), params.cardId, params.status);
    },
  },
  {
    name: 'solomap.cancel_card',
    route: 'card/cancel',
    write: true,
    description: '取消卡片（需提供原因，Backlog/Ready/Blocked 状态可取消）',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'reason'],
      properties: {
        cardId: { type: 'string' },
        reason: { type: 'string', description: '取消原因' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.cancelCard(resolveProjectDir(ctx, params), params.cardId, params.reason);
    },
  },
  {
    name: 'solomap.add_evidence',
    route: 'card/evidence',
    write: true,
    description: '为卡片添加证据（file_change/test_result/command_output/manual/screenshot）',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'type'],
      properties: {
        cardId: { type: 'string' },
        type: { type: 'string', enum: EVIDENCE_TYPES },
        description: { type: 'string' },
        data: { type: 'string' },
        criterion: { type: 'string' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.addEvidence(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.record_run',
    route: 'card/run',
    write: true,
    description: '记录 Agent 一次执行，包含命令、状态、touchedFiles、commit 信息',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: { type: 'string' },
        agentCli: { type: 'string' },
        command: { type: 'string' },
        status: { type: 'string' },
        outputSummary: { type: 'string' },
        touchedFiles: { type: 'array', items: { type: 'string' } },
        baseCommit: { type: 'string', description: '执行前基线 commit' },
        headCommit: { type: 'string', description: '执行后最新 commit' },
        workingBranch: { type: 'string', description: '工作分支（如 card/<cardId>）' },
        diffSummary: { type: 'string', description: '1-3 句话总结变更' },
        testCommands: { type: 'array', items: { type: 'string' }, description: '执行的测试命令' },
        testResults: { type: 'array', items: { type: 'object' }, description: '测试结果 [{command,status,summary}]' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.recordRun(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.close_card',
    route: 'card/close',
    write: true,
    description: '关闭卡片（需通过完成检查 + 复核 pass）',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.closeCard(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.request_review',
    route: 'card/review/request',
    write: true,
    description: '将卡片提交到 Review 状态',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.requestReview(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.write_review_result',
    route: 'card/review/write',
    write: true,
    description: '写入复核结果（pass / revise / needs_user_confirmation）',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'result'],
      properties: {
        cardId: { type: 'string' },
        result: { type: 'string', enum: REVIEW_RESULTS },
        comments: { type: 'string' },
        reviewer: { type: 'string' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.writeReviewResult(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.generate_digest',
    route: 'card/digest',
    write: true,
    description: '生成卡片摘要快照',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.generateDigest(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.write_spec',
    route: 'card/spec/write',
    write: true,
    description: '为卡片写入 Spec 文档（Markdown），保存到 .solomap/specs/<cardId>.md',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'content'],
      properties: {
        cardId: { type: 'string' },
        content: { type: 'string', description: '完整 markdown 内容' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.writeSpec(resolveProjectDir(ctx, params), params.cardId, params.content);
    },
  },
  {
    name: 'solomap.read_spec',
    route: 'card/spec/read',
    write: false,
    description: '读取卡片 spec 文档内容',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.readSpec(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.update_project_name',
    route: 'project/rename',
    write: true,
    description: '修改目标项目展示名（仅改 board.json 的 projectName）',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.updateProjectName(resolveProjectDir(ctx, params), params.name);
    },
  },
  {
    name: 'solomap.record_decision',
    route: 'card/decision/record',
    write: true,
    description: '记录一条决策（为什么选了方案 A 而非 B），用于跨 Agent 交接上下文',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'question', 'decision'],
      properties: {
        cardId: { type: 'string' },
        question: { type: 'string', description: '决策问题' },
        decision: { type: 'string', description: '最终决定' },
        reason: { type: 'string', description: '选择原因' },
        alternatives: { type: 'array', items: { type: 'string' }, description: '被否决的备选方案' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.recordDecision(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.list_decisions',
    route: 'card/decision/list',
    write: false,
    description: '获取某张卡片的所有决策记录',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.listDecisions(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.get_events',
    route: 'events',
    write: false,
    description: '获取事件历史（变更日志），支持按卡片/类型/序号过滤',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' },
        cardId: { type: 'string' },
        type: { type: 'string' },
        fromSeq: { type: 'number' },
        limit: { type: 'number' },
      },
    },
    handler(ctx, params) {
      const dir = resolveProjectDir(ctx, params);
      return {
        events: readEvents(dir, {
          cardId: params.cardId,
          type: params.type,
          fromSeq: params.fromSeq,
          limit: params.limit || 50,
        }),
        // 历史事件可能已轮转入归档文件，truncated=true 提示数据不完整
        truncated: hasArchivedEvents(dir),
      };
    },
  },
  {
    name: 'solomap.update_orchestration',
    route: 'card/orchestration',
    write: true,
    description: '更新卡片编排元数据（automationStatus/assignedRole/计数器/暂停原因等，字段按需使用）',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'patch'],
      properties: {
        cardId: { type: 'string' },
        patch: {
          type: 'object',
          description: '可含 automationStatus, assignedRole, currentRound, reviseCount, replanCount, retryCount, pauseReason, lastEscalationType, specVersion, workspaceInfo',
        },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.updateOrchestration(resolveProjectDir(ctx, params), params.cardId, params.patch || {});
    },
  },
  {
    name: 'solomap.write_handoff',
    route: 'card/handoff/write',
    write: true,
    description: '写入角色交接文档（Markdown），追加到 .solomap/handoffs/<cardId>/ 并更新 handoffIndex',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'role', 'type', 'content'],
      properties: {
        cardId: { type: 'string' },
        role: { type: 'string', description: '执行该操作的 Agent 角色标识' },
        type: { type: 'string', enum: HANDOFF_TYPES },
        content: { type: 'string', description: '完整 markdown 内容' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.writeHandoff(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.read_handoff',
    route: 'card/handoff/read',
    write: false,
    description: '读取卡片交接文档，可按角色过滤，返回 { id, role, type, createdAt, content }[]',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: { type: 'string' },
        role: { type: 'string', description: '按角色过滤' },
        limit: { type: 'number', description: '返回最近 N 条' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.readHandoff(resolveProjectDir(ctx, params), params.cardId, {
        role: params.role,
        limit: params.limit,
      });
    },
  },
  {
    name: 'solomap.raise_issue',
    route: 'card/issue/raise',
    write: true,
    description: 'Agent 上报执行阻塞（plan_unworkable/test_failure_loop/spec_conflict/missing_dependency/other）',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'issueType', 'severity', 'summary'],
      properties: {
        cardId: { type: 'string' },
        issueType: { type: 'string', enum: ISSUE_TYPES },
        severity: { type: 'string', enum: ISSUE_SEVERITIES },
        summary: { type: 'string', description: '问题摘要' },
        details: { type: 'string', description: '详细说明' },
        attempts: { type: 'number', description: '已尝试次数' },
        attemptedFixes: { type: 'array', items: { type: 'string' }, description: '已尝试的修复方案' },
        recommendedNextStep: { type: 'string', description: '建议下一步: replan/wait_user/continue_with_deviation' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.raiseIssue(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.request_spec_change',
    route: 'card/spec-change',
    write: true,
    description: '申请 Spec 变更（Agent 不可直接修改 Spec，需通过此工具申请人工审批）',
    inputSchema: {
      type: 'object',
      required: ['cardId', 'currentSpecVersion', 'issue', 'proposedChange'],
      properties: {
        cardId: { type: 'string' },
        currentSpecVersion: { type: 'number', description: '当前 Spec 版本号' },
        issue: { type: 'string', description: '需要变更的原因' },
        proposedChange: { type: 'string', description: '建议的变更内容' },
        affectedCriteria: { type: 'array', items: { type: 'string' }, description: '受影响的完成标准' },
        impact: { type: 'string', description: '影响评估' },
        blocksExecution: { type: 'boolean', description: '是否阻塞执行' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return ops.requestSpecChange(resolveProjectDir(ctx, params), params.cardId, params);
    },
  },
  {
    name: 'solomap.get_execution_plan',
    route: 'plan',
    write: false,
    description: '获取依赖拓扑排序后的完整执行计划，包含可执行/阻塞/缺Spec/进行中卡片分类及文件热区分析',
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.getExecutionPlan(resolveProjectDir(ctx, params));
    },
  },
  {
    name: 'solomap.get_review_brief',
    route: 'card/review-brief',
    write: false,
    description: '获取卡片审阅摘要：证据强度、计划偏离、风险项、审阅建议，一页式呈现',
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: { cardId: { type: 'string' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.getReviewBrief(resolveProjectDir(ctx, params), params.cardId);
    },
  },
  {
    name: 'solomap.get_file_history',
    route: 'card/file-history',
    write: false,
    description: '查询某个文件被哪些卡片修改过（文件→卡片反向索引），用于 bug 回溯',
    inputSchema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', description: '文件路径' }, project: { type: 'string' } },
    },
    handler(ctx, params) {
      return ops.getFileHistory(resolveProjectDir(ctx, params), params.file);
    },
  },
  {
    name: 'solomap.list_discoveries',
    route: 'discoveries',
    write: false,
    description: '列出自动发现项（TODO/FIXME/测试失败/lint警告等），支持按状态和来源过滤',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: '按状态过滤: pending_review/promoted/dismissed/archived' },
        source: { type: 'string', description: '按来源过滤: todo_scan/test_failure/lint_warning/security_vuln/coverage_gap/manual' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return discovery.listDiscoveries(resolveProjectDir(ctx, params), { status: params.status, source: params.source });
    },
  },
  {
    name: 'solomap.promote_discovery',
    route: 'discovery/promote',
    write: true,
    description: '将发现项转化为正式卡片（内部调用 create_card）',
    inputSchema: {
      type: 'object',
      required: ['discoveryId'],
      properties: {
        discoveryId: { type: 'string' },
        title: { type: 'string', description: '卡片标题（默认使用发现项标题）' },
        type: { type: 'string', enum: CARD_TYPES },
        priority: { type: 'string', enum: CARD_PRIORITIES },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return discovery.promoteDiscovery(resolveProjectDir(ctx, params), params.discoveryId, {
        title: params.title,
        type: params.type,
        priority: params.priority,
      });
    },
  },
  {
    name: 'solomap.dismiss_discovery',
    route: 'discovery/dismiss',
    write: true,
    description: '标记发现项为已忽略（需提供原因）',
    inputSchema: {
      type: 'object',
      required: ['discoveryId', 'reason'],
      properties: {
        discoveryId: { type: 'string' },
        reason: { type: 'string', description: '忽略原因' },
        project: { type: 'string' },
      },
    },
    handler(ctx, params) {
      return discovery.dismissDiscovery(resolveProjectDir(ctx, params), params.discoveryId, params.reason);
    },
  },
];

const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

module.exports = { TOOLS, TOOLS_BY_NAME };
