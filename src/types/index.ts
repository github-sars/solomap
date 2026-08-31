export type CardStatus =
  | 'Backlog'
  | 'Ready'
  | 'Running'
  | 'NeedsEvidence'
  | 'Review'
  | 'Done'
  | 'Blocked'
  | 'Cancelled';

export type CardPriority = 'low' | 'medium' | 'high' | 'urgent';
export type CardType = 'feature' | 'bug' | 'research' | 'docs' | 'infra' | 'refactor' | 'chore';
export type CardMode = 'standard' | 'lightweight';
export type ReviewResult = 'pass' | 'revise' | 'needs_user_confirmation';
export type EvidenceType =
  | 'file_change'
  | 'test_result'
  | 'command_output'
  | 'manual'
  | 'screenshot'
  | 'action_result';

export type HealthLevel = 'red' | 'orange' | 'yellow' | 'green';

export interface Evidence {
  id: string;
  type: EvidenceType;
  description: string;
  data: string;
  criterion?: string;
  createdAt: string;
}

export interface RunRecord {
  id: string;
  agentCli: string;
  command: string;
  status: string;
  outputSummary: string;
  touchedFiles: string[];
  baseCommit?: string | null;
  headCommit?: string | null;
  workingBranch?: string | null;
  diffSummary?: string | null;
  testCommands?: string[];
  testResults?: TestResult[];
  createdAt: string;
}

export interface ReviewRecord {
  id: string;
  result: ReviewResult;
  comments: string;
  reviewer: string;
  createdAt: string;
}

export interface DecisionRecord {
  id: string;
  question: string;
  decision: string;
  reason: string;
  alternatives: string[];
  createdAt: string;
}

export interface CardDigest {
  cardId: string;
  title: string;
  status: CardStatus;
  completionCriteria: string[];
  runsCount: number;
  evidenceCount: number;
  decisionsCount: number;
  issuesCount?: number;
  handoffsCount?: number;
  orchestration?: Orchestration | null;
  touchedFiles: string[];
  generatedAt: string;
}

export interface Card {
  id: string;
  title: string;
  description: string;
  type: CardType;
  priority: CardPriority;
  mode?: CardMode;
  status: CardStatus;
  agentPrompt: string;
  completionCriteria: string[];
  dependencies: string[];
  evidence: Evidence[];
  runs: RunRecord[];
  reviews: ReviewRecord[];
  decisions: DecisionRecord[];
  digest: CardDigest | null;
  specPath?: string;
  specWrittenAt?: string;
  cancellationReason?: string;
  cancelledAt?: string;
  orchestration?: Orchestration;
  handoffIndex?: HandoffIndexEntry[];
  issues?: IssueRecord[];
  progressUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SpecPayload {
  cardId: string;
  exists: boolean;
  content: string;
}

export interface StaleCardInfo {
  cardId: string;
  title: string;
  status: CardStatus;
  staleSince: string;
  elapsedHours: number;
}

export interface Board {
  projectName: string;
  projectPath?: string;
  createdAt: string;
  updatedAt: string;
  cards: Card[];
  _total?: number;
}

export interface ProjectHealth {
  projectName: string;
  counts: Record<CardStatus, number>;
  level: HealthLevel;
  total: number;
  staleCards: StaleCardInfo[];
}

export interface ProjectInfo {
  name: string;
  displayName?: string;
  path: string;
  registeredAt?: string;
  health: ProjectHealth;
}

export interface DashboardData {
  projects: ProjectInfo[];
  overall: { red: number; orange: number; yellow: number; green: number };
}

export interface NextCardResult {
  card: Card | null;
  reason: string;
  skippedByDeps?: number;
}

export interface CheckCompletionResult {
  cardId: string;
  total: number;
  satisfied: number;
  missing: string[];
  hasRun: boolean;
  pass: boolean;
  details: { criterion: string; covered: boolean }[];
  qualitySignals?: QualitySignal[];
}

export interface EventRecord {
  seq: number;
  ts: string;
  type: string;
  cardId?: string;
  payload: Record<string, unknown>;
  agent: string;
}

export type HandoffType =
  | 'plan_output'
  | 'execution_summary'
  | 'execution_blocked'
  | 'revise_diagnosis'
  | 'replan_context'
  | 'escalation';

export type IssueType =
  | 'plan_unworkable'
  | 'test_failure_loop'
  | 'spec_conflict'
  | 'missing_dependency'
  | 'other';

export type IssueSeverity = 'low' | 'medium' | 'high' | 'critical';

export type OrchestrationStatus = 'active' | 'paused' | 'completed';

export type AgentRole = string;

export interface WorkspaceInfo {
  baseCommit: string | null;
  headCommit: string | null;
  workingBranch: string | null;
}

export interface Orchestration {
  automationStatus?: OrchestrationStatus;
  assignedRole?: AgentRole | null;
  currentRound?: number;
  reviseCount?: number;
  replanCount?: number;
  retryCount?: Record<string, number>;
  pauseReason?: string | null;
  lastEscalationType?: string | null;
  specVersion?: number;
  workspaceInfo?: WorkspaceInfo;
}

export interface HandoffIndexEntry {
  id: string;
  role: string;
  type: HandoffType;
  createdAt: string;
}

export interface HandoffEntry extends HandoffIndexEntry {
  content: string;
}

export interface IssueRecord {
  id: string;
  issueType: IssueType;
  severity: IssueSeverity;
  summary: string;
  details: string;
  attempts: number;
  attemptedFixes: string[];
  recommendedNextStep: string;
  createdAt: string;
}

export interface TestResult {
  command: string;
  status: string;
  summary: string;
}

export interface SpecChangeRequest {
  id: string;
  cardId: string;
  currentSpecVersion: number;
  issue: string;
  proposedChange: string;
  affectedCriteria: string[];
  impact: string;
  blocksExecution: boolean;
  createdAt: string;
}

export interface QualitySignal {
  criterion?: string;
  signal: string;
  message: string;
}

export interface ExecutionPlan {
  totalCards: number;
  doneCount: number;
  cancelledCount: number;
  executable: Array<{id: string; title: string; priority: string; status: string; mode?: string}>;
  needsSpec: Array<{id: string; title: string; priority: string}>;
  blocked: Array<{id: string; title: string; reason: string; priority: string; pendingDeps?: string[]}>;
  inProgress: Array<{id: string; title: string; status: string; priority: string}>;
  dependencyCycles: string[];
  suggestedBatchSize: number;
  estimatedPhases: number;
  fileHeatmap: Array<{file: string; recentCards: string[]; heatLevel: string; warning: string}>;
}

export interface ReviewBrief {
  cardId: string;
  title: string;
  mode: string;
  brief: {
    specExists: boolean;
    criteriaStatus: Array<{criterion: string; covered: boolean; evidenceType: string | null; evidenceStrength: string | null; evidencePreview: string | null}>;
    planDeviation: {plannedFiles: string[]; actualFiles: string[]; extraFiles: string[]; deviationLevel: string};
    diffStats: {baseCommit?: string; headCommit?: string; diffCommand?: string | null; filesChanged: number} | null;
    risks: string[];
    decisions: Array<{question: string; decision: string; reason: string}>;
    reviewSuggestions: string[];
    qualitySignals: QualitySignal[];
  };
}

export interface Discovery {
  id: string;
  fingerprint: string;
  source: string;
  title: string;
  description: string;
  location: {file: string; line: number} | null;
  severity: string;
  status: string;
  discoveredAt: string;
  promotedToCardId: string | null;
  dismissedAt: string | null;
  dismissReason: string | null;
}
