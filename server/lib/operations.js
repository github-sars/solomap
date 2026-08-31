'use strict';

const fs = require('fs');
const path = require('path');
const {
  CARD_STATUSES, CARD_TYPES, CARD_PRIORITIES, EVIDENCE_TYPES, REVIEW_RESULTS,
  HANDOFF_TYPES, ISSUE_TYPES, ISSUE_SEVERITIES, ORCHESTRATION_STATUSES,
  CARD_MODES, LIGHTWEIGHT_ALLOWED_TYPES, LIGHTWEIGHT_ALLOWED_PRIORITIES,
} = require('./constants');
const {
  nowIso, genId, ensureDir, writeJson,
  boardPath, loadBoard, saveBoard, findCard, specFilePath,
  safeId,
} = require('./storage');
const { validateTransition, getStaleCards } = require('./state-machine');
const { appendEvent } = require('./event-store');
const { checkCardAgainstNorthStar } = require('./north-star');

/**
 * 校验依赖列表：ID 必须存在、不能自依赖、不能形成环。
 * selfId 为待写入卡片 ID，deps 为其新的依赖列表。
 */
function validateDependencies(board, selfId, deps) {
  if (!Array.isArray(deps)) throw new Error('dependencies 必须为字符串数组');
  const ids = new Set(board.cards.map((c) => c.id));
  const uniq = [...new Set(deps)];
  for (const depId of uniq) {
    if (typeof depId !== 'string' || !depId.trim()) throw new Error('依赖卡片 ID 不能为空');
    if (depId === selfId) throw new Error(`卡片不能依赖自身: ${selfId}`);
    if (!ids.has(depId)) throw new Error(`依赖的卡片不存在: ${depId}`);
  }
  // 环检测：从每个依赖出发沿依赖链走，若能回到 selfId 则成环
  const depMap = new Map(board.cards.map((c) => [c.id, c.dependencies || []]));
  depMap.set(selfId, uniq);
  const visiting = new Set();
  const done = new Set();
  function dfs(id) {
    if (id === selfId && visiting.size > 0) return true;
    if (done.has(id)) return false;
    if (visiting.has(id)) return false;
    visiting.add(id);
    for (const next of depMap.get(id) || []) {
      if (next === selfId) return true;
      if (dfs(next)) return true;
    }
    visiting.delete(id);
    done.add(id);
    return false;
  }
  for (const depId of uniq) {
    visiting.clear();
    if (dfs(depId)) {
      throw new Error(`依赖形成环: ${selfId} -> ... -> ${depId} -> ${selfId}`);
    }
  }
  return uniq;
}

function validateCardTypeAndPriority(cardType, cardPriority) {
  if (!CARD_TYPES.includes(cardType)) {
    throw new Error(`非法卡片类型: ${cardType}，可选 ${CARD_TYPES.join(', ')}`);
  }
  if (!CARD_PRIORITIES.includes(cardPriority)) {
    throw new Error(`非法优先级: ${cardPriority}，可选 ${CARD_PRIORITIES.join(', ')}`);
  }
}

