#!/usr/bin/env node
/**
 * 从 server/lib/constants.js 生成前端共享常量 src/generated/server-constants.ts。
 * 后端是状态机/枚举的唯一真相来源，前端不再手工维护副本（防止双份漂移）。
 * 由 npm run predev / prebuild 自动执行。
 */
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const constants = require('../server/lib/constants.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(__dirname, '../src/generated/server-constants.ts');

const header = `// ---------------------------------------------------------------------------
// 自动生成的文件，请勿手工编辑。
// 来源：server/lib/constants.js，由 scripts/gen-constants.mjs 生成。
// 重新生成：npm run gen（predev / prebuild 会自动执行）
// ---------------------------------------------------------------------------
import type {
  CardStatus, CardPriority, CardType, ReviewResult, EvidenceType, CardMode,
} from '../types';
`;

const body = `
export const CARD_STATUSES: CardStatus[] = ${JSON.stringify(constants.CARD_STATUSES, null, 2)};

export const CARD_TYPES: CardType[] = ${JSON.stringify(constants.CARD_TYPES, null, 2)};

export const CARD_PRIORITIES: CardPriority[] = ${JSON.stringify(constants.CARD_PRIORITIES, null, 2)};

export const REVIEW_RESULTS: ReviewResult[] = ${JSON.stringify(constants.REVIEW_RESULTS, null, 2)};

export const EVIDENCE_TYPES: EvidenceType[] = ${JSON.stringify(constants.EVIDENCE_TYPES, null, 2)};

export const CARD_MODES: CardMode[] = ${JSON.stringify(constants.CARD_MODES, null, 2)};

export const VALID_TRANSITIONS: Record<CardStatus, CardStatus[]> = ${JSON.stringify(constants.VALID_TRANSITIONS, null, 2)};
`;

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, header + body, 'utf-8');
console.log(`[gen-constants] 已生成 ${outFile}`);
