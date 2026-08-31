import type {
  Board,
  Card,
  DashboardData,
  DecisionRecord,
  Discovery,
  Evidence,
  EventRecord,
  ExecutionPlan,
  NextCardResult,
  ProjectInfo,
  ReviewBrief,
  ReviewResult,
  RunRecord,
  CardStatus,
  CheckCompletionResult,
} from '../types';

const BASE = '';
const TOKEN_KEY = 'solomap-token';

/** 访问令牌由用户首次输入后存 sessionStorage（服务端不再注入页面，避免令牌随 HTML 外泄） */
export function getToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

/** 服务端返回 401 时抛出，App 层据此弹出令牌输入框 */
export class AuthError extends Error {
  readonly auth = true;
}

export function isAuthError(e: unknown): boolean {
  return e instanceof AuthError;
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** 统一的异常 → 用户可读消息，替换各处 catch (e: any) 直取 e.message 的写法 */
export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...authHeaders(), ...(init?.headers || {}) },
  });
  if (res.status === 401) throw new AuthError('需要访问令牌');
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || `请求失败: ${path}`);
  return json.data as T;
}

export const api = {
  listProjects: () => request<ProjectInfo[]>('/api/projects'),
  getDashboard: () => request<DashboardData>('/api/dashboard'),
  getBoard: (project?: string) =>
    request<Board>(`/api/board${project ? `?project=${encodeURIComponent(project)}` : ''}`),
  getCard: (cardId: string, project?: string) =>
    request<Card>(`/api/card/get?cardId=${cardId}${project ? `&project=${encodeURIComponent(project)}` : ''}`),
  getNext: (project?: string) =>
    request<NextCardResult>(`/api/next${project ? `?project=${encodeURIComponent(project)}` : ''}`),
  checkCompletion: (cardId: string, project?: string) =>
    request<CheckCompletionResult>(`/api/check?cardId=${cardId}${project ? `&project=${encodeURIComponent(project)}` : ''}`),
  createCard: (payload: Partial<Card> & { project?: string }) =>
    request<Card>('/api/card/create', { method: 'POST', body: JSON.stringify(payload) }),
  updateCard: (cardId: string, patch: Partial<Card>, project?: string) =>
    request<Card>('/api/card/update', {
      method: 'POST',
      body: JSON.stringify({ cardId, patch, project }),
    }),
  moveCard: (cardId: string, status: CardStatus, project?: string) =>
    request<Card>('/api/card/move', {
      method: 'POST',
      body: JSON.stringify({ cardId, status, project }),
    }),
  cancelCard: (cardId: string, reason: string, project?: string) =>
    request<Card>('/api/card/cancel', {
      method: 'POST',
      body: JSON.stringify({ cardId, reason, project }),
    }),
  addEvidence: (cardId: string, payload: Partial<Evidence>, project?: string) =>
    request<Evidence>('/api/card/evidence', {
      method: 'POST',
      body: JSON.stringify({ cardId, ...payload, project }),
    }),
  recordRun: (cardId: string, payload: Partial<RunRecord>, project?: string) =>
    request<RunRecord>('/api/card/run', {
      method: 'POST',
      body: JSON.stringify({ cardId, ...payload, project }),
    }),
  requestReview: (cardId: string, project?: string) =>
    request<Card>('/api/card/review/request', {
      method: 'POST',
      body: JSON.stringify({ cardId, project }),
    }),
  writeReview: (cardId: string, result: ReviewResult, comments?: string, project?: string) =>
    request<Card>('/api/card/review/write', {
      method: 'POST',
      body: JSON.stringify({ cardId, result, comments, project }),
    }),
  closeCard: (cardId: string, project?: string) =>
    request<Card>('/api/card/close', {
      method: 'POST',
      body: JSON.stringify({ cardId, project }),
    }),
  generateDigest: (cardId: string, project?: string) =>
    request<Card>('/api/card/digest', {
      method: 'POST',
      body: JSON.stringify({ cardId, project }),
    }),
  writeSpec: (cardId: string, content: string, project?: string) =>
    request<{ cardId: string; specPath: string; length: number }>('/api/card/spec/write', {
      method: 'POST',
      body: JSON.stringify({ cardId, content, project }),
    }),
  readSpec: (cardId: string, project?: string) =>
    request<{ cardId: string; exists: boolean; content: string }>(
      `/api/card/spec/read?cardId=${cardId}${project ? `&project=${encodeURIComponent(project)}` : ''}`
    ),
  renameProject: (name: string, project?: string) =>
    request<{ projectName: string; projectPath: string }>('/api/project/rename', {
      method: 'POST',
      body: JSON.stringify({ name, project }),
    }),
  recordDecision: (cardId: string, payload: Partial<DecisionRecord>, project?: string) =>
    request<DecisionRecord>('/api/card/decision/record', {
      method: 'POST',
      body: JSON.stringify({ cardId, ...payload, project }),
    }),
  listDecisions: (cardId: string, project?: string) =>
    request<DecisionRecord[]>(
      `/api/card/decision/list?cardId=${cardId}${project ? `&project=${encodeURIComponent(project)}` : ''}`
    ),
  getEvents: (opts?: { cardId?: string; type?: string; limit?: number; project?: string }) =>
    request<{ events: EventRecord[]; truncated: boolean }>(
      `/api/events?${new URLSearchParams(Object.entries(opts || {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString()}`
    ),
  getExecutionPlan: (project?: string) =>
    request<ExecutionPlan>(`/api/plan${project ? `?project=${encodeURIComponent(project)}` : ''}`),
  getReviewBrief: (cardId: string, project?: string) =>
    request<ReviewBrief>(`/api/card/review-brief?cardId=${cardId}${project ? `&project=${encodeURIComponent(project)}` : ''}`),
  getFileHistory: (file: string, project?: string) =>
    request<{file: string; touchedBy: Array<{cardId: string; title: string; status: string; runId: string; baseCommit: string | null; headCommit: string | null; touchedAt: string}>}>(`/api/card/file-history?file=${encodeURIComponent(file)}${project ? `&project=${encodeURIComponent(project)}` : ''}`),
  listDiscoveries: (opts?: {status?: string; source?: string; project?: string}) =>
    request<{total: number; discoveries: Discovery[]; archivedThisRun: number}>(`/api/discoveries?${new URLSearchParams(Object.entries(opts || {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString()}`),
  promoteDiscovery: (discoveryId: string, opts?: {title?: string; type?: string; priority?: string; project?: string}) =>
    request<{discovery: Discovery; card: Card}>('/api/discovery/promote', { method: 'POST', body: JSON.stringify({discoveryId, ...opts}) }),
  dismissDiscovery: (discoveryId: string, reason: string, project?: string) =>
    request<Discovery>('/api/discovery/dismiss', { method: 'POST', body: JSON.stringify({discoveryId, reason, project}) }),
};

export function subscribeBoard(onUpdate: (board: Board) => void): () => void {
  const token = getToken();
  const url = token ? `/sse?token=${encodeURIComponent(token)}` : '/sse';
  const es = new EventSource(url);
  es.addEventListener('board', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data);
      // 广播载荷中 projectPath 在外层，board 本体不含该字段；
      // 合并后再回调，App 层按 projectPath 过滤才不会丢弃更新
      if (data.type === 'board.updated') {
        onUpdate({ ...data.board, projectPath: data.projectPath });
      }
    } catch {
      // ignore
    }
  });
  return () => es.close();
}