function createCard(projectDir, payload) {
  if (!payload.title || typeof payload.title !== 'string' || !payload.title.trim()) {
    throw new Error('卡片标题不能为空');
  }
  if (payload.completionCriteria && Array.isArray(payload.completionCriteria) && payload.completionCriteria.length > 50) {
    payload.completionCriteria = payload.completionCriteria.slice(0, 50);
  }
  if (payload.description && typeof payload.description === 'string' && payload.description.length > 10000) {
    payload.description = payload.description.slice(0, 10000);
  }
  const board = loadBoard(projectDir);
  const mode = payload.mode || 'standard';
  if (!CARD_MODES.includes(mode)) {
    throw new Error(`非法卡片模式: ${mode}，可选 ${CARD_MODES.join(', ')}`);
  }
  const cardType = payload.type || 'feature';
  const cardPriority = payload.priority || 'medium';
  // 所有模式都校验 type/priority 合法性（此前仅 lightweight 校验，standard 可写入任意值）
  validateCardTypeAndPriority(cardType, cardPriority);
  if (mode === 'lightweight') {
    if (!LIGHTWEIGHT_ALLOWED_TYPES.includes(cardType)) {
      throw new Error(`轻量模式仅允许类型: ${LIGHTWEIGHT_ALLOWED_TYPES.join(', ')}，当前: ${cardType}`);
    }
    if (!LIGHTWEIGHT_ALLOWED_PRIORITIES.includes(cardPriority)) {
      throw new Error(`轻量模式仅允许优先级: ${LIGHTWEIGHT_ALLOWED_PRIORITIES.join(', ')}，当前: ${cardPriority}`);
    }
  }
  // 完成标准至少 1 条：checkCompletion 要求 criteria.length >= 1 才能 pass，
  // 0 条标准的卡片永远无法关闭。此前仅前端校验，MCP 路径可绕过。
  const criteria = Array.isArray(payload.completionCriteria) ? payload.completionCriteria : [];
  if (criteria.filter((c) => typeof c === 'string' && c.trim()).length < 1) {
    throw new Error('至少需要 1 条完成标准（completionCriteria），否则卡片永远无法通过完成检查');
  }
  // 北极星冲突兜底检测（ADR-0006/0008）：机器只检出嫌疑，判定留给人类。
  // 命中嫌疑时拒绝创建，需调用方传 northStarOverride 显式越过，理由记入决策与事件日志。
  const nsCheck = checkCardAgainstNorthStar(projectDir, `${payload.title}\n${payload.description || ''}`);
  const overrideReason = typeof payload.northStarOverride === 'string' ? payload.northStarOverride.trim() : '';
  if (nsCheck.status === 'warning' && !overrideReason) {
    const lines = [];
    for (const c of nsCheck.conflicts) {
      lines.push(`- 疑似冲突非目标：「${c.nonGoal}」（命中关键词: ${c.matchedKeywords.join(', ')}）`);
    }
    if (!nsCheck.goalAlignment.aligned) {
      lines.push(`- 与北极星 ${nsCheck.goalAlignment.totalGoals} 条项目目标均无明显关联`);
    }
    throw new Error(
      '北极星检测到疑似冲突，已阻断创建：\n' + lines.join('\n') +
      '\n请先与用户讨论确认：若确实要做（或属误报），重新调用并传 northStarOverride 参数说明理由；' +
      '否则修改卡片内容。禁止未经用户确认自行越过。'
    );
  }
  // 先生成 ID 再校验依赖（新卡尚无被依赖方，不会成环，但可检自依赖与存在性）
  const newCardId = genId('card');
  const dependencies = validateDependencies(board, newCardId, payload.dependencies || []);
  const card = {
    id: newCardId,
    title: payload.title,
    description: payload.description || '',
    type: cardType,
    priority: cardPriority,
    mode,
    status: 'Backlog',
    agentPrompt: payload.agentPrompt || '',
    completionCriteria: criteria,
    dependencies,
    evidence: [],
    runs: [],
    reviews: [],
    decisions: [],
    digest: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  if (nsCheck.status === 'warning') {
    // 显式越过：冲突嫌疑与理由一并留痕，供复盘统计"哪些非目标被反复越过"
    card.northStarOverride = {
      reason: overrideReason,
      conflicts: nsCheck.conflicts,
      goalAlignment: nsCheck.goalAlignment,
      overriddenAt: nowIso(),
    };
    card.decisions.push({
      id: genId('dec'),
      question: `卡片疑似与北极星冲突（${nsCheck.file}），是否创建？`,
      decision: '创建（显式越过）',
      reason: overrideReason,
      alternatives: ['修改卡片内容', '修订北极星非目标'],
      createdAt: nowIso(),
    });
  }
  board.cards.push(card);
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'card.created',
    cardId: card.id,
    payload: { title: card.title, type: card.type, priority: card.priority, mode, northStarCheck: nsCheck.status },
    agent: payload._meta?.agentId || 'unknown',
  });
  if (nsCheck.status === 'warning') {
    appendEvent(projectDir, {
      type: 'card.north_star_overridden',
      cardId: card.id,
      payload: { reason: overrideReason, conflicts: nsCheck.conflicts.map((c) => c.nonGoal) },
      agent: payload._meta?.agentId || 'unknown',
    });
  }
  return card;
}

function updateCard(projectDir, cardId, patch) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  // 与 createCard 一致的域校验：type/priority 合法性、依赖存在性与环
  if (patch.type !== undefined) validateCardTypeAndPriority(patch.type, patch.priority !== undefined ? patch.priority : card.priority);
  if (patch.priority !== undefined) validateCardTypeAndPriority(patch.type !== undefined ? patch.type : card.type, patch.priority);
  if (patch.dependencies !== undefined) {
    patch.dependencies = validateDependencies(board, cardId, patch.dependencies);
  }
  // completionCriteria 不可清空：0 条标准的卡片永远无法通过完成检查、无法关闭
  if (patch.completionCriteria !== undefined) {
    const list = Array.isArray(patch.completionCriteria) ? patch.completionCriteria : [];
    if (list.filter((c) => typeof c === 'string' && c.trim()).length < 1) {
      throw new Error('至少需要 1 条完成标准（completionCriteria），否则卡片永远无法通过完成检查');
    }
  }
  const allowed = ['title', 'description', 'type', 'priority', 'agentPrompt', 'completionCriteria', 'dependencies'];
  for (const k of allowed) {
    if (patch[k] !== undefined) card[k] = patch[k];
  }
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'card.updated',
    cardId,
    payload: { fields: Object.keys(patch).filter((k) => allowed.includes(k)) },
    agent: patch._meta?.agentId || 'unknown',
  });
  return card;
}

