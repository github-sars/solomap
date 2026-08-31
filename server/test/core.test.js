'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

const { validateTransition, getStaleCards } = require('../lib/state-machine');
const { initProject, safeId, loadBoard } = require('../lib/storage');
const {
  createCard, updateCard, moveCard, closeCard, getNextCard,
  getExecutionPlan, checkCompletion, addEvidence,
  getReviewBrief, getFileHistory, writeSpec,
  recordRun, writeReviewResult, getCard,
} = require('../lib/operations');
const {
  addDiscovery, listDiscoveries, promoteDiscovery, dismissDiscovery,
} = require('../lib/discovery');
const { withLock } = require('../lib/lock');
const { callTool } = require('../lib/mcp-tools');
const { resolveProjectDir } = require('../lib/project-resolver');
const { appendEvent } = require('../lib/event-store');
const { handleMcpJsonRpc, startHttpServer } = require('../lib/http-server');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'solomap-test-'));
}

function rmDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Create a card and push it through to a target status with all gates satisfied. */
function createCardAtStatus(tmpDir, status, extraPayload = {}) {
  const card = createCard(tmpDir, {
    title: `Card for ${status}`,
    type: 'chore',
    priority: 'medium',
    completionCriteria: ['criterion-1'],
    ...extraPayload,
  });

  if (status === 'Backlog') return card;

  // Write spec so Backlog -> Ready passes spec gate
  if (extraPayload.mode !== 'lightweight') {
    writeSpec(tmpDir, card.id, '# Spec\nSome spec content');
  }

  if (status === 'Ready') {
    moveCard(tmpDir, card.id, 'Ready');
    return getCard(tmpDir, card.id);
  }

  moveCard(tmpDir, card.id, 'Ready');

  if (status === 'Running') {
    moveCard(tmpDir, card.id, 'Running');
    return getCard(tmpDir, card.id);
  }

  moveCard(tmpDir, card.id, 'Running');

  if (status === 'NeedsEvidence') {
    moveCard(tmpDir, card.id, 'NeedsEvidence');
    return getCard(tmpDir, card.id);
  }

  if (status === 'Review') {
    moveCard(tmpDir, card.id, 'Review');
    return getCard(tmpDir, card.id);
  }

  if (status === 'Done') {
    // Need run + evidence + review pass to reach Done
    recordRun(tmpDir, card.id, { command: 'echo test', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'criterion-1', criterion: 'criterion-1' });
    moveCard(tmpDir, card.id, 'Review');
    writeReviewResult(tmpDir, card.id, { result: 'pass', comments: 'ok' });
    moveCard(tmpDir, card.id, 'Done');
    return getCard(tmpDir, card.id);
  }

  return getCard(tmpDir, card.id);
}

// ===========================================================================
// 1. State Machine Tests
// ===========================================================================

describe('State Machine - validateTransition', () => {
  it('allows all valid transitions defined in VALID_TRANSITIONS', () => {
    const validPairs = [
      ['Backlog', 'Ready'],
      ['Backlog', 'Cancelled'],
      ['Ready', 'Running'],
      ['Ready', 'Blocked'],
      ['Ready', 'Cancelled'],
      ['Running', 'NeedsEvidence'],
      ['Running', 'Review'],
      ['Running', 'Blocked'],
      ['NeedsEvidence', 'Running'],
      ['NeedsEvidence', 'Review'],
      ['NeedsEvidence', 'Blocked'],
      ['Review', 'Done'],
      ['Review', 'Running'],
      ['Blocked', 'Ready'],
      ['Blocked', 'Backlog'],
      ['Blocked', 'Cancelled'],
    ];

    for (const [from, to] of validPairs) {
      assert.doesNotThrow(
        () => validateTransition(from, to),
        `${from} -> ${to} should be valid`
      );
    }
  });

  it('allows same-status transition (no-op)', () => {
    assert.doesNotThrow(() => validateTransition('Running', 'Running'));
  });

  it('rejects Backlog -> Done (skipping intermediate states)', () => {
    assert.throws(
      () => validateTransition('Backlog', 'Done'),
      /非法状态流转/
    );
  });

  it('rejects Done -> Running (terminal state)', () => {
    assert.throws(
      () => validateTransition('Done', 'Running'),
      /非法状态流转/
    );
  });

  it('rejects Done -> Backlog (terminal state)', () => {
    assert.throws(
      () => validateTransition('Done', 'Backlog'),
      /非法状态流转/
    );
  });

  it('rejects Cancelled -> Running (terminal state)', () => {
    assert.throws(
      () => validateTransition('Cancelled', 'Running'),
      /非法状态流转/
    );
  });

  it('rejects Ready -> Done (must go through Running/Review)', () => {
    assert.throws(
      () => validateTransition('Ready', 'Done'),
      /非法状态流转/
    );
  });

  it('rejects invalid target status', () => {
    assert.throws(
      () => validateTransition('Backlog', 'InvalidStatus'),
      /非法状态/
    );
  });

  it('rejects Running -> Ready (not in valid transitions)', () => {
    assert.throws(
      () => validateTransition('Running', 'Ready'),
      /非法状态流转/
    );
  });
});

describe('State Machine - getStaleCards', () => {
  it('returns empty array for fresh cards', () => {
    const cards = [
      { id: 'c1', title: 'T', status: 'Running', updatedAt: new Date().toISOString() },
    ];
    const result = getStaleCards(cards);
    assert.equal(result.length, 0);
  });

  it('detects a stale Running card (older than 24h)', () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const cards = [
      { id: 'c1', title: 'T', status: 'Running', updatedAt: old },
    ];
    const result = getStaleCards(cards);
    assert.equal(result.length, 1);
    assert.equal(result[0].cardId, 'c1');
    assert.ok(result[0].elapsedHours >= 25);
  });

  it('ignores Backlog/Done cards (no stale threshold)', () => {
    const old = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
    const cards = [
      { id: 'c1', title: 'T', status: 'Backlog', updatedAt: old },
      { id: 'c2', title: 'T', status: 'Done', updatedAt: old },
    ];
    const result = getStaleCards(cards);
    assert.equal(result.length, 0);
  });

  it('uses progressUpdatedAt over updatedAt when available', () => {
    const recent = new Date().toISOString();
    const old = new Date(Date.now() - 50 * 60 * 60 * 1000).toISOString();
    const cards = [
      { id: 'c1', title: 'T', status: 'Running', updatedAt: old, progressUpdatedAt: recent },
    ];
    const result = getStaleCards(cards);
    // progressUpdatedAt is recent, so not stale
    assert.equal(result.length, 0);
  });
});

