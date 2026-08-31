'use strict';

const CARD_STATUSES = ['Backlog', 'Ready', 'Running', 'NeedsEvidence', 'Review', 'Done', 'Blocked', 'Cancelled'];
const CARD_TYPES = ['feature', 'bug', 'research', 'docs', 'infra', 'refactor', 'chore'];
const CARD_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const REVIEW_RESULTS = ['pass', 'revise', 'needs_user_confirmation'];
const EVIDENCE_TYPES = ['file_change', 'test_result', 'command_output', 'manual', 'screenshot', 'action_result'];
const CARD_MODES = ['standard', 'lightweight'];
const LIGHTWEIGHT_ALLOWED_TYPES = ['chore', 'docs', 'bug'];
const LIGHTWEIGHT_ALLOWED_PRIORITIES = ['low', 'medium'];

const HANDOFF_TYPES = ['plan_output', 'execution_summary', 'execution_blocked', 'revise_diagnosis', 'replan_context', 'escalation'];
const ISSUE_TYPES = ['plan_unworkable', 'test_failure_loop', 'spec_conflict', 'missing_dependency', 'other'];
const ISSUE_SEVERITIES = ['low', 'medium', 'high', 'critical'];
const ORCHESTRATION_STATUSES = ['active', 'paused', 'completed'];

const DISCOVERY_STATUSES = ['pending_review', 'promoted', 'dismissed', 'archived'];
const DISCOVERY_SOURCES = ['todo_scan', 'test_failure', 'lint_warning', 'security_vuln', 'coverage_gap', 'manual'];

const VALID_TRANSITIONS = {
  Backlog: ['Ready', 'Cancelled'],
  Ready: ['Running', 'Blocked', 'Cancelled'],
  Running: ['NeedsEvidence', 'Review', 'Blocked'],
  NeedsEvidence: ['Running', 'Review', 'Blocked'],
  Review: ['Done', 'Running'],
  Blocked: ['Ready', 'Backlog', 'Cancelled'],
  Done: [],
  Cancelled: [],
};

const STALE_THRESHOLDS = {
  Running: 24 * 60 * 60 * 1000,
  NeedsEvidence: 12 * 60 * 60 * 1000,
  Review: 8 * 60 * 60 * 1000,
  Blocked: 48 * 60 * 60 * 1000,
};

const BOARD_DIR = '.solomap';
const BOARD_FILE = 'board.json';
const EVENTS_FILE = 'events.jsonl';
const REGISTRY_FILE = '.solomap-registry.json';

module.exports = {
  CARD_STATUSES, CARD_TYPES, CARD_PRIORITIES, REVIEW_RESULTS, EVIDENCE_TYPES,
  CARD_MODES, LIGHTWEIGHT_ALLOWED_TYPES, LIGHTWEIGHT_ALLOWED_PRIORITIES,
  HANDOFF_TYPES, ISSUE_TYPES, ISSUE_SEVERITIES, ORCHESTRATION_STATUSES,
  DISCOVERY_STATUSES, DISCOVERY_SOURCES,
  VALID_TRANSITIONS, STALE_THRESHOLDS,
  BOARD_DIR, BOARD_FILE, EVENTS_FILE, REGISTRY_FILE,
};