function moveCard(projectDir, cardId, targetStatus, opts = {}) {
  safeId(cardId);
  if (!CARD_STATUSES.includes(targetStatus)) {
    throw new Error(`非法状态: ${targetStatus}`);
  }
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);

  const fromStatus = card.status;
  validateTransition(fromStatus, targetStatus);

  if (card.status === 'Backlog' && targetStatus === 'Ready' && !opts.skipSpecGate) {
    if (card.mode === 'lightweight') {
      appendEvent(projectDir, {
        type: 'gate.soft_warning',
        cardId,
        payload: { gate: 'spec', message: '轻量模式跳过 Spec 门禁' },
        agent: opts._meta?.agentId || 'unknown',
      });
    } else {
      const specFile = specFilePath(projectDir, cardId);
      if (!fs.existsSync(specFile)) {
        throw new Error(
          '进入 Ready 失败：未发现 Spec 文件。请先调用 solomap.write_spec 写入 .solomap/specs/' +
          cardId + '.md，或触发 solomap-kit-spec Skill 完成规划。'
        );
      }
    }
    if (!card.specPath) {
      const specFile = specFilePath(projectDir, cardId);
      if (fs.existsSync(specFile)) {
        card.specPath = path.join('.solomap', 'specs', `${cardId}.md`);
        card.specWrittenAt = card.specWrittenAt || nowIso();
      }
    }
  }

  if (targetStatus === 'Done') {
    const lastReview = card.reviews[card.reviews.length - 1];
    if (!lastReview || !['pass', 'needs_user_confirmation'].includes(lastReview.result)) {
      throw new Error('进入 Done 失败：最近一次复核结果必须为 pass 或 needs_user_confirmation');
    }
  }

  card.status = targetStatus;
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'card.moved',
    cardId,
    payload: { from: fromStatus, to: targetStatus },
    agent: opts._meta?.agentId || 'unknown',
  });
  return card;
}

function cancelCard(projectDir, cardId, reason) {
  safeId(cardId);
  if (!reason || !reason.trim()) throw new Error('取消卡片需要提供原因');
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);

  const fromStatus = card.status;
  validateTransition(fromStatus, 'Cancelled');

  card.status = 'Cancelled';
  card.cancellationReason = reason;
  card.cancelledAt = nowIso();
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'card.cancelled',
    cardId,
    payload: { from: fromStatus, reason },
    agent: 'unknown',
  });
  return card;
}

function writeSpec(projectDir, cardId, content) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  if (!content || !content.trim()) throw new Error('Spec 内容不能为空');
  const file = specFilePath(projectDir, cardId);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, content, 'utf-8');
  card.specPath = path.join('.solomap', 'specs', `${cardId}.md`);
  card.specWrittenAt = nowIso();
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'spec.written',
    cardId,
    payload: { specPath: card.specPath, length: content.length },
    agent: 'unknown',
  });
  return { cardId, specPath: card.specPath, length: content.length };
}

function readSpec(projectDir, cardId) {
  safeId(cardId);
  const file = specFilePath(projectDir, cardId);
  if (!fs.existsSync(file)) return { cardId, exists: false, content: '' };
  return { cardId, exists: true, content: fs.readFileSync(file, 'utf-8') };
}

function updateProjectName(projectDir, newName) {
  if (!newName || !String(newName).trim()) throw new Error('项目名不能为空');
  const board = loadBoard(projectDir);
  const oldName = board.projectName;
  board.projectName = String(newName).trim();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'project.renamed',
    payload: { from: oldName, to: board.projectName },
    agent: 'unknown',
  });
  return { projectName: board.projectName, projectPath: projectDir };
}

function addEvidence(projectDir, cardId, evidence) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  if (!EVIDENCE_TYPES.includes(evidence.type)) {
    throw new Error(`非法证据类型: ${evidence.type}`);
  }
  const record = {
    id: genId('ev'),
    type: evidence.type,
    description: evidence.description || '',
    data: evidence.data || '',
    criterion: evidence.criterion || '',
    createdAt: nowIso(),
  };
  card.evidence.push(record);
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  writeJson(path.join(boardPath(projectDir), 'evidence', `${record.id}.json`), { cardId, ...record });
  appendEvent(projectDir, {
    type: 'evidence.added',
    cardId,
    payload: { evidenceId: record.id, type: evidence.type, criterion: evidence.criterion },
    agent: evidence._meta?.agentId || 'unknown',
  });
  return record;
}

function recordRun(projectDir, cardId, run) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  let touchedFiles = run.touchedFiles || [];
  if (touchedFiles.length > 200) touchedFiles = touchedFiles.slice(0, 200);
  let outputSummary = run.outputSummary || '';
  if (outputSummary.length > 5000) outputSummary = outputSummary.slice(0, 5000);
  const record = {
    id: genId('run'),
    agentCli: run.agentCli || 'unknown',
    command: run.command || '',
    status: run.status || 'success',
    outputSummary,
    touchedFiles,
    baseCommit: run.baseCommit || null,
    headCommit: run.headCommit || null,
    workingBranch: run.workingBranch || null,
    diffSummary: run.diffSummary || null,
    testCommands: run.testCommands || [],
    testResults: run.testResults || [],
    createdAt: nowIso(),
  };
  card.runs.push(record);
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  writeJson(path.join(boardPath(projectDir), 'runs', `${record.id}.json`), { cardId, ...record });
  appendEvent(projectDir, {
    type: 'run.recorded',
    cardId,
    payload: { runId: record.id, status: record.status, agentCli: record.agentCli },
    agent: run._meta?.agentId || run.agentCli || 'unknown',
  });
  return record;
}

