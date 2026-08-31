'use strict';

const path = require('path');
const crypto = require('crypto');
const { boardPath, nowIso, readJson, writeJson, genId, loadBoard, findCard } = require('./storage');
const { appendEvent } = require('./event-store');
const { createCard } = require('./operations');

/** discovery severity → 卡片 priority 映射（critical 不是合法卡片优先级） */
const SEVERITY_TO_PRIORITY = { critical: 'urgent', high: 'high', medium: 'medium', low: 'low' };

function discoveriesPath(projectDir) {
  return path.join(boardPath(projectDir), 'discoveries.json');
}

function loadDiscoveries(projectDir) {
  return readJson(discoveriesPath(projectDir), { discoveries: [] });
}

function saveDiscoveries(projectDir, data) {
  writeJson(discoveriesPath(projectDir), data);
}

function fingerprint(source, file, line, contentHash) {
  return crypto.createHash('md5').update(`${source}:${file}:${line}:${contentHash}`).digest('hex');
}

function addDiscovery(projectDir, discovery) {
  if (!discovery.title || typeof discovery.title !== 'string' || !discovery.title.trim()) {
    throw new Error('发现项标题不能为空');
  }
  const data = loadDiscoveries(projectDir);

  const fp = fingerprint(
    discovery.source || 'manual',
    discovery.location?.file || '',
    discovery.location?.line || 0,
    discovery.contentHash || discovery.title || ''
  );

  // Check dismissed items with cooldown BEFORE the general duplicate check
  const dismissed = data.discoveries.find(
    (d) => d.fingerprint === fp && d.status === 'dismissed' && d.dismissedAt
  );
  if (dismissed) {
    const cooldownMs = 30 * 24 * 60 * 60 * 1000;
    if (Date.now() - new Date(dismissed.dismissedAt).getTime() < cooldownMs) {
      return { added: false, reason: 'in_cooldown', existing: dismissed };
    }
  }

  const existing = data.discoveries.find((d) => d.fingerprint === fp && d.status !== 'archived' && d.status !== 'dismissed');
  if (existing) {
    return { added: false, reason: 'duplicate', existing };
  }

  const record = {
    id: genId('disc'),
    fingerprint: fp,
    source: discovery.source || 'manual',
    title: discovery.title,
    description: discovery.description || '',
    location: discovery.location || null,
    severity: discovery.severity || 'medium',
    status: 'pending_review',
    discoveredAt: nowIso(),
    promotedToCardId: null,
    dismissedAt: null,
    dismissReason: null,
  };

  data.discoveries.push(record);
  saveDiscoveries(projectDir, data);
  appendEvent(projectDir, {
    type: 'discovery.added',
    payload: { discoveryId: record.id, source: record.source, title: record.title },
    agent: 'system',
  });
  return { added: true, discovery: record };
}

function listDiscoveries(projectDir, opts = {}) {
  const data = loadDiscoveries(projectDir);

  // Perform archival first, before any filtering
  const archiveThreshold = 60 * 24 * 60 * 60 * 1000;
  let archived = 0;
  for (const d of data.discoveries) {
    if (d.status === 'pending_review' && Date.now() - new Date(d.discoveredAt).getTime() > archiveThreshold) {
      d.status = 'archived';
      archived++;
    }
  }
  if (archived > 0) saveDiscoveries(projectDir, data);

  // Now filter after archival
  let results = data.discoveries;
  if (opts.status) {
    results = results.filter((d) => d.status === opts.status);
  }
  if (opts.source) {
    results = results.filter((d) => d.source === opts.source);
  }

  return {
    total: results.length,
    discoveries: results,
    archivedThisRun: archived,
  };
}

function promoteDiscovery(projectDir, discoveryId, opts = {}) {
  const data = loadDiscoveries(projectDir);
  const disc = data.discoveries.find((d) => d.id === discoveryId);
  if (!disc) throw new Error(`发现项不存在: ${discoveryId}`);

  // 幂等：已 promote 且关联卡片仍存在时直接返回，防止重试产生重复卡片
  if (disc.status === 'promoted' && disc.promotedToCardId) {
    const board = loadBoard(projectDir);
    const existingCard = findCard(board, disc.promotedToCardId);
    if (existingCard) return { discovery: disc, card: existingCard, existed: true };
  }
  if (disc.status !== 'pending_review') {
    throw new Error(`发现项状态为 ${disc.status}，仅 pending_review 可 promote`);
  }

  const card = createCard(projectDir, {
    title: opts.title || disc.title,
    description: `来源: ${disc.source}\n${disc.description}\n\n位置: ${disc.location ? `${disc.location.file}:${disc.location.line}` : '未知'}`,
    type: opts.type || 'chore',
    priority: opts.priority || SEVERITY_TO_PRIORITY[disc.severity] || 'medium',
    completionCriteria: [`修复: ${disc.title}`],
  });

  disc.status = 'promoted';
  disc.promotedToCardId = card.id;
  saveDiscoveries(projectDir, data);
  appendEvent(projectDir, {
    type: 'discovery.promoted',
    payload: { discoveryId, cardId: card.id },
    agent: 'user',
  });
  return { discovery: disc, card };
}

function dismissDiscovery(projectDir, discoveryId, reason) {
  if (!reason || !reason.trim()) throw new Error('dismiss 需要提供原因');
  const data = loadDiscoveries(projectDir);
  const disc = data.discoveries.find((d) => d.id === discoveryId);
  if (!disc) throw new Error(`发现项不存在: ${discoveryId}`);

  disc.status = 'dismissed';
  disc.dismissedAt = nowIso();
  disc.dismissReason = reason;
  saveDiscoveries(projectDir, data);
  appendEvent(projectDir, {
    type: 'discovery.dismissed',
    payload: { discoveryId, reason },
    agent: 'user',
  });
  return disc;
}

module.exports = {
  loadDiscoveries, addDiscovery, listDiscoveries, promoteDiscovery, dismissDiscovery,
};