// ===========================================================================
// 2. Operations Tests
// ===========================================================================

describe('Operations - createCard', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('creates a card with correct defaults', () => {
    const card = createCard(tmpDir, { title: 'Test card', completionCriteria: ['c1'] });
    assert.ok(card.id.startsWith('card_'));
    assert.equal(card.title, 'Test card');
    assert.equal(card.status, 'Backlog');
    assert.equal(card.type, 'feature');
    assert.equal(card.priority, 'medium');
    assert.equal(card.mode, 'standard');
    assert.deepEqual(card.evidence, []);
    assert.deepEqual(card.runs, []);
    assert.deepEqual(card.dependencies, []);
    assert.ok(card.createdAt);
  });

  it('defaults mode to standard', () => {
    const card = createCard(tmpDir, { title: 'Standard card', completionCriteria: ['c1'] });
    assert.equal(card.mode, 'standard');
  });

  it('accepts lightweight mode with allowed type and priority', () => {
    const card = createCard(tmpDir, {
      title: 'Quick fix',
      mode: 'lightweight',
      type: 'bug',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    assert.equal(card.mode, 'lightweight');
    assert.equal(card.type, 'bug');
  });

  it('rejects lightweight mode with disallowed type', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'Bad', mode: 'lightweight', type: 'feature' }),
      /轻量模式仅允许类型/
    );
  });

  it('rejects lightweight mode with disallowed priority', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'Bad', mode: 'lightweight', type: 'chore', priority: 'urgent' }),
      /轻量模式仅允许优先级/
    );
  });

  it('rejects invalid mode', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'Bad', mode: 'superfast' }),
      /非法卡片模式/
    );
  });

  it('rejects empty title', () => {
    assert.throws(
      () => createCard(tmpDir, { title: '' }),
      /标题不能为空/
    );
  });

  it('persists card to board.json', () => {
    const card = createCard(tmpDir, { title: 'Persisted', completionCriteria: ['c1'] });
    const board = loadBoard(tmpDir);
    const found = board.cards.find((c) => c.id === card.id);
    assert.ok(found);
    assert.equal(found.title, 'Persisted');
  });
});

describe('Operations - moveCard', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('Backlog -> Ready succeeds with spec file', () => {
    const card = createCard(tmpDir, { title: 'Move test', completionCriteria: ['c1'] });
    writeSpec(tmpDir, card.id, '# Spec\nContent');
    const moved = moveCard(tmpDir, card.id, 'Ready');
    assert.equal(moved.status, 'Ready');
  });

  it('Backlog -> Ready blocked without spec for standard mode', () => {
    const card = createCard(tmpDir, { title: 'No spec', completionCriteria: ['c1'] });
    assert.throws(
      () => moveCard(tmpDir, card.id, 'Ready'),
      /Spec 文件/
    );
  });

  it('Backlog -> Ready allowed for lightweight mode without spec', () => {
    const card = createCard(tmpDir, {
      title: 'Lightweight',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    const moved = moveCard(tmpDir, card.id, 'Ready');
    assert.equal(moved.status, 'Ready');
  });

  it('Done gate requires review pass', () => {
    const card = createCardAtStatus(tmpDir, 'Review');
    // Try to move to Done without review
    assert.throws(
      () => moveCard(tmpDir, card.id, 'Done'),
      /复核结果必须为 pass/
    );
  });

  it('Done gate succeeds with review pass', () => {
    const card = createCardAtStatus(tmpDir, 'Review');
    writeReviewResult(tmpDir, card.id, { result: 'pass', comments: 'LGTM' });
    const moved = moveCard(tmpDir, card.id, 'Done');
    assert.equal(moved.status, 'Done');
  });

  it('rejects invalid target status', () => {
    const card = createCard(tmpDir, { title: 'Bad move', completionCriteria: ['c1'] });
    assert.throws(
      () => moveCard(tmpDir, card.id, 'Fantasy'),
      /非法状态/
    );
  });

  it('rejects move for non-existent card', () => {
    assert.throws(
      () => moveCard(tmpDir, 'card_000000000000', 'Ready'),
      /卡片不存在/
    );
  });
});

describe('Operations - closeCard', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('requires checkCompletion pass', () => {
    const card = createCardAtStatus(tmpDir, 'Running', { completionCriteria: ['must do this'] });
    // No evidence, no run => checkCompletion fails
    assert.throws(
      () => closeCard(tmpDir, card.id),
      /完成检查未通过/
    );
  });

  it('lightweight auto_pass for single criterion cards', () => {
    const card = createCard(tmpDir, {
      title: 'LW card',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['single criterion'],
    });
    moveCard(tmpDir, card.id, 'Ready');
    moveCard(tmpDir, card.id, 'Running');
    recordRun(tmpDir, card.id, { command: 'echo done', status: 'success' });
    addEvidence(tmpDir, card.id, {
      type: 'test_result',
      description: 'single criterion',
      criterion: 'single criterion',
    });
    // closeCard should auto-pass review for lightweight + 1 criterion
    const closed = closeCard(tmpDir, card.id);
    assert.equal(closed.status, 'Done');
    // Verify auto review was added
    const lastReview = closed.reviews[closed.reviews.length - 1];
    assert.equal(lastReview.reviewer, 'auto_pass');
  });

  it('standard mode requires explicit review pass', () => {
    const card = createCard(tmpDir, {
      title: 'Standard card',
      completionCriteria: ['criterion-1'],
    });
    writeSpec(tmpDir, card.id, '# Spec');
    moveCard(tmpDir, card.id, 'Ready');
    moveCard(tmpDir, card.id, 'Running');
    recordRun(tmpDir, card.id, { command: 'npm test', status: 'success' });
    addEvidence(tmpDir, card.id, {
      type: 'test_result',
      description: 'criterion-1',
      criterion: 'criterion-1',
    });
    // Standard with 1 criterion but mode=standard => no auto pass
    // closeCard checks review at the end
    assert.throws(
      () => closeCard(tmpDir, card.id),
      /复核结果/
    );
  });

  it('closes successfully with all gates satisfied', () => {
    const card = createCard(tmpDir, {
      title: 'Full lifecycle',
      completionCriteria: ['done-criterion'],
    });
    writeSpec(tmpDir, card.id, '# Spec');
    moveCard(tmpDir, card.id, 'Ready');
    moveCard(tmpDir, card.id, 'Running');
    recordRun(tmpDir, card.id, { command: 'npm test', status: 'success' });
    addEvidence(tmpDir, card.id, {
      type: 'test_result',
      description: 'done-criterion',
      criterion: 'done-criterion',
    });
    writeReviewResult(tmpDir, card.id, { result: 'pass', comments: 'all good' });
    const closed = closeCard(tmpDir, card.id);
    assert.equal(closed.status, 'Done');
  });
});