function checkCompletion(projectDir, cardId) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  const criteria = card.completionCriteria || [];
  const result = {
    cardId,
    total: criteria.length,
    satisfied: 0,
    missing: [],
    hasRun: card.runs.length > 0,
    pass: false,
    details: [],
    qualitySignals: [],
  };
  for (const criterion of criteria) {
    const matchedEvidence = card.evidence.find(
      (ev) => ev.criterion === criterion || (ev.description && ev.description === criterion)
    );
    const covered = !!matchedEvidence;
    if (covered) {
      result.satisfied += 1;
      if (matchedEvidence.type === 'manual' && !matchedEvidence.data) {
        result.qualitySignals.push({
          criterion,
          signal: 'weak_evidence',
          message: `标准"${criterion}"的证据为 manual 类型且无附加数据，建议补充可验证的证据`,
        });
      }
      if (matchedEvidence.description && matchedEvidence.description.length < 20) {
        result.qualitySignals.push({
          criterion,
          signal: 'brief_evidence',
          message: `标准"${criterion}"的证据描述过短（${matchedEvidence.description.length}字），可能不够具体`,
        });
      }
    } else {
      result.missing.push(criterion);
    }
    result.details.push({ criterion, covered, matchedEvidence: covered ? matchedEvidence : null });
  }
  if (card.runs.length > 0 && card.evidence.length < criteria.length) {
    result.qualitySignals.push({
      signal: 'low_evidence_ratio',
      message: `${card.runs.length} 次执行但仅 ${card.evidence.length} 条证据（${criteria.length} 条标准），证据密度偏低`,
    });
  }
  result.pass = result.hasRun && result.missing.length === 0 && criteria.length >= 1;
  return result;
}

function requestReview(projectDir, cardId) {
  safeId(cardId);
  return moveCard(projectDir, cardId, 'Review');
}

function writeReviewResult(projectDir, cardId, review) {
  safeId(cardId);
  if (!REVIEW_RESULTS.includes(review.result)) {
    throw new Error(`非法复核结果: ${review.result}`);
  }
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  const record = {
    id: genId('rev'),
    result: review.result,
    comments: review.comments || '',
    reviewer: review.reviewer || 'agent',
    createdAt: nowIso(),
  };
  card.reviews.push(record);
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  writeJson(path.join(boardPath(projectDir), 'reviews', `${record.id}.json`), { cardId, ...record });
  appendEvent(projectDir, {
    type: 'review.written',
    cardId,
    payload: { reviewId: record.id, result: review.result },
    agent: review._meta?.agentId || review.reviewer || 'unknown',
  });
  return record;
}

function closeCard(projectDir, cardId) {
  safeId(cardId);
  // 状态守卫（先于完成检查，报错更清晰）：仅 Running/NeedsEvidence/Review 可关闭。
  // 此前 Ready/Backlog/Blocked 状态下函数会静默返回未变更的卡片，
  // 让调用方误以为已关闭。
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  const CLOSABLE_STATUSES = ['Running', 'NeedsEvidence', 'Review'];
  if (!CLOSABLE_STATUSES.includes(card.status)) {
    throw new Error(
      `当前状态 ${card.status} 不可关闭：请先执行卡片（移到 Running），`
      + '提交 Review 并通过复核后再关闭。'
    );
  }
  const check = checkCompletion(projectDir, cardId);
  if (!check.pass) {
    throw new Error(`完成检查未通过：${check.missing.length} 条标准缺证据，hasRun=${check.hasRun}`);
  }

  if (card.mode === 'lightweight' && (card.completionCriteria || []).length <= 1) {
    const lastReview = card.reviews[card.reviews.length - 1];
    if (!lastReview || !['pass', 'needs_user_confirmation'].includes(lastReview.result)) {
      const autoReview = {
        id: genId('rev'),
        result: 'pass',
        comments: '轻量模式自动通过：单条完成标准已满足，checkCompletion 通过',
        reviewer: 'auto_pass',
        createdAt: nowIso(),
      };
      card.reviews.push(autoReview);
      card.updatedAt = nowIso();
      saveBoard(projectDir, board);
      appendEvent(projectDir, {
        type: 'review.auto_passed',
        cardId,
        payload: { reviewId: autoReview.id, mode: 'lightweight' },
        agent: 'system',
      });
    }
  }

  const freshBoard = loadBoard(projectDir);
  const freshCard = findCard(freshBoard, cardId);
  const lastReview = freshCard.reviews[freshCard.reviews.length - 1];
  if (!lastReview || (lastReview.result !== 'pass' && lastReview.result !== 'needs_user_confirmation')) {
    throw new Error('关闭前需要 pass 或 needs_user_confirmation 的复核结果');
  }

  if (freshCard.status === 'Running' || freshCard.status === 'NeedsEvidence') {
    moveCard(projectDir, cardId, 'Review');
  }
  const currentCard = loadBoard(projectDir).cards.find((c) => c.id === cardId);
  if (currentCard.status === 'Review') {
    moveCard(projectDir, cardId, 'Done');
  }
  // 关闭即归档：自动生成 digest，避免 close + generate_digest 两步调用的非原子窗口
  generateDigest(projectDir, cardId);
  return loadBoard(projectDir).cards.find((c) => c.id === cardId);
}

function generateDigest(projectDir, cardId) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  const digest = {
    cardId,
    title: card.title,
    status: card.status,
    completionCriteria: card.completionCriteria,
    runsCount: card.runs.length,
    evidenceCount: card.evidence.length,
    decisionsCount: (card.decisions || []).length,
    issuesCount: (card.issues || []).length,
    handoffsCount: (card.handoffIndex || []).length,
    latestRun: card.runs[card.runs.length - 1] || null,
    latestReview: card.reviews[card.reviews.length - 1] || null,
    orchestration: card.orchestration || null,
    touchedFiles: Array.from(new Set(card.runs.flatMap((r) => r.touchedFiles || []))),
    generatedAt: nowIso(),
  };
  card.digest = digest;
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  writeJson(path.join(boardPath(projectDir), 'digests', `${cardId}.json`), digest);
  appendEvent(projectDir, {
    type: 'digest.generated',
    cardId,
    payload: { runsCount: digest.runsCount, evidenceCount: digest.evidenceCount },
    agent: 'unknown',
  });
  return digest;
}

