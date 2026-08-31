import type { CardStatus, CardPriority, HealthLevel } from '../types';
// 状态机与枚举由后端生成（scripts/gen-constants.mjs），前端不再维护手写副本
import { CARD_STATUSES, VALID_TRANSITIONS } from '../generated/server-constants';

export const STATUS_LIST: CardStatus[] = CARD_STATUSES;
export { VALID_TRANSITIONS };

export const STATUS_META: Record<CardStatus, { label: string; color: string; tone: string }> = {
  Backlog: { label: '待规划', color: '#6b7280', tone: '#f3f4f6' },
  Ready: { label: '可执行', color: '#2563eb', tone: '#dbeafe' },
  Running: { label: '执行中', color: '#7c3aed', tone: '#ede9fe' },
  NeedsEvidence: { label: '待补证据', color: '#d97706', tone: '#fef3c7' },
  Review: { label: '待复核', color: '#0891b2', tone: '#cffafe' },
  Done: { label: '已完成', color: '#059669', tone: '#d1fae5' },
  Blocked: { label: '已阻塞', color: '#dc2626', tone: '#fee2e2' },
  Cancelled: { label: '已取消', color: '#9ca3af', tone: '#f3f4f6' },
};

export const PRIORITY_META: Record<CardPriority, { label: string; color: string }> = {
  urgent: { label: '紧急', color: '#dc2626' },
  high: { label: '高', color: '#ea580c' },
  medium: { label: '中', color: '#2563eb' },
  low: { label: '低', color: '#6b7280' },
};

export const HEALTH_META: Record<
  HealthLevel,
  { label: string; color: string; bg: string }
> = {
  red: { label: '红：存在阻塞', color: '#dc2626', bg: '#fee2e2' },
  orange: { label: '橙：有超时卡片', color: '#ea580c', bg: '#fff7ed' },
  yellow: { label: '黄：缺少证据', color: '#d97706', bg: '#fef3c7' },
  green: { label: '绿：健康', color: '#059669', bg: '#d1fae5' },
};