describe('Operations - getNextCard', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('returns null when no cards exist', () => {
    const result = getNextCard(tmpDir);
    assert.equal(result.card, null);
  });

  it('returns Ready card over Backlog card', () => {
    createCard(tmpDir, { title: 'Backlog card', priority: 'urgent', completionCriteria: ['c1'] });
    const ready = createCard(tmpDir, {
      title: 'Ready card',
      priority: 'low',
      mode: 'lightweight',
      type: 'chore',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, ready.id, 'Ready');

    const result = getNextCard(tmpDir);
    assert.equal(result.card.id, ready.id);
  });

  it('skips cards with unmet dependencies', () => {
    const dep = createCard(tmpDir, { title: 'Dependency card', completionCriteria: ['c1'] });
    const blocked = createCard(tmpDir, {
      title: 'Blocked card',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      dependencies: [dep.id],
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, blocked.id, 'Ready');

    const free = createCard(tmpDir, {
      title: 'Free card',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, free.id, 'Ready');

    const result = getNextCard(tmpDir);
    assert.equal(result.card.id, free.id);
    assert.ok(result.skippedByDeps >= 1);
  });

  it('prioritizes by priority then by how many cards depend on it', () => {
    // Use standard mode with spec so we can use 'high' priority
    const base = createCard(tmpDir, {
      title: 'High priority',
      priority: 'high',
      completionCriteria: ['c1'],
    });
    writeSpec(tmpDir, base.id, '# Spec');
    moveCard(tmpDir, base.id, 'Ready');

    const low = createCard(tmpDir, {
      title: 'Low priority',
      priority: 'low',
      mode: 'lightweight',
      type: 'chore',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, low.id, 'Ready');

    const result = getNextCard(tmpDir);
    assert.equal(result.card.id, base.id, 'Should pick higher priority');
  });

  it('among same priority, picks card that more others depend on', () => {
    const a = createCard(tmpDir, {
      title: 'A',
      priority: 'medium',
      mode: 'lightweight',
      type: 'chore',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, a.id, 'Ready');

    const b = createCard(tmpDir, {
      title: 'B',
      priority: 'medium',
      mode: 'lightweight',
      type: 'chore',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, b.id, 'Ready');

    // Create cards that depend on A
    createCard(tmpDir, { title: 'Dep1', dependencies: [a.id], type: 'chore', mode: 'lightweight', priority: 'low', completionCriteria: ['c1'] });
    createCard(tmpDir, { title: 'Dep2', dependencies: [a.id], type: 'chore', mode: 'lightweight', priority: 'low', completionCriteria: ['c1'] });
    // Create one card that depends on B
    createCard(tmpDir, { title: 'Dep3', dependencies: [b.id], type: 'chore', mode: 'lightweight', priority: 'low', completionCriteria: ['c1'] });

    const result = getNextCard(tmpDir);
    assert.equal(result.card.id, a.id, 'Should pick card that more others depend on');
  });
});

describe('Operations - getExecutionPlan', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('correctly categorizes cards into executable/blocked/needsSpec/inProgress', () => {
    // executable: lightweight in Backlog (no spec needed)
    const exec = createCard(tmpDir, {
      title: 'Executable',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });

    // needsSpec: standard in Backlog without spec
    const needsSpecCard = createCard(tmpDir, { title: 'Needs Spec', completionCriteria: ['c1'] });

    // blocked by deps
    const dep = createCard(tmpDir, { title: 'Dep', completionCriteria: ['c1'] });
    const blockedCard = createCard(tmpDir, {
      title: 'Blocked by dep',
      dependencies: [dep.id],
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });

    // inProgress: Running
    const running = createCard(tmpDir, {
      title: 'Running card',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, running.id, 'Ready');
    moveCard(tmpDir, running.id, 'Running');

    const plan = getExecutionPlan(tmpDir);
    const execIds = plan.executable.map((c) => c.id);
    assert.ok(execIds.includes(exec.id), 'Lightweight backlog card should be executable');
    assert.ok(plan.needsSpec.some((c) => c.id === needsSpecCard.id), 'Standard card without spec should need spec');
    assert.ok(plan.blocked.some((c) => c.id === blockedCard.id), 'Card with unmet deps should be blocked');
    assert.ok(plan.inProgress.some((c) => c.id === running.id), 'Running card should be in progress');
  });

  it('topological sort respects dependency order', () => {
    // Make card A already Done so its dep is satisfied
    const a = createCardAtStatus(tmpDir, 'Done', {
      title: 'A (done dep)',
      mode: 'lightweight',
      type: 'chore',
      priority: 'medium',
    });

    // Card B depends on A (which is Done) and card C depends on B
    const b = createCard(tmpDir, {
      title: 'B',
      mode: 'lightweight',
      type: 'chore',
      priority: 'medium',
      dependencies: [a.id],
      completionCriteria: ['c1'],
    });
    const c = createCard(tmpDir, {
      title: 'C',
      mode: 'lightweight',
      type: 'chore',
      priority: 'medium',
      dependencies: [b.id],
      completionCriteria: ['c1'],
    });

    const plan = getExecutionPlan(tmpDir);
    const ids = plan.executable.map((e) => e.id);
    // B should be executable (A is Done), C should be blocked (B not Done)
    assert.ok(ids.includes(b.id), 'B should be executable since A is Done');
    assert.ok(plan.blocked.some((bl) => bl.id === c.id), 'C should be blocked since B is not Done');
  });

  it('file heatmap detects multi-card file touches', () => {
    const c1 = createCard(tmpDir, {
      title: 'Card 1',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, c1.id, 'Ready');
    moveCard(tmpDir, c1.id, 'Running');
    recordRun(tmpDir, c1.id, {
      command: 'edit',
      status: 'success',
      touchedFiles: ['src/shared.js', 'src/only-c1.js'],
    });

    const c2 = createCard(tmpDir, {
      title: 'Card 2',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    moveCard(tmpDir, c2.id, 'Ready');
    moveCard(tmpDir, c2.id, 'Running');
    recordRun(tmpDir, c2.id, {
      command: 'edit',
      status: 'success',
      touchedFiles: ['src/shared.js', 'src/only-c2.js'],
    });

    const plan = getExecutionPlan(tmpDir);
    assert.ok(plan.fileHeatmap.length >= 1, 'Should have at least one heatmap entry');
    const shared = plan.fileHeatmap.find((h) => h.file === 'src/shared.js');
    assert.ok(shared, 'src/shared.js should appear in heatmap');
    assert.ok(shared.recentCards.includes(c1.id));
    assert.ok(shared.recentCards.includes(c2.id));
  });
});

describe('Operations - checkCompletion', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('fails when no runs recorded', () => {
    const card = createCard(tmpDir, {
      title: 'No runs',
      completionCriteria: ['c1'],
    });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'c1', criterion: 'c1' });
    const result = checkCompletion(tmpDir, card.id);
    assert.equal(result.pass, false);
    assert.equal(result.hasRun, false);
  });

  it('fails when criteria have no evidence', () => {
    const card = createCard(tmpDir, {
      title: 'No evidence',
      completionCriteria: ['criterion-a', 'criterion-b'],
    });
    recordRun(tmpDir, card.id, { command: 'npm test', status: 'success' });
    const result = checkCompletion(tmpDir, card.id);
    assert.equal(result.pass, false);
    assert.equal(result.missing.length, 2);
  });

  it('passes when all criteria have evidence and runs exist', () => {
    const card = createCard(tmpDir, {
      title: 'Complete',
      completionCriteria: ['c1', 'c2'],
    });
    recordRun(tmpDir, card.id, { command: 'npm test', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'c1', criterion: 'c1' });
    addEvidence(tmpDir, card.id, { type: 'command_output', description: 'c2', criterion: 'c2' });
    const result = checkCompletion(tmpDir, card.id);
    assert.equal(result.pass, true);
    assert.equal(result.satisfied, 2);
    assert.equal(result.missing.length, 0);
  });

  it('quality signal: weak_evidence for manual type without data', () => {
    const card = createCard(tmpDir, {
      title: 'Weak evidence',
      completionCriteria: ['c1'],
    });
    recordRun(tmpDir, card.id, { command: 'run', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'manual', description: 'c1', criterion: 'c1' });
    const result = checkCompletion(tmpDir, card.id);
    assert.ok(result.qualitySignals.some((s) => s.signal === 'weak_evidence'));
  });

  it('quality signal: brief_evidence for short description', () => {
    const card = createCard(tmpDir, {
      title: 'Brief',
      completionCriteria: ['c1'],
    });
    recordRun(tmpDir, card.id, { command: 'run', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'ok', criterion: 'c1' });
    const result = checkCompletion(tmpDir, card.id);
    assert.ok(result.qualitySignals.some((s) => s.signal === 'brief_evidence'));
  });

  it('quality signal: low_evidence_ratio when runs > evidence', () => {
    const card = createCard(tmpDir, {
      title: 'Low ratio',
      completionCriteria: ['c1', 'c2', 'c3'],
    });
    recordRun(tmpDir, card.id, { command: 'r1', status: 'success' });
    recordRun(tmpDir, card.id, { command: 'r2', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'c1 evidence is detailed enough', criterion: 'c1' });
    const result = checkCompletion(tmpDir, card.id);
    assert.ok(result.qualitySignals.some((s) => s.signal === 'low_evidence_ratio'));
  });
});

describe('Operations - addEvidence', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('accepts action_result evidence type', () => {
    const card = createCard(tmpDir, { title: 'AR test', completionCriteria: ['c1'] });
    const ev = addEvidence(tmpDir, card.id, {
      type: 'action_result',
      description: 'Action completed successfully',
      criterion: 'c1',
    });
    assert.equal(ev.type, 'action_result');
    assert.ok(ev.id.startsWith('ev_'));
  });

  it('rejects invalid evidence type', () => {
    const card = createCard(tmpDir, { title: 'Bad ev', completionCriteria: ['c1'] });
    assert.throws(
      () => addEvidence(tmpDir, card.id, { type: 'invalid_type', description: 'x' }),
      /非法证据类型/
    );
  });

  it('persists evidence to card and evidence directory', () => {
    const card = createCard(tmpDir, { title: 'Persist ev', completionCriteria: ['c1'] });
    const ev = addEvidence(tmpDir, card.id, {
      type: 'file_change',
      description: 'Modified main.js',
      data: 'diff content',
    });
    // Check card has the evidence
    const updatedCard = getCard(tmpDir, card.id);
    assert.ok(updatedCard.evidence.some((e) => e.id === ev.id));
    // Check evidence file exists
    const evFile = path.join(tmpDir, '.solomap', 'evidence', `${ev.id}.json`);
    assert.ok(fs.existsSync(evFile));
  });
});

describe('Operations - getReviewBrief', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('returns criteria status with evidence strength', () => {
    const card = createCard(tmpDir, {
      title: 'Review brief test',
      completionCriteria: ['criterion-a', 'criterion-b'],
    });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'criterion-a test passed with details', criterion: 'criterion-a' });
    addEvidence(tmpDir, card.id, { type: 'manual', description: 'criterion-b checked manually with sufficient detail', criterion: 'criterion-b' });

    const brief = getReviewBrief(tmpDir, card.id);
    assert.equal(brief.cardId, card.id);
    assert.equal(brief.brief.criteriaStatus.length, 2);

    const csA = brief.brief.criteriaStatus.find((cs) => cs.criterion === 'criterion-a');
    assert.equal(csA.covered, true);
    assert.equal(csA.evidenceStrength, 'strong');

    const csB = brief.brief.criteriaStatus.find((cs) => cs.criterion === 'criterion-b');
    assert.equal(csB.covered, true);
    assert.equal(csB.evidenceStrength, 'weak');
  });

  it('detects plan deviation when extra files are touched', () => {
    const card = createCard(tmpDir, {
      title: 'Deviation test',
      completionCriteria: ['c1'],
      agentPrompt: 'Modify src/main.js and lib/utils.js',
    });
    writeSpec(tmpDir, card.id, '# Spec');
    moveCard(tmpDir, card.id, 'Ready');
    moveCard(tmpDir, card.id, 'Running');
    recordRun(tmpDir, card.id, {
      command: 'edit files',
      status: 'success',
      touchedFiles: ['src/main.js', 'lib/utils.js', 'src/extra1.js', 'src/extra2.js', 'src/extra3.js'],
    });

    const brief = getReviewBrief(tmpDir, card.id);
    assert.ok(['medium', 'high'].includes(brief.brief.planDeviation.deviationLevel));
    assert.ok(brief.brief.planDeviation.extraFiles.length >= 3);
  });

  it('returns unknown deviation when no planned files', () => {
    const card = createCard(tmpDir, { title: 'No plan', completionCriteria: ['c1'] });
    const brief = getReviewBrief(tmpDir, card.id);
    assert.equal(brief.brief.planDeviation.deviationLevel, 'unknown');
  });
});

describe('Operations - getFileHistory', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('returns correct cards that touched a given file', () => {
    const c1 = createCard(tmpDir, { title: 'Card 1', completionCriteria: ['c1'] });
    const c2 = createCard(tmpDir, { title: 'Card 2', completionCriteria: ['c1'] });
    recordRun(tmpDir, c1.id, {
      command: 'edit',
      status: 'success',
      touchedFiles: ['src/shared.js'],
    });
    recordRun(tmpDir, c2.id, {
      command: 'edit',
      status: 'success',
      touchedFiles: ['src/shared.js', 'src/other.js'],
    });

    const history = getFileHistory(tmpDir, 'src/shared.js');
    assert.equal(history.file, 'src/shared.js');
    assert.equal(history.touchedBy.length, 2);
    const cardIds = history.touchedBy.map((t) => t.cardId);
    assert.ok(cardIds.includes(c1.id));
    assert.ok(cardIds.includes(c2.id));
  });

  it('returns empty for file never touched', () => {
    createCard(tmpDir, { title: 'Untouched', completionCriteria: ['c1'] });
    const history = getFileHistory(tmpDir, 'nonexistent.js');
    assert.equal(history.touchedBy.length, 0);
  });
});