/**
 * 统一的依赖满足判定：依赖 Done 或 Cancelled 均视为已解决。
 * 此前 getNextCard（仅 Done）与 getExecutionPlan（Done+Cancelled）语义不一致，
 * 导致依赖已取消的卡片在计划中被认为可执行、却永远不被推荐。
 */
function resolveDependencySets(board) {
  return {
    doneIds: new Set(board.cards.filter((c) => c.status === 'Done').map((c) => c.id)),
    cancelledIds: new Set(board.cards.filter((c) => c.status === 'Cancelled').map((c) => c.id)),
  };
}

function depsReadyWith(card, doneIds, cancelledIds) {
  if (!card.dependencies || card.dependencies.length === 0) return true;
  return card.dependencies.every((depId) => doneIds.has(depId) || cancelledIds.has(depId));
}

function getNextCard(projectDir) {
  const board = loadBoard(projectDir);
  const { doneIds, cancelledIds } = resolveDependencySets(board);
  const priorityRank = { urgent: 0, high: 1, medium: 2, low: 3 };

  function depsReady(card) {
    return depsReadyWith(card, doneIds, cancelledIds);
  }

  function byPriorityThenDeps(a, b) {
    const pa = priorityRank[a.priority] ?? 9;
    const pb = priorityRank[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    const aBlocks = board.cards.filter((c) => (c.dependencies || []).includes(a.id)).length;
    const bBlocks = board.cards.filter((c) => (c.dependencies || []).includes(b.id)).length;
    return bBlocks - aBlocks;
  }

  const ready = board.cards
    .filter((c) => c.status === 'Ready' && depsReady(c))
    .sort(byPriorityThenDeps);
  if (ready.length > 0) {
    const skipped = board.cards.filter((c) => c.status === 'Ready' && !depsReady(c));
    return {
      card: ready[0],
      reason: '优先级最高且依赖已满足的 Ready 卡片',
      skippedByDeps: skipped.length,
    };
  }
  const backlog = board.cards
    .filter((c) => c.status === 'Backlog' && depsReady(c))
    .sort(byPriorityThenDeps);
  if (backlog.length > 0) {
    return { card: backlog[0], reason: '无可执行 Ready 卡片，回退到依赖已满足的 Backlog', skippedByDeps: 0 };
  }
  const blockedByDeps = board.cards.filter(
    (c) => ['Ready', 'Backlog'].includes(c.status) && !depsReady(c)
  );
  return {
    card: null,
    reason: blockedByDeps.length > 0
      ? `没有可推进的卡片（${blockedByDeps.length} 张因依赖未满足被跳过）`
      : '没有可推进的卡片，请新建卡片或解除阻塞',
    skippedByDeps: blockedByDeps.length,
  };
}

function getExecutionPlan(projectDir) {
  const board = loadBoard(projectDir);
  const { doneIds, cancelledIds } = resolveDependencySets(board);

  function depsReady(card) {
    return depsReadyWith(card, doneIds, cancelledIds);
  }

  function getMissingDeps(card) {
    return (card.dependencies || []).filter((depId) => !doneIds.has(depId) && !cancelledIds.has(depId));
  }

  const executable = [];
  const blocked = [];
  const needsSpec = [];
  const inProgress = [];

  for (const card of board.cards) {
    if (['Done', 'Cancelled'].includes(card.status)) continue;
    if (['Running', 'NeedsEvidence', 'Review'].includes(card.status)) {
      inProgress.push({ id: card.id, title: card.title, status: card.status, priority: card.priority });
      continue;
    }
    if (card.status === 'Blocked') {
      blocked.push({ id: card.id, title: card.title, reason: 'status_blocked', priority: card.priority });
      continue;
    }
    if (!depsReady(card)) {
      blocked.push({
        id: card.id, title: card.title, reason: 'dependency_unmet',
        priority: card.priority, pendingDeps: getMissingDeps(card),
      });
      continue;
    }
    if (card.status === 'Backlog') {
      const specFile = specFilePath(projectDir, card.id);
      if (!fs.existsSync(specFile) && card.mode !== 'lightweight') {
        needsSpec.push({ id: card.id, title: card.title, priority: card.priority });
        continue;
      }
    }
    executable.push(card);
  }

  const { sorted, cycles } = topologicalSort(executable);

  const fileTouchCounts = {};
  for (const card of board.cards) {
    if (!['Done', 'Cancelled'].includes(card.status)) {
      const files = new Set((card.runs || []).flatMap((r) => r.touchedFiles || []));
      for (const f of files) {
        if (!fileTouchCounts[f]) fileTouchCounts[f] = [];
        fileTouchCounts[f].push(card.id);
      }
    }
  }
  const fileHeatmap = Object.entries(fileTouchCounts)
    .filter(([, ids]) => ids.length >= 2)
    .map(([file, ids]) => ({
      file,
      recentCards: ids,
      heatLevel: ids.length >= 3 ? 'hot' : 'warm',
      warning: `该文件在 ${ids.length} 张卡片中被修改`,
    }));

  return {
    totalCards: board.cards.length,
    doneCount: doneIds.size,
    cancelledCount: cancelledIds.size,
    executable: sorted.map((c) => ({ id: c.id, title: c.title, priority: c.priority, status: c.status, mode: c.mode })),
    needsSpec,
    blocked,
    inProgress,
    dependencyCycles: cycles,
    suggestedBatchSize: sorted.length,
    estimatedPhases: countPhases(sorted),
    fileHeatmap,
  };
}

/**
 * 拓扑排序（Kahn 算法，按优先级出队）。
 * 返回 { sorted, cycles }：cycles 为因依赖环无法排序的卡片 ID 列表，
 * 这些卡片仍会追加到 sorted 末尾以保持在计划中可见，但调用方应提示用户解环。
 */
function topologicalSort(cards) {
  const cardMap = new Map(cards.map((c) => [c.id, c]));
  const inDegree = new Map();
  const graph = new Map();

  for (const c of cards) {
    inDegree.set(c.id, 0);
    graph.set(c.id, []);
  }

  for (const c of cards) {
    for (const depId of c.dependencies || []) {
      if (cardMap.has(depId)) {
        graph.get(depId).push(c.id);
        inDegree.set(c.id, (inDegree.get(c.id) || 0) + 1);
      }
    }
  }

  const queue = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }

  const priorityRank = { urgent: 0, high: 1, medium: 2, low: 3 };
  const result = [];
  while (queue.length > 0) {
    queue.sort((a, b) => {
      const ca = cardMap.get(a);
      const cb = cardMap.get(b);
      return (priorityRank[ca.priority] ?? 9) - (priorityRank[cb.priority] ?? 9);
    });
    const id = queue.shift();
    result.push(cardMap.get(id));
    for (const next of graph.get(id) || []) {
      inDegree.set(next, inDegree.get(next) - 1);
      if (inDegree.get(next) === 0) queue.push(next);
    }
  }

  const cycles = [];
  if (result.length < cards.length) {
    const missing = cards.filter((c) => !result.find((r) => r.id === c.id));
    for (const c of missing) {
      cycles.push(c.id);
      result.push(c);
    }
  }

  return { sorted: result, cycles };
}

