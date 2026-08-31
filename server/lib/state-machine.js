'use strict';

const { VALID_TRANSITIONS, CARD_STATUSES, STALE_THRESHOLDS } = require('./constants');

function validateTransition(fromStatus, toStatus) {
  if (!CARD_STATUSES.includes(toStatus)) {
    throw new Error(`非法状态: ${toStatus}`);
  }
  if (fromStatus === toStatus) return;
  const allowed = VALID_TRANSITIONS[fromStatus] || [];
  if (!allowed.includes(toStatus)) {
    throw new Error(`非法状态流转: ${fromStatus} -> ${toStatus}`);
  }
}

function getStaleCards(cards) {
  const now = Date.now();
  const stale = [];
  for (const card of cards) {
    const threshold = STALE_THRESHOLDS[card.status];
    if (!threshold) continue;
    const ts = card.progressUpdatedAt || card.updatedAt;
    const updatedAt = new Date(ts).getTime();
    const elapsed = now - updatedAt;
    if (elapsed > threshold) {
      stale.push({
        cardId: card.id,
        title: card.title,
        status: card.status,
        staleSince: card.updatedAt,
        elapsedHours: Math.round(elapsed / (60 * 60 * 1000)),
      });
    }
  }
  return stale;
}

module.exports = { validateTransition, getStaleCards };