// ===========================================================================
// 3. Discovery Tests
// ===========================================================================

describe('Discovery - addDiscovery', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('creates a discovery with fingerprint', () => {
    const result = addDiscovery(tmpDir, {
      source: 'todo_scan',
      title: 'Found TODO in main.js',
      description: 'Line 42: TODO fix this',
      location: { file: 'main.js', line: 42 },
    });
    assert.equal(result.added, true);
    assert.ok(result.discovery.id.startsWith('disc_'));
    assert.ok(result.discovery.fingerprint);
    assert.equal(result.discovery.status, 'pending_review');
    assert.equal(result.discovery.source, 'todo_scan');
  });

  it('deduplicates same fingerprint', () => {
    const d1 = addDiscovery(tmpDir, {
      source: 'todo_scan',
      title: 'Same TODO',
      location: { file: 'main.js', line: 42 },
      contentHash: 'abc',
    });
    assert.equal(d1.added, true);

    const d2 = addDiscovery(tmpDir, {
      source: 'todo_scan',
      title: 'Same TODO duplicate',
      location: { file: 'main.js', line: 42 },
      contentHash: 'abc',
    });
    assert.equal(d2.added, false);
    assert.equal(d2.reason, 'duplicate');
  });

  it('respects cooldown for dismissed items', () => {
    const d1 = addDiscovery(tmpDir, {
      source: 'lint_warning',
      title: 'Lint issue',
      location: { file: 'test.js', line: 10 },
      contentHash: 'xyz',
    });
    assert.equal(d1.added, true);

    // Dismiss it
    dismissDiscovery(tmpDir, d1.discovery.id, 'Not relevant');

    // Try to add the same fingerprint again - should be in cooldown
    const d2 = addDiscovery(tmpDir, {
      source: 'lint_warning',
      title: 'Lint issue again',
      location: { file: 'test.js', line: 10 },
      contentHash: 'xyz',
    });
    assert.equal(d2.added, false);
    assert.equal(d2.reason, 'in_cooldown');
  });
});