function countPhases(sortedCards) {
  if (sortedCards.length === 0) return 0;
  const idToPhase = new Map();
  let maxPhase = 0;
  for (const card of sortedCards) {
    let phase = 0;
    for (const depId of card.dependencies || []) {
      if (idToPhase.has(depId)) {
        phase = Math.max(phase, idToPhase.get(depId) + 1);
      }
    }
    idToPhase.set(card.id, phase);
    maxPhase = Math.max(maxPhase, phase);
  }
  return maxPhase + 1;
}

function getCard(projectDir, cardId) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  return card;
}

function recordDecision(projectDir, cardId, decision) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  if (!card.decisions) card.decisions = [];
  const record = {
    id: genId('dec'),
    question: decision.question || '',
    decision: decision.decision || '',
    reason: decision.reason || '',
    alternatives: decision.alternatives || [],
    createdAt: nowIso(),
  };
  card.decisions.push(record);
  card.progressUpdatedAt = nowIso();
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'decision.recorded',
    cardId,
    payload: { decisionId: record.id, question: record.question },
    agent: decision._meta?.agentId || 'unknown',
  });
  return record;
}

function listDecisions(projectDir, cardId) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  return card.decisions || [];
}

function computeProjectHealth(projectDir) {
  const board = loadBoard(projectDir);
  const counts = {
    Backlog: 0, Ready: 0, Running: 0, NeedsEvidence: 0,
    Review: 0, Done: 0, Blocked: 0, Cancelled: 0,
  };
  for (const c of board.cards) counts[c.status] = (counts[c.status] || 0) + 1;
  const staleCards = getStaleCards(board.cards);
  let level = 'green';
  if (counts.Blocked > 0) level = 'red';
  else if (staleCards.length > 0) level = 'orange';
  else if (counts.NeedsEvidence > 0) level = 'yellow';
  return { projectName: board.projectName, counts, level, total: board.cards.length, staleCards };
}

function updateOrchestration(projectDir, cardId, patch) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);

  const WHITELIST = [
    'automationStatus', 'assignedRole', 'currentRound', 'reviseCount',
    'replanCount', 'retryCount', 'pauseReason', 'lastEscalationType',
    'specVersion', 'workspaceInfo',
  ];
  const invalidKeys = Object.keys(patch).filter((k) => k !== '_meta' && !WHITELIST.includes(k));
  if (invalidKeys.length > 0) {
    throw new Error(`非法 orchestration 字段: ${invalidKeys.join(', ')}`);
  }
  if (patch.automationStatus && !ORCHESTRATION_STATUSES.includes(patch.automationStatus)) {
    throw new Error(`非法 automationStatus: ${patch.automationStatus}`);
  }

  if (!card.orchestration) card.orchestration = {};
  for (const k of WHITELIST) {
    if (patch[k] !== undefined) {
      if (k === 'workspaceInfo') {
        if (!card.orchestration.workspaceInfo) card.orchestration.workspaceInfo = {};
        Object.assign(card.orchestration.workspaceInfo, patch[k]);
      } else {
        card.orchestration[k] = patch[k];
      }
    }
  }
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'orchestration.updated',
    cardId,
    payload: { fields: Object.keys(patch).filter((k) => k !== '_meta') },
    agent: patch._meta?.agentId || 'unknown',
  });
  return card;
}

