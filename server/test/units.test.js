'use strict';

/**
 * 单元测试补充：覆盖 core.test.js 未触及的 operations 函数与基础设施模块。
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  initProject, loadBoard, saveBoard, readJson, writeJson,
  safeFilename, validateBoardSchema, boardPath,
} = require('../lib/storage');
const {
  createCard, moveCard, cancelCard, closeCard,
  writeSpec, readSpec, updateProjectName,
  addEvidence, recordRun, writeReviewResult, generateDigest,
  getBoard, getCard, recordDecision, listDecisions,
  computeProjectHealth, updateOrchestration,
  writeHandoff, readHandoff, raiseIssue, requestSpecChange,
} = require('../lib/operations');
const { appendEvent, readEvents, hasArchivedEvents, eventsFilePath } = require('../lib/event-store');
const { pushToSseBuffer, getSseBufferedEvents, getSseSeq } = require('../lib/sse-hub');
const { withLock } = require('../lib/lock');
const { listTools, isWriteTool, API_ROUTE_MAP, TOOL_ROUTE_MAP } = require('../lib/mcp-tools');
const { resolveProjectDir, autoDiscoverProjects, loadRegistry } = require('../lib/project-resolver');
const { parseArgs, makeContext } = require('../lib/cli');

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'solomap-unit-'));
}

function rmDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function mkCard(tmpDir, overrides = {}) {
  return createCard(tmpDir, {
    title: 'T',
    mode: 'lightweight',
    type: 'chore',
    priority: 'low',
    completionCriteria: ['c1'],
    ...overrides,
  });
}

// ===========================================================================
// storage
// ===========================================================================

describe('storage - safeFilename / validateBoardSchema', () => {
  it('safeFilename strips path separators', () => {
    assert.equal(safeFilename('a/b\\c'), 'abc');
    assert.throws(() => safeFilename('..'), /文件名不合法/);
    assert.throws(() => safeFilename(''), /文件名不合法/);
    assert.throws(() => safeFilename(123), /文件名不合法/);
  });

  it('validateBoardSchema rejects malformed boards', () => {
    assert.throws(() => validateBoardSchema(null), /必须为对象/);
    assert.throws(() => validateBoardSchema({ cards: 'x', projectName: 'p' }), /cards 必须为数组/);
    assert.throws(() => validateBoardSchema({ cards: [], projectName: '' }), /projectName/);
    assert.doesNotThrow(() => validateBoardSchema({ cards: [], projectName: 'p' }));
  });

  it('saveBoard creates .bak of previous version', () => {
    const tmpDir = makeTmpDir();
    try {
      initProject(tmpDir);
      const board = loadBoard(tmpDir);
      board.projectName = 'v2';
      saveBoard(tmpDir, board);
      const bak = JSON.parse(fs.readFileSync(path.join(boardPath(tmpDir), 'board.json.bak'), 'utf-8'));
      assert.equal(bak.projectName, path.basename(tmpDir), '.bak 应保存上一版内容');
      assert.equal(loadBoard(tmpDir).projectName, 'v2');
    } finally {
      rmDir(tmpDir);
    }
  });

  it('writeJson/readJson round trip', () => {
    const tmpDir = makeTmpDir();
    try {
      const file = path.join(tmpDir, 'a', 'b.json');
      writeJson(file, { x: [1, 2, 3] });
      assert.deepEqual(readJson(file, null), { x: [1, 2, 3] });
      assert.equal(fs.existsSync(file + '.tmp'), false, '临时文件应已重命名');
    } finally {
      rmDir(tmpDir);
    }
  });
});

// ===========================================================================
// event-store：过滤器、轮转、归档标记
// ===========================================================================

describe('event-store - readEvents filters & rotation', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('filters by cardId / type / fromSeq / limit', () => {
    appendEvent(tmpDir, { type: 'a', cardId: 'c1' });
    appendEvent(tmpDir, { type: 'b', cardId: 'c1' });
    appendEvent(tmpDir, { type: 'a', cardId: 'c2' });
    assert.equal(readEvents(tmpDir, { cardId: 'c2' }).length, 1);
    assert.equal(readEvents(tmpDir, { type: 'a' }).length, 2);
    assert.equal(readEvents(tmpDir, { fromSeq: 1 }).length, 2);
    assert.equal(readEvents(tmpDir, { limit: 2 }).length, 2);
  });

  it('skips malformed lines without failing', () => {
    appendEvent(tmpDir, { type: 'good' });
    fs.appendFileSync(eventsFilePath(tmpDir), 'not-json-line\n', 'utf-8');
    appendEvent(tmpDir, { type: 'good2' });
    const events = readEvents(tmpDir);
    assert.equal(events.length, 2);
  });

  it('rotates oversized file, keeps seq continuity, sets archived flag', function () {
    // 构造一个超过 5MB 的事件文件
    const bigLine = JSON.stringify({ seq: 1, ts: new Date().toISOString(), type: 'fat', payload: 'x'.repeat(1024) }) + '\n';
    const targetBytes = 5.5 * 1024 * 1024;
    let written = 0;
    const fd = fs.openSync(eventsFilePath(tmpDir), 'w');
    try {
      while (written < targetBytes) {
        fs.writeSync(fd, bigLine);
        written += bigLine.length;
      }
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(hasArchivedEvents(tmpDir), false);

    const e = appendEvent(tmpDir, { type: 'after-rotation' });
    assert.equal(hasArchivedEvents(tmpDir), true, '轮转后应检测到归档文件');
    assert.ok(e.seq >= 2, 'seq 应延续 sidecar 而不是重置');
    // 当前文件只含新事件
    const current = readEvents(tmpDir);
    assert.equal(current.length, 1);
    assert.equal(current[0].type, 'after-rotation');
  });
});

// ===========================================================================
// sse-hub
// ===========================================================================

describe('sse-hub - ring buffer', () => {
  it('trims to max 100 and filters by afterId', () => {
    const base = getSseSeq();
    for (let i = 0; i < 110; i++) pushToSseBuffer(`payload-${i}`, '/p');
    const all = getSseBufferedEvents(0);
    assert.ok(all.length <= 100, '缓冲不应超过上限');
    const newer = getSseBufferedEvents(base + 105);
    assert.ok(newer.length >= 1 && newer.length <= 5);
    assert.ok(newer.every((e) => e.id > base + 105));
  });
});

// ===========================================================================
// lock - stale 锁强制破除
// ===========================================================================

describe('lock - stale lock recovery', () => {
  it('breaks a stale lock file left by a crashed holder', async () => {
    const tmpDir = makeTmpDir();
    try {
      initProject(tmpDir);
      const lockFile = path.join(boardPath(tmpDir), '.lock');
      fs.writeFileSync(lockFile, JSON.stringify({ pid: 999999 }));
      // 把 mtime 改到 60 秒前，模拟崩溃残留的 stale 锁
      const past = new Date(Date.now() - 60 * 1000);
      fs.utimesSync(lockFile, past, past);
      const started = Date.now();
      const ran = await withLock(tmpDir, async () => 'acquired');
      assert.equal(ran, 'acquired');
      assert.ok(Date.now() - started < 30 * 1000, 'stale 锁应被快速破除而非等到超时');
    } finally {
      rmDir(tmpDir);
    }
  });
});

// ===========================================================================
// cli - parseArgs / makeContext
// ===========================================================================

describe('cli - parseArgs & makeContext', () => {
  it('parses flags, values and positionals', () => {
    const args = parseArgs(['init', '--project', '/tmp/x', '--client', 'qoder', '--force']);
    assert.deepEqual(args._, ['init']);
    assert.equal(args.project, '/tmp/x');
    assert.equal(args.client, 'qoder');
    assert.equal(args.force, true);
  });

  it('makeContext: multi mode with --projects-root', () => {
    const tmpDir = makeTmpDir();
    try {
      const ctx = makeContext({ 'projects-root': tmpDir });
      assert.equal(ctx.mode, 'multi');
      assert.equal(ctx.rootDir, path.resolve(tmpDir));
    } finally {
      rmDir(tmpDir);
    }
  });

  it('makeContext: single mode defaults to cwd', () => {
    const ctx = makeContext({});
    assert.equal(ctx.mode, 'single');
    assert.equal(ctx.projectDir, process.cwd());
    assert.equal(ctx.rootDir, path.dirname(process.cwd()));
  });
});

// ===========================================================================
// mcp-tools / tool-definitions 一致性（防单表重构回归）
// ===========================================================================

describe('tool-definitions - 单表一致性', () => {
  it('tool names are unique and well-formed', () => {
    const tools = listTools();
    const names = tools.map((t) => t.name);
    assert.equal(new Set(names).size, names.length, '工具名重复');
    for (const n of names) assert.ok(n.startsWith('solomap.'), `工具名缺少前缀: ${n}`);
    for (const t of tools) {
      assert.ok(t.description && t.inputSchema, `工具缺少描述或 schema: ${t.name}`);
    }
  });

  it('routes are unique and maps are exact inverses', () => {
    const routes = Object.keys(API_ROUTE_MAP);
    assert.equal(new Set(routes).size, routes.length, 'REST 路由重复');
    for (const [route, name] of Object.entries(API_ROUTE_MAP)) {
      assert.equal(TOOL_ROUTE_MAP[name], route, `映射不互逆: ${name} <-> ${route}`);
    }
    assert.equal(Object.keys(TOOL_ROUTE_MAP).length, listTools().length);
  });

  it('write flags cover the expected write tools', () => {
    for (const name of ['solomap.create_card', 'solomap.move_card', 'solomap.write_spec', 'solomap.register_project']) {
      assert.equal(isWriteTool(name), true, `${name} 应为写工具`);
    }
    for (const name of ['solomap.get_board', 'solomap.get_card', 'solomap.list_projects']) {
      assert.equal(isWriteTool(name), false, `${name} 应为读工具`);
    }
    assert.equal(isWriteTool('solomap.nonexistent'), false);
  });
});

// ===========================================================================
// project-resolver
// ===========================================================================

describe('project-resolver - 解析与自动发现', () => {
  let rootDir;
  beforeEach(() => { rootDir = makeTmpDir(); });
  afterEach(() => { rmDir(rootDir); });

  function registerProject(name) {
    const dir = path.join(rootDir, name);
    initProject(dir);
    // resolveProjectDir 按注册表解析，initProject 只建目录，需显式发现注册
    autoDiscoverProjects(rootDir);
    return dir;
  }

  it('resolves by registry name, display name, and relative path', () => {
    const dirA = registerProject('alpha');
    const dirB = registerProject('beta');
    updateProjectName(dirB, '贝塔项目');
    const ctx = { mode: 'multi', rootDir };

    assert.equal(resolveProjectDir(ctx, { project: 'alpha' }), dirA);
    assert.equal(resolveProjectDir(ctx, { project: '贝塔项目' }), dirB);
    assert.equal(resolveProjectDir(ctx, { project: path.join(rootDir, 'beta') }), dirB);
    assert.equal(resolveProjectDir(ctx, { project: dirA }), dirA, '根目录内绝对路径应允许');
  });

  it('falls back to first registered project when no project given', () => {
    const dirA = registerProject('alpha');
    const ctx = { mode: 'multi', rootDir };
    assert.equal(resolveProjectDir(ctx, {}), dirA);
  });

  it('autoDiscoverProjects finds new boards and stays idempotent', () => {
    registerProject('alpha');
    autoDiscoverProjects(rootDir);
    autoDiscoverProjects(rootDir);
    const reg = loadRegistry(rootDir);
    assert.equal(reg.projects.length, 1, '重复发现不应产生重复注册');
  });

  it('rejects unknown project name', () => {
    registerProject('alpha');
    const ctx = { mode: 'multi', rootDir };
    assert.throws(() => resolveProjectDir(ctx, { project: 'ghost' }), /未找到项目/);
  });
});

// ===========================================================================
// operations - 未覆盖函数
// ===========================================================================

describe('Operations - cancelCard / writeSpec / updateProjectName', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('cancelCard requires reason and records fields', () => {
    const card = mkCard(tmpDir);
    assert.throws(() => cancelCard(tmpDir, card.id, ''), /取消卡片需要提供原因/);
    const cancelled = cancelCard(tmpDir, card.id, '需求变更');
    assert.equal(cancelled.status, 'Cancelled');
    assert.equal(cancelled.cancellationReason, '需求变更');
    assert.ok(cancelled.cancelledAt);
  });

  it('writeSpec/readSpec round trip; readSpec on missing file', () => {
    const card = mkCard(tmpDir);
    assert.equal(readSpec(tmpDir, card.id).exists, false);
    assert.throws(() => writeSpec(tmpDir, card.id, '  '), /Spec 内容不能为空/);
    const res = writeSpec(tmpDir, card.id, '# My Spec');
    assert.ok(res.specPath.endsWith(`${card.id}.md`));
    const read = readSpec(tmpDir, card.id);
    assert.equal(read.exists, true);
    assert.equal(read.content, '# My Spec');
    assert.equal(getCard(tmpDir, card.id).specPath, res.specPath);
  });

  it('updateProjectName validates and persists', () => {
    assert.throws(() => updateProjectName(tmpDir, '  '), /项目名不能为空/);
    const res = updateProjectName(tmpDir, '  新名字  ');
    assert.equal(res.projectName, '新名字');
    assert.equal(loadBoard(tmpDir).projectName, '新名字');
  });
});

describe('Operations - recordRun 截断 / writeReviewResult 校验', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('truncates touchedFiles to 200 and outputSummary to 5000', () => {
    const card = mkCard(tmpDir);
    const run = recordRun(tmpDir, card.id, {
      command: 'x',
      touchedFiles: Array.from({ length: 250 }, (_, i) => `f${i}.js`),
      outputSummary: 'y'.repeat(6000),
    });
    assert.equal(run.touchedFiles.length, 200);
    assert.equal(run.outputSummary.length, 5000);
  });

  it('rejects invalid review result', () => {
    const card = mkCard(tmpDir);
    assert.throws(
      () => writeReviewResult(tmpDir, card.id, { result: 'lgtm' }),
      /非法复核结果/
    );
  });
});

describe('Operations - generateDigest 聚合', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('aggregates counts and dedups touchedFiles', () => {
    const card = mkCard(tmpDir);
    recordRun(tmpDir, card.id, { command: 'a', touchedFiles: ['x.js', 'y.js'] });
    recordRun(tmpDir, card.id, { command: 'b', touchedFiles: ['x.js', 'z.js'] });
    addEvidence(tmpDir, card.id, { type: 'manual', description: 'c1', criterion: 'c1' });
    recordDecision(tmpDir, card.id, { question: 'q', decision: 'd' });
    const digest = generateDigest(tmpDir, card.id);
    assert.equal(digest.runsCount, 2);
    assert.equal(digest.evidenceCount, 1);
    assert.equal(digest.decisionsCount, 1);
    assert.deepEqual(digest.touchedFiles.sort(), ['x.js', 'y.js', 'z.js']);
    assert.ok(fs.existsSync(path.join(boardPath(tmpDir), 'digests', `${card.id}.json`)));
  });
});

describe('Operations - getBoard 过滤与分页', () => {
  let tmpDir;
  beforeEach(() => {
    tmpDir = makeTmpDir();
    initProject(tmpDir);
    mkCard(tmpDir, { title: 'A' });
    const b = mkCard(tmpDir, { title: 'B' });
    moveCard(tmpDir, b.id, 'Ready');
    mkCard(tmpDir, { title: 'C' });
  });
  afterEach(() => { rmDir(tmpDir); });

  it('filters by single status and status array', () => {
    assert.equal(getBoard(tmpDir, { status: 'Backlog' }).cards.length, 2);
    assert.equal(getBoard(tmpDir, { status: ['Backlog', 'Ready'] }).cards.length, 3);
    assert.equal(getBoard(tmpDir, { status: 'Ready' }).cards.length, 1);
  });

  it('applies fields projection and pagination', () => {
    const projected = getBoard(tmpDir, { fields: ['id', 'title'] });
    assert.deepEqual(Object.keys(projected.cards[0]).sort(), ['id', 'title']);
    const page = getBoard(tmpDir, { offset: 1, limit: 1 });
    assert.equal(page.cards.length, 1);
    assert.equal(page._total, 3);
  });
});

describe('Operations - computeProjectHealth 红绿灯', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('green by default, yellow with NeedsEvidence, red with Blocked', () => {
    assert.equal(computeProjectHealth(tmpDir).level, 'green');

    const yellow = mkCard(tmpDir, { title: 'Y' });
    moveCard(tmpDir, yellow.id, 'Ready');
    moveCard(tmpDir, yellow.id, 'Running');
    moveCard(tmpDir, yellow.id, 'NeedsEvidence');
    assert.equal(computeProjectHealth(tmpDir).level, 'yellow');

    const red = mkCard(tmpDir, { title: 'R' });
    moveCard(tmpDir, red.id, 'Ready');
    moveCard(tmpDir, red.id, 'Blocked');
    assert.equal(computeProjectHealth(tmpDir).level, 'red');
  });

  it('orange with stale running card', () => {
    const card = mkCard(tmpDir);
    moveCard(tmpDir, card.id, 'Ready');
    moveCard(tmpDir, card.id, 'Running');
    // 直接把 progressUpdatedAt 改到 25 小时前（Running stale 阈值 24h）
    const board = loadBoard(tmpDir);
    const c = board.cards.find((x) => x.id === card.id);
    c.progressUpdatedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    saveBoard(tmpDir, board);
    const health = computeProjectHealth(tmpDir);
    assert.equal(health.level, 'orange');
    assert.equal(health.staleCards.length, 1);
  });
});

describe('Operations - updateOrchestration', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('rejects non-whitelisted fields and invalid automationStatus', () => {
    const card = mkCard(tmpDir);
    assert.throws(
      () => updateOrchestration(tmpDir, card.id, { hacker: true }),
      /非法 orchestration 字段/
    );
    assert.throws(
      () => updateOrchestration(tmpDir, card.id, { automationStatus: 'flying' }),
      /非法 automationStatus/
    );
  });

  it('merges workspaceInfo instead of replacing', () => {
    const card = mkCard(tmpDir);
    updateOrchestration(tmpDir, card.id, { workspaceInfo: { branch: 'b1' } });
    const updated = updateOrchestration(tmpDir, card.id, {
      workspaceInfo: { commit: 'abc' },
      automationStatus: 'active',
    });
    assert.deepEqual(updated.orchestration.workspaceInfo, { branch: 'b1', commit: 'abc' });
    assert.equal(updated.orchestration.automationStatus, 'active');
  });
});

describe('Operations - writeHandoff / readHandoff', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('sanitizes role for filename safety', () => {
    const card = mkCard(tmpDir);
    const entry = writeHandoff(tmpDir, card.id, {
      role: 'pla/nner!@#',
      type: 'plan_output',
      content: '# plan',
    });
    assert.equal(entry.role, 'planner');
    const dir = path.join(boardPath(tmpDir), 'handoffs', card.id);
    const files = fs.readdirSync(dir);
    assert.equal(files.length, 1);
    assert.ok(files[0].includes('planner'));
  });

  it('validates type/content/role and supports role filter + limit', () => {
    const card = mkCard(tmpDir);
    assert.throws(
      () => writeHandoff(tmpDir, card.id, { role: 'a', type: 'nope', content: 'x' }),
      /非法 handoff 类型/
    );
    assert.throws(
      () => writeHandoff(tmpDir, card.id, { role: 'a', type: 'plan_output', content: ' ' }),
      /内容不能为空/
    );
    writeHandoff(tmpDir, card.id, { role: 'planner', type: 'plan_output', content: 'p1' });
    writeHandoff(tmpDir, card.id, { role: 'worker', type: 'execution_summary', content: 'w1' });
    writeHandoff(tmpDir, card.id, { role: 'planner', type: 'replan_context', content: 'p2' });

    assert.equal(readHandoff(tmpDir, card.id).length, 3);
    const plannerOnly = readHandoff(tmpDir, card.id, { role: 'planner' });
    assert.equal(plannerOnly.length, 2);
    const lastOne = readHandoff(tmpDir, card.id, { limit: 1 });
    assert.equal(lastOne.length, 1);
    assert.equal(lastOne[0].content, 'p2');
  });
});

describe('Operations - raiseIssue / requestSpecChange / decisions', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('raiseIssue validates type/severity/summary and persists', () => {
    const card = mkCard(tmpDir);
    assert.throws(
      () => raiseIssue(tmpDir, card.id, { issueType: 'nope', severity: 'low', summary: 's' }),
      /非法 issue 类型/
    );
    assert.throws(
      () => raiseIssue(tmpDir, card.id, { issueType: 'other', severity: 'nope', summary: 's' }),
      /非法 issue 严重度/
    );
    assert.throws(
      () => raiseIssue(tmpDir, card.id, { issueType: 'other', severity: 'low', summary: ' ' }),
      /摘要不能为空/
    );
    const issue = raiseIssue(tmpDir, card.id, { issueType: 'other', severity: 'high', summary: '阻塞了' });
    assert.equal(issue.severity, 'high');
    assert.equal(getCard(tmpDir, card.id).issues.length, 1);
  });

  it('requestSpecChange requires fields and writes seq file', () => {
    const card = mkCard(tmpDir);
    assert.throws(
      () => requestSpecChange(tmpDir, card.id, { issue: 'i', proposedChange: 'p' }),
      /必须提供 currentSpecVersion/
    );
    assert.throws(
      () => requestSpecChange(tmpDir, card.id, { currentSpecVersion: 1, proposedChange: 'p' }),
      /必须描述变更原因/
    );
    const rec = requestSpecChange(tmpDir, card.id, {
      currentSpecVersion: 1,
      issue: '需求变了',
      proposedChange: '改成 X',
    });
    assert.equal(rec.currentSpecVersion, 1);
    const dir = path.join(boardPath(tmpDir), 'spec-changes', card.id);
    assert.ok(fs.existsSync(path.join(dir, '001.json')));
  });

  it('recordDecision/listDecisions round trip', () => {
    const card = mkCard(tmpDir);
    recordDecision(tmpDir, card.id, {
      question: '用 A 还是 B',
      decision: 'A',
      reason: '更简单',
      alternatives: ['B'],
    });
    const list = listDecisions(tmpDir, card.id);
    assert.equal(list.length, 1);
    assert.equal(list[0].decision, 'A');
    assert.deepEqual(list[0].alternatives, ['B']);
  });
});

describe('Operations - closeCard 轻量自动复核', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('lightweight card with single criterion auto-passes review on close', () => {
    const card = mkCard(tmpDir);
    moveCard(tmpDir, card.id, 'Ready');
    moveCard(tmpDir, card.id, 'Running');
    recordRun(tmpDir, card.id, { command: 'x', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'manual', description: 'c1', criterion: 'c1' });
    // 不写复核结果：轻量单标准卡应自动补一条 auto_pass 复核
    const closed = closeCard(tmpDir, card.id);
    assert.equal(closed.status, 'Done');
    const lastReview = closed.reviews[closed.reviews.length - 1];
    assert.equal(lastReview.reviewer, 'auto_pass');
  });
});

// ===========================================================================
// north-star：北极星冲突检测
// ===========================================================================

describe('north-star - parseNorthStar / extractTerms', () => {
  it('parseNorthStar 提取非目标与项目目标列表项', () => {
    const { parseNorthStar } = require('../lib/north-star');
    const doc = [
      '# 北极星',
      '## 项目目标',
      '1. 提升评测报告质量',
      '2. 降低人工审核成本',
      '## 非目标（明确排除）',
      '- ❌ 不做多人协作与权限控制（RBAC）',
      '- ❌ 不做代码生成器',
      '## 成功指标',
      '- [核心] 指标一',
    ].join('\n');
    const { nonGoals, goals } = parseNorthStar(doc);
    assert.deepEqual(nonGoals, ['不做多人协作与权限控制（RBAC）', '不做代码生成器']);
    assert.deepEqual(goals, ['提升评测报告质量', '降低人工审核成本']);
  });

  it('extractTerms 提取英文单词与中文二字词并剔除通用词', () => {
    const { extractTerms } = require('../lib/north-star');
    const terms = extractTerms('不做 RBAC 权限控制的开发项目');
    assert.ok(terms.has('rbac'));
    assert.ok(terms.has('权限'));
    assert.ok(!terms.has('项目')); // 通用词被剔除
    assert.ok(!terms.has('开发'));
  });
});

describe('Operations - createCard 北极星冲突检测', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  function writeNorthStar(dir) {
    const docsDir = path.join(dir, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(path.join(docsDir, 'north-star.md'), [
      '# 北极星',
      '## 项目目标',
      '1. 提升评测报告质量与交付效率',
      '## 非目标（明确排除）',
      '- ❌ 不做多人协作与权限控制（RBAC）',
    ].join('\n'), 'utf-8');
  }

  it('无北极星文件时跳过检测，正常创建', () => {
    const card = mkCard(tmpDir, { title: '增加权限管理体系' });
    assert.ok(card.id);
    assert.equal(card.northStarOverride, undefined);
  });

  it('命中非目标关键词时阻断创建', () => {
    writeNorthStar(tmpDir);
    assert.throws(
      () => mkCard(tmpDir, { title: '增加权限管理体系' }),
      (err) => {
        assert.match(err.message, /北极星检测到疑似冲突/);
        assert.match(err.message, /权限/);
        assert.match(err.message, /northStarOverride/);
        return true;
      }
    );
  });

  it('与全部项目目标无关时阻断创建', () => {
    writeNorthStar(tmpDir);
    assert.throws(
      () => mkCard(tmpDir, { title: '采购办公桌椅报销流程' }),
      /均无明显关联/
    );
  });

  it('显式越过后创建成功并留痕：override 字段 + 决策 + 事件', () => {
    writeNorthStar(tmpDir);
    const card = mkCard(tmpDir, {
      title: '增加权限管理体系',
      northStarOverride: '用户确认：甲方合同要求的基础权限，属北极星遗漏场景',
    });
    assert.ok(card.id);
    assert.equal(card.northStarOverride.reason, '用户确认：甲方合同要求的基础权限，属北极星遗漏场景');
    assert.equal(card.northStarOverride.conflicts.length, 1);
    // 决策留痕
    assert.equal(card.decisions.length, 1);
    assert.match(card.decisions[0].question, /北极星/);
    // 事件留痕
    const events = readEvents(tmpDir);
    const created = events.find((e) => e.type === 'card.created' && e.cardId === card.id);
    assert.equal(created.payload.northStarCheck, 'warning');
    const overridden = events.find((e) => e.type === 'card.north_star_overridden' && e.cardId === card.id);
    assert.ok(overridden);
  });

  it('与目标关联且无非目标冲突时正常创建，不留 override 痕迹', () => {
    writeNorthStar(tmpDir);
    const card = mkCard(tmpDir, { title: '优化评测报告渲染性能' });
    assert.ok(card.id);
    assert.equal(card.northStarOverride, undefined);
    assert.equal(card.decisions.length, 0);
  });
});