describe('Discovery - listDiscoveries', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('filters by status', () => {
    addDiscovery(tmpDir, { source: 'manual', title: 'D1', location: { file: 'a.js', line: 1 }, contentHash: '1' });
    const d2 = addDiscovery(tmpDir, { source: 'manual', title: 'D2', location: { file: 'b.js', line: 1 }, contentHash: '2' });
    dismissDiscovery(tmpDir, d2.discovery.id, 'Not needed');

    const pending = listDiscoveries(tmpDir, { status: 'pending_review' });
    assert.equal(pending.total, 1);
    assert.equal(pending.discoveries[0].title, 'D1');

    const dismissed = listDiscoveries(tmpDir, { status: 'dismissed' });
    assert.equal(dismissed.total, 1);
  });

  it('filters by source', () => {
    addDiscovery(tmpDir, { source: 'todo_scan', title: 'TODO', location: { file: 'a.js', line: 1 }, contentHash: 'a' });
    addDiscovery(tmpDir, { source: 'security_vuln', title: 'Vuln', location: { file: 'b.js', line: 1 }, contentHash: 'b' });

    const todos = listDiscoveries(tmpDir, { source: 'todo_scan' });
    assert.equal(todos.total, 1);
    assert.equal(todos.discoveries[0].source, 'todo_scan');
  });

  it('archives old pending items', () => {
    // Manually inject an old discovery
    const discPath = path.join(tmpDir, '.solomap', 'discoveries.json');
    const oldDate = new Date(Date.now() - 61 * 24 * 60 * 60 * 1000).toISOString();
    const data = {
      discoveries: [{
        id: 'disc_old',
        fingerprint: 'oldfp',
        source: 'manual',
        title: 'Old item',
        description: '',
        location: null,
        severity: 'low',
        status: 'pending_review',
        discoveredAt: oldDate,
        promotedToCardId: null,
        dismissedAt: null,
        dismissReason: null,
      }],
    };
    fs.writeFileSync(discPath, JSON.stringify(data), 'utf-8');

    const result = listDiscoveries(tmpDir);
    assert.ok(result.archivedThisRun >= 1);
    // The old item should now be archived
    const archived = listDiscoveries(tmpDir, { status: 'archived' });
    assert.ok(archived.total >= 1);
  });
});

