// ---------------------------------------------------------------------------
// 自动生成的文件，请勿手工编辑。
// 来源：server/lib/constants.js，由 scripts/gen-constants.mjs 生成。
// 重新生成：npm run gen（predev / prebuild 会自动执行）
// ---------------------------------------------------------------------------
import type {
  CardStatus, CardPriority, CardType, ReviewResult, EvidenceType, CardMode,
} from '../types';

export const CARD_STATUSES: CardStatus[] = [
  "Backlog",
  "Ready",
  "Running",
  "NeedsEvidence",
  "Review",
  "Done",
  "Blocked",
  "Cancelled"
];

export const CARD_TYPES: CardType[] = [
  "feature",
  "bug",
  "research",
  "docs",
  "infra",
  "refactor",
  "chore"
];

export const CARD_PRIORITIES: CardPriority[] = [
  "low",
  "medium",
  "high",
  "urgent"
];

export const REVIEW_RESULTS: ReviewResult[] = [
  "pass",
  "revise",
  "needs_user_confirmation"
];

export const EVIDENCE_TYPES: EvidenceType[] = [
  "file_change",
  "test_result",
  "command_output",
  "manual",
  "screenshot",
  "action_result"
];

export const CARD_MODES: CardMode[] = [
  "standard",
  "lightweight"
];

export const VALID_TRANSITIONS: Record<CardStatus, CardStatus[]> = {
  "Backlog": [
    "Ready",
    "Cancelled"
  ],
  "Ready": [
    "Running",
    "Blocked",
    "Cancelled"
  ],
  "Running": [
    "NeedsEvidence",
    "Review",
    "Blocked"
  ],
  "NeedsEvidence": [
    "Running",
    "Review",
    "Blocked"
  ],
  "Review": [
    "Done",
    "Running"
  ],
  "Blocked": [
    "Ready",
    "Backlog",
    "Cancelled"
  ],
  "Done": [],
  "Cancelled": []
};