function writeHandoff(projectDir, cardId, handoff) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  if (!HANDOFF_TYPES.includes(handoff.type)) {
    throw new Error(`非法 handoff 类型: ${handoff.type}`);
  }
  if (!handoff.content || !handoff.content.trim()) {
    throw new Error('Handoff 内容不能为空');
  }
  if (!handoff.role || !handoff.role.trim()) {
    throw new Error('Handoff 角色不能为空');
  }
  handoff.role = handoff.role.replace(/[\\/]/g, '').replace(/[^a-zA-Z0-9_-]/g, '');

  if (!card.handoffIndex) card.handoffIndex = [];
  const seq = String(card.handoffIndex.length + 1).padStart(3, '0');
  const ts = nowIso();
  const safeTsStr = ts.replace(/:/g, '-');
  const id = `${seq}-${handoff.role.toLowerCase()}-${safeTsStr}`;
  const fileName = `${id}.md`;
  const dir = path.join(boardPath(projectDir), 'handoffs', cardId);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, fileName), handoff.content, 'utf-8');

  const entry = { id, role: handoff.role, type: handoff.type, createdAt: ts };
  card.handoffIndex.push(entry);
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'handoff.written',
    cardId,
    payload: { handoffId: id, role: handoff.role, type: handoff.type },
    agent: handoff._meta?.agentId || 'unknown',
  });
  return entry;
}

function readHandoff(projectDir, cardId, opts = {}) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);

  let entries = card.handoffIndex || [];
  if (opts.role) {
    entries = entries.filter((e) => e.role === opts.role);
  }
  if (opts.limit) {
    entries = entries.slice(-opts.limit);
  }

  const dir = path.join(boardPath(projectDir), 'handoffs', cardId);
  return entries.map((entry) => {
    const filePath = path.join(dir, `${entry.id}.md`);
    let content = '';
    if (fs.existsSync(filePath)) {
      content = fs.readFileSync(filePath, 'utf-8');
    }
    return { ...entry, content };
  });
}

function raiseIssue(projectDir, cardId, issue) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  if (!ISSUE_TYPES.includes(issue.issueType)) {
    throw new Error(`非法 issue 类型: ${issue.issueType}`);
  }
  if (!ISSUE_SEVERITIES.includes(issue.severity)) {
    throw new Error(`非法 issue 严重度: ${issue.severity}`);
  }
  if (!issue.summary || !issue.summary.trim()) {
    throw new Error('Issue 摘要不能为空');
  }

  const record = {
    id: genId('iss'),
    issueType: issue.issueType,
    severity: issue.severity,
    summary: issue.summary,
    details: issue.details || '',
    attempts: issue.attempts || 0,
    attemptedFixes: issue.attemptedFixes || [],
    recommendedNextStep: issue.recommendedNextStep || '',
    createdAt: nowIso(),
  };

  if (!card.issues) card.issues = [];
  card.issues.push(record);
  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  const issueDir = path.join(boardPath(projectDir), 'issues', cardId);
  ensureDir(issueDir);
  writeJson(path.join(issueDir, `${record.id}.json`), { cardId, ...record });
  appendEvent(projectDir, {
    type: 'issue.raised',
    cardId,
    payload: { issueId: record.id, issueType: record.issueType, severity: record.severity },
    agent: issue._meta?.agentId || 'unknown',
  });
  return record;
}

function requestSpecChange(projectDir, cardId, request) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);
  if (request.currentSpecVersion === undefined || request.currentSpecVersion === null) {
    throw new Error('必须提供 currentSpecVersion');
  }
  if (!request.issue || !request.issue.trim()) {
    throw new Error('必须描述变更原因 (issue)');
  }
  if (!request.proposedChange || !request.proposedChange.trim()) {
    throw new Error('必须提供变更建议 (proposedChange)');
  }

  const record = {
    id: genId('sc'),
    cardId,
    currentSpecVersion: request.currentSpecVersion,
    issue: request.issue,
    proposedChange: request.proposedChange,
    affectedCriteria: request.affectedCriteria || [],
    impact: request.impact || '',
    blocksExecution: request.blocksExecution || false,
    createdAt: nowIso(),
  };

  const dir = path.join(boardPath(projectDir), 'spec-changes', cardId);
  ensureDir(dir);
  const existingFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const seq = String(existingFiles.length + 1).padStart(3, '0');
  writeJson(path.join(dir, `${seq}.json`), record);

  card.updatedAt = nowIso();
  saveBoard(projectDir, board);
  appendEvent(projectDir, {
    type: 'spec_change.requested',
    cardId,
    payload: {
      specChangeId: record.id,
      currentSpecVersion: record.currentSpecVersion,
      blocksExecution: record.blocksExecution,
    },
    agent: request._meta?.agentId || 'unknown',
  });
  return record;
}

function getBoard(projectDir, opts = {}) {
  const board = loadBoard(projectDir);
  let cards = board.cards;
  if (opts.status) {
    const statuses = Array.isArray(opts.status) ? opts.status : [opts.status];
    cards = cards.filter((c) => statuses.includes(c.status));
  }
  if (opts.fields) {
    const fields = opts.fields;
    cards = cards.map((c) => {
      const out = {};
      for (const f of fields) if (c[f] !== undefined) out[f] = c[f];
      return out;
    });
  }
  const total = board.cards.length;
  if (opts.offset) cards = cards.slice(opts.offset);
  if (opts.limit) cards = cards.slice(0, opts.limit);
  return { ...board, cards, _total: total, projectPath: projectDir };
}