describe('Discovery - promoteDiscovery', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('creates card from discovery and marks as promoted', () => {
    const d = addDiscovery(tmpDir, {
      source: 'test_failure',
      title: 'Failing test in auth module',
      description: 'Test xyz fails consistently',
      location: { file: 'test/auth.test.js', line: 55 },
    });

    const result = promoteDiscovery(tmpDir, d.discovery.id);
    assert.equal(result.discovery.status, 'promoted');
    assert.ok(result.card.id);
    assert.equal(result.discovery.promotedToCardId, result.card.id);
    assert.ok(result.card.title.includes('Failing test'));
  });

  it('rejects promoting non-pending discovery', () => {
    const d = addDiscovery(tmpDir, {
      source: 'manual',
      title: 'To dismiss',
      location: { file: 'x.js', line: 1 },
      contentHash: 'dd',
    });
    dismissDiscovery(tmpDir, d.discovery.id, 'Not needed');

    assert.throws(
      () => promoteDiscovery(tmpDir, d.discovery.id),
      /仅 pending_review 可 promote/
    );
  });

  it('rejects promoting non-existent discovery', () => {
    assert.throws(
      () => promoteDiscovery(tmpDir, 'disc_nonexistent'),
      /发现项不存在/
    );
  });
});

describe('Discovery - dismissDiscovery', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('requires reason', () => {
    const d = addDiscovery(tmpDir, {
      source: 'manual',
      title: 'To dismiss',
      location: { file: 'a.js', line: 1 },
      contentHash: 'dr',
    });
    assert.throws(
      () => dismissDiscovery(tmpDir, d.discovery.id, ''),
      /dismiss 需要提供原因/
    );
  });

  it('marks as dismissed with reason and timestamp', () => {
    const d = addDiscovery(tmpDir, {
      source: 'manual',
      title: 'Will dismiss',
      location: { file: 'a.js', line: 1 },
      contentHash: 'dm',
    });
    const result = dismissDiscovery(tmpDir, d.discovery.id, 'False positive');
    assert.equal(result.status, 'dismissed');
    assert.equal(result.dismissReason, 'False positive');
    assert.ok(result.dismissedAt);
  });

  it('rejects dismissing non-existent discovery', () => {
    assert.throws(
      () => dismissDiscovery(tmpDir, 'disc_nonexistent', 'reason'),
      /发现项不存在/
    );
  });
});

// ===========================================================================
// 4. Security Tests
// ===========================================================================

describe('Security - safeId', () => {
  it('accepts valid generated IDs', () => {
    assert.doesNotThrow(() => safeId('card_aabbccddeeff'));
    assert.doesNotThrow(() => safeId('ev_112233445566'));
    assert.doesNotThrow(() => safeId('disc_aabbccddeeff'));
  });

  it('accepts alphanumeric IDs with hyphens and underscores', () => {
    assert.doesNotThrow(() => safeId('my-card-123'));
    assert.doesNotThrow(() => safeId('test_card'));
  });

  it('rejects path traversal: ../../etc/passwd', () => {
    assert.throws(
      () => safeId('../../etc/passwd'),
      /ID 不合法/
    );
  });

  it('rejects path traversal: card_../foo', () => {
    assert.throws(
      () => safeId('card_../foo'),
      /ID 不合法/
    );
  });

  it('rejects IDs with slashes', () => {
    assert.throws(
      () => safeId('card/malicious'),
      /ID 不合法/
    );
  });

  it('rejects IDs with backslashes', () => {
    assert.throws(
      () => safeId('card\\malicious'),
      /ID 不合法/
    );
  });

  it('rejects empty string', () => {
    assert.throws(
      () => safeId(''),
      /ID 不合法/
    );
  });

  it('rejects non-string values', () => {
    assert.throws(
      () => safeId(null),
      /ID 不合法/
    );
    assert.throws(
      () => safeId(undefined),
      /ID 不合法/
    );
    assert.throws(
      () => safeId(123),
      /ID 不合法/
    );
  });

  it('rejects IDs with spaces', () => {
    assert.throws(
      () => safeId('card malicious'),
      /ID 不合法/
    );
  });

  it('rejects IDs with dots (potential traversal)', () => {
    assert.throws(
      () => safeId('..'),
      /ID 不合法/
    );
  });
});

// ===========================================================================
// 5. Regression Tests — 评审修复的缺陷
// ===========================================================================

describe('Regression - closeCard 状态守卫', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('rejects close from Backlog (was: silent no-op)', () => {
    const card = createCard(tmpDir, {
      title: 'Backlog card',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    recordRun(tmpDir, card.id, { command: 'x', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'manual', description: 'c1', criterion: 'c1' });
    assert.throws(() => closeCard(tmpDir, card.id), /不可关闭/);
    assert.equal(getCard(tmpDir, card.id).status, 'Backlog');
  });

  it('rejects close from Ready', () => {
    const card = createCardAtStatus(tmpDir, 'Ready');
    assert.throws(() => closeCard(tmpDir, card.id), /不可关闭/);
  });

  it('closes from Review and auto-generates digest', () => {
    const card = createCardAtStatus(tmpDir, 'Review');
    recordRun(tmpDir, card.id, { command: 'x', status: 'success' });
    addEvidence(tmpDir, card.id, { type: 'test_result', description: 'criterion-1', criterion: 'criterion-1' });
    writeReviewResult(tmpDir, card.id, { result: 'pass', comments: 'ok' });
    const closed = closeCard(tmpDir, card.id);
    assert.equal(closed.status, 'Done');
    assert.ok(closed.digest, 'closeCard 应自动生成 digest');
    const digestFile = path.join(tmpDir, '.solomap', 'digests', `${card.id}.json`);
    assert.ok(fs.existsSync(digestFile));
  });
});

describe('Regression - createCard/updateCard 域校验', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('rejects invalid type in standard mode (was: only lightweight validated)', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'X', type: 'nope', completionCriteria: ['c1'] }),
      /非法卡片类型/
    );
  });

  it('rejects invalid priority in standard mode', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'X', priority: 'critical', completionCriteria: ['c1'] }),
      /非法优先级/
    );
  });

  it('rejects zero completion criteria (card could never close)', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'X' }),
      /至少需要 1 条完成标准/
    );
  });

  it('rejects dependency on non-existent card', () => {
    assert.throws(
      () => createCard(tmpDir, { title: 'X', completionCriteria: ['c1'], dependencies: ['card_000000000000'] }),
      /依赖的卡片不存在/
    );
  });

  it('rejects self-dependency on update', () => {
    const card = createCard(tmpDir, { title: 'X', completionCriteria: ['c1'] });
    assert.throws(
      () => updateCard(tmpDir, card.id, { dependencies: [card.id] }),
      /不能依赖自身/
    );
  });

  it('rejects dependency cycle on update', () => {
    const a = createCard(tmpDir, { title: 'A', completionCriteria: ['c1'] });
    const b = createCard(tmpDir, { title: 'B', completionCriteria: ['c1'], dependencies: [a.id] });
    assert.throws(
      () => updateCard(tmpDir, a.id, { dependencies: [b.id] }),
      /依赖形成环/
    );
  });

  it('rejects invalid type on update', () => {
    const card = createCard(tmpDir, { title: 'X', completionCriteria: ['c1'] });
    assert.throws(
      () => updateCard(tmpDir, card.id, { type: 'nope' }),
      /非法卡片类型/
    );
  });
});

describe('Regression - 依赖语义统一（Cancelled 视为已解决）', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('getNextCard recommends card whose dependency was cancelled', () => {
    const dep = createCard(tmpDir, {
      title: 'Dep',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
    });
    const dependent = createCard(tmpDir, {
      title: 'Dependent',
      mode: 'lightweight',
      type: 'chore',
      priority: 'low',
      completionCriteria: ['c1'],
      dependencies: [dep.id],
    });
    moveCard(tmpDir, dependent.id, 'Ready');
    moveCard(tmpDir, dep.id, 'Ready');
    moveCard(tmpDir, dep.id, 'Blocked');
    moveCard(tmpDir, dep.id, 'Cancelled');

    const result = getNextCard(tmpDir);
    assert.ok(result.card, '依赖已取消的卡片应被推荐');
    assert.equal(result.card.id, dependent.id);
  });

  it('getExecutionPlan exposes dependencyCycles field', () => {
    const plan = getExecutionPlan(tmpDir);
    assert.ok(Array.isArray(plan.dependencyCycles));
  });
});

describe('Regression - withLock 异步互斥', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('holds the lock until async fn settles', async () => {
    const order = [];
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const first = withLock(tmpDir, async () => {
      order.push('first-start');
      await delay(80);
      order.push('first-end');
    });
    const second = withLock(tmpDir, async () => {
      order.push('second-start');
      order.push('second-end');
    });
    await Promise.all([first, second]);
    assert.deepEqual(order, ['first-start', 'first-end', 'second-start', 'second-end']);
  });

  it('releases the lock when fn throws', async () => {
    await assert.rejects(withLock(tmpDir, async () => { throw new Error('boom'); }));
    // 锁应已释放，后续调用可正常获取
    const ran = await withLock(tmpDir, async () => 'ok');
    assert.equal(ran, 'ok');
  });
});

describe('Regression - storage 损坏保护', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('throws on corrupted board.json instead of silently wiping data', () => {
    const file = path.join(tmpDir, '.solomap', 'board.json');
    fs.writeFileSync(file, 'not-json{{{', 'utf-8');
    assert.throws(() => loadBoard(tmpDir), /数据文件损坏/);
  });

  it('recovers from .bak when main file is corrupted', () => {
    const file = path.join(tmpDir, '.solomap', 'board.json');
    const original = fs.readFileSync(file, 'utf-8');
    fs.writeFileSync(file + '.bak', original, 'utf-8');
    fs.writeFileSync(file, 'corrupted{{{', 'utf-8');
    const board = loadBoard(tmpDir);
    assert.ok(Array.isArray(board.cards));
  });
});

describe('Regression - event-store seq 跨进程单调', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('assigns monotonic seqs', () => {
    const e1 = appendEvent(tmpDir, { type: 'test.a' });
    const e2 = appendEvent(tmpDir, { type: 'test.b' });
    assert.ok(e2.seq > e1.seq);
  });

  it('recovers seq from file tail even if in-memory counter is stale', () => {
    // 模拟另一个进程已写入 seq=100 的事件（本进程计数器无感知）
    const file = path.join(tmpDir, '.solomap', 'events.jsonl');
    fs.writeFileSync(file, JSON.stringify({ seq: 100, ts: new Date().toISOString(), type: 'external' }) + '\n', 'utf-8');
    const e = appendEvent(tmpDir, { type: 'test.mine' });
    assert.equal(e.seq, 101);
  });
});

describe('Regression - MCP JSON-RPC 协议', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('returns null for notifications (no response per JSON-RPC)', async () => {
    const ctx = { mode: 'single', projectDir: tmpDir, rootDir: path.dirname(tmpDir) };
    const resp = await handleMcpJsonRpc(ctx, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    assert.equal(resp, null);
  });

  it('handles initialize', async () => {
    const ctx = { mode: 'single', projectDir: tmpDir, rootDir: path.dirname(tmpDir) };
    const resp = await handleMcpJsonRpc(ctx, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }));
    assert.equal(resp.result.serverInfo.name, 'solomap-board');
  });

  it('executes write tool through the full stack (lock + handler)', async () => {
    const ctx = { mode: 'single', projectDir: tmpDir, rootDir: path.dirname(tmpDir) };
    const resp = await handleMcpJsonRpc(ctx, JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'solomap.create_card', arguments: { title: 'Via MCP', completionCriteria: ['c1'] } },
    }));
    assert.ok(resp.result.structuredContent.id.startsWith('card_'));
    assert.equal(loadBoard(tmpDir).cards.length, 1);
  });
});

describe('Regression - 路径安全边界', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('register_project rejects path escaping root', () => {
    const ctx = { mode: 'multi', rootDir: tmpDir };
    assert.throws(
      () => callTool(ctx, 'solomap.register_project', { name: 'evil', path: '../outside' }),
      /超出根目录范围/
    );
  });

  it('resolveProjectDir rejects unregistered absolute path outside root', () => {
    const ctx = { mode: 'multi', rootDir: tmpDir };
    assert.throws(
      () => resolveProjectDir(ctx, { project: '/etc' }),
      /未注册且不在根目录范围内/
    );
  });
});