function getReviewBrief(projectDir, cardId) {
  safeId(cardId);
  const board = loadBoard(projectDir);
  const card = findCard(board, cardId);
  if (!card) throw new Error(`卡片不存在: ${cardId}`);

  const check = checkCompletion(projectDir, cardId);
  const spec = readSpec(projectDir, cardId);

  const EVIDENCE_STRENGTH = {
    test_result: 'strong',
    command_output: 'medium',
    file_change: 'medium',
    screenshot: 'medium',
    action_result: 'medium',
    manual: 'weak',
  };

  const criteriaStatus = (card.completionCriteria || []).map((criterion) => {
    const detail = check.details.find((d) => d.criterion === criterion);
    const ev = detail?.matchedEvidence;
    return {
      criterion,
      covered: detail?.covered || false,
      evidenceType: ev?.type || null,
      evidenceStrength: ev ? (EVIDENCE_STRENGTH[ev.type] || 'weak') : null,
      evidencePreview: ev ? (ev.description || '').slice(0, 100) : null,
    };
  });

  const allTouchedFiles = Array.from(new Set((card.runs || []).flatMap((r) => r.touchedFiles || [])));
  const plannedFiles = [];
  if (card.agentPrompt) {
    const filePattern = /(?:src|lib|server|skills|pages|components|utils|api|test|tests)\/[\w/.@-]+\.\w+/g;
    const matches = card.agentPrompt.match(filePattern);
    if (matches) plannedFiles.push(...matches);
  }

  const extraFiles = allTouchedFiles.filter((f) => plannedFiles.length > 0 && !plannedFiles.includes(f));
  const deviationLevel = plannedFiles.length === 0 ? 'unknown'
    : extraFiles.length === 0 ? 'none'
    : extraFiles.length <= 2 ? 'low'
    : extraFiles.length <= Math.ceil(plannedFiles.length * 0.5) ? 'medium'
    : 'high';

  const lastRun = card.runs[card.runs.length - 1];
  const diffStats = lastRun ? {
    baseCommit: lastRun.baseCommit,
    headCommit: lastRun.headCommit,
    diffCommand: lastRun.baseCommit && lastRun.headCommit
      ? `git diff ${lastRun.baseCommit}..${lastRun.headCommit}`
      : null,
    filesChanged: allTouchedFiles.length,
  } : null;

  const risks = [];
  for (const cs of criteriaStatus) {
    if (cs.covered && cs.evidenceStrength === 'weak') {
      risks.push(`标准"${cs.criterion}"的证据为 ${cs.evidenceType} 类型，建议补充可验证的证据`);
    }
  }
  if (deviationLevel === 'high') {
    risks.push(`计划偏离度高：${extraFiles.length} 个计划外文件被修改`);
  }
  if (check.qualitySignals.length > 0) {
    for (const sig of check.qualitySignals) {
      risks.push(sig.message);
    }
  }

  const reviewSuggestions = [];
  if (extraFiles.length > 0) {
    reviewSuggestions.push(`建议重点审阅计划外新增文件: ${extraFiles.slice(0, 3).join(', ')}`);
  }
  const weakCriteria = criteriaStatus.filter((cs) => cs.evidenceStrength === 'weak');
  if (weakCriteria.length > 0) {
    reviewSuggestions.push(`${weakCriteria.length} 条标准的证据强度为 weak，建议要求补充 test_result 或 command_output 证据`);
  }

  return {
    cardId,
    title: card.title,
    mode: card.mode || 'standard',
    brief: {
      specExists: spec.exists,
      criteriaStatus,
      planDeviation: {
        plannedFiles,
        actualFiles: allTouchedFiles,
        extraFiles,
        deviationLevel,
      },
      diffStats,
      risks,
      decisions: (card.decisions || []).map((d) => ({ question: d.question, decision: d.decision, reason: d.reason })),
      reviewSuggestions,
      qualitySignals: check.qualitySignals,
    },
  };
}

function getFileHistory(projectDir, file) {
  const board = loadBoard(projectDir);
  const touchedBy = [];
  for (const card of board.cards) {
    for (const run of card.runs || []) {
      if ((run.touchedFiles || []).includes(file)) {
        touchedBy.push({
          cardId: card.id,
          title: card.title,
          status: card.status,
          runId: run.id,
          baseCommit: run.baseCommit,
          headCommit: run.headCommit,
          touchedAt: run.createdAt,
        });
      }
    }
  }
  touchedBy.sort((a, b) => (a.touchedAt || '').localeCompare(b.touchedAt || ''));
  return { file, touchedBy };
}

module.exports = {
  createCard, updateCard, moveCard, cancelCard,
  writeSpec, readSpec, updateProjectName,
  addEvidence, recordRun,
  checkCompletion, requestReview, writeReviewResult,
  closeCard, generateDigest,
  getNextCard, getCard, getBoard,
  getExecutionPlan, getReviewBrief, getFileHistory,
  recordDecision, listDecisions,
  computeProjectHealth,
  updateOrchestration, writeHandoff, readHandoff, raiseIssue, requestSpecChange,
};