describe('Regression - discovery severity 映射与幂等', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('maps critical severity to urgent priority (was: invalid priority value)', () => {
    const { discovery } = addDiscovery(tmpDir, {
      title: 'Critical finding',
      severity: 'critical',
      source: 'manual',
    });
    const { card } = promoteDiscovery(tmpDir, discovery.id);
    assert.equal(card.priority, 'urgent');
  });

  it('re-promote is idempotent and returns the same card', () => {
    const { discovery } = addDiscovery(tmpDir, { title: 'Finding', source: 'manual' });
    const first = promoteDiscovery(tmpDir, discovery.id);
    const second = promoteDiscovery(tmpDir, discovery.id);
    assert.equal(second.existed, true);
    assert.equal(second.card.id, first.card.id);
    const board = loadBoard(tmpDir);
    assert.equal(board.cards.length, 1, '不应产生重复卡片');
  });
});

// ===========================================================================
// 6. Regression Tests — 二次复核修复（HTTP 安全边界）
// ===========================================================================

describe('Regression - updateCard 完成标准校验', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('rejects clearing completionCriteria (card could never close)', () => {
    const card = createCard(tmpDir, { title: 'X', completionCriteria: ['c1'] });
    assert.throws(
      () => updateCard(tmpDir, card.id, { completionCriteria: [] }),
      /至少需要 1 条完成标准/
    );
  });
});

describe('Regression - get_events 返回结构', () => {
  let tmpDir;
  beforeEach(() => { tmpDir = makeTmpDir(); initProject(tmpDir); });
  afterEach(() => { rmDir(tmpDir); });

  it('returns { events, truncated } shape', () => {
    const ctx = { mode: 'single', projectDir: tmpDir, rootDir: path.dirname(tmpDir) };
    appendEvent(tmpDir, { type: 'test.x' });
    const result = callTool(ctx, 'solomap.get_events', {});
    assert.ok(Array.isArray(result.events));
    assert.equal(result.truncated, false);
    assert.equal(result.events.length, 1);
  });
});

describe('Regression - HTTP 安全边界（集成）', () => {
  let tmpDir;
  let server;
  let baseUrl;
  const ctxRef = {};

  function httpRequest(method, path, { body, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, baseUrl);
      const payload = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname + url.search,
          method,
          headers: {
            ...(payload ? { 'content-type': 'application/json' } : {}),
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf-8');
            let json = null;
            try { json = JSON.parse(text); } catch (e) { /* 非 JSON 响应 */ }
            resolve({ status: res.statusCode, json, text });
          });
        }
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  beforeEach(async () => {
    tmpDir = makeTmpDir();
    initProject(tmpDir);
    ctxRef.ctx = { mode: 'single', projectDir: tmpDir, rootDir: path.dirname(tmpDir) };
    server = startHttpServer(ctxRef.ctx, 0, '127.0.0.1');
    await new Promise((r) => server.on('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    rmDir(tmpDir);
  });

  it('rejects write operations via GET (CSRF via <img> vector)', async () => {
    const created = await httpRequest('POST', '/api/card/create', {
      body: { title: 'X', completionCriteria: ['c1'] },
    });
    const cardId = created.json.data.id;
    const res = await httpRequest('GET', `/api/card/cancel?cardId=${cardId}&reason=csrf`);
    assert.equal(res.status, 405);
    // 卡片状态未被改变
    assert.equal(getCard(tmpDir, cardId).status, 'Backlog');
  });

  it('rejects POST with cross-site Origin', async () => {
    const res = await httpRequest('POST', '/api/card/create', {
      body: { title: 'CSRF', completionCriteria: ['c1'] },
      headers: { origin: 'http://evil.example.com' },
    });
    assert.equal(res.status, 403);
    assert.equal(loadBoard(tmpDir).cards.length, 0);
  });

  it('accepts POST without Origin (curl / node clients)', async () => {
    const res = await httpRequest('POST', '/api/card/create', {
      body: { title: 'OK', completionCriteria: ['c1'] },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
  });

  it('returns 400 for malformed percent-encoding instead of crashing', async () => {
    const res = await httpRequest('GET', '/%ZZ');
    assert.equal(res.status, 400);
    // 服务仍然存活
    const alive = await httpRequest('GET', '/api/board');
    assert.equal(alive.status, 200);
  });

  it('returns 403 for encoded-slash path traversal attempts', async () => {
    // %2f 不会被 URL 规范化，decodeURIComponent 后还原为 ../ 触发显式穿越拦截
    const res = await httpRequest('GET', '/%2e%2e%2f%2e%2e%2fetc%2fpasswd');
    assert.equal(res.status, 403);
  });
});

describe('Regression - SOLOMAP_TOKEN 认证（集成）', () => {
  let tmpDir;
  let server;
  let baseUrl;

  beforeEach(async () => {
    tmpDir = makeTmpDir();
    initProject(tmpDir);
    process.env.SOLOMAP_TOKEN = 'test-token-123';
    // http-server 在模块加载时读取 token，需重新 require 以生效
    delete require.cache[require.resolve('../lib/http-server')];
    const freshServer = require('../lib/http-server');
    server = freshServer.startHttpServer(
      { mode: 'single', projectDir: tmpDir, rootDir: path.dirname(tmpDir) },
      0,
      '127.0.0.1'
    );
    await new Promise((r) => server.on('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    delete process.env.SOLOMAP_TOKEN;
    delete require.cache[require.resolve('../lib/http-server')];
    rmDir(tmpDir);
  });

  function rawGet(path, headers = {}) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, baseUrl);
      const req = http.request(
        { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: 'GET', headers },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }
      );
      req.on('error', reject);
      req.end();
    });
  }

  it('rejects requests without token', async () => {
    assert.equal(await rawGet('/api/board'), 401);
  });

  it('rejects requests with wrong token', async () => {
    assert.equal(await rawGet('/api/board', { authorization: 'Bearer wrong' }), 401);
  });

  it('accepts requests with correct token', async () => {
    assert.equal(await rawGet('/api/board', { authorization: 'Bearer test-token-123' }), 200);
    assert.equal(await rawGet('/api/board?token=test-token-123'), 200);
  });
});
