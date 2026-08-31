import { useEffect, useState } from 'react';
import {
  Drawer,
  Tag,
  Button,
  Space,
  Divider,
  App as AntApp,
  Modal,
  Input,
  Tooltip,
  Tabs,
  Empty,
} from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  FileDoneOutlined,
  PlayCircleOutlined,
  PaperClipOutlined,
  AuditOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { STATUS_META, VALID_TRANSITIONS, PRIORITY_META } from '../../constants/status';
import { api, errMsg } from '../../api';
import EvidenceModal from './EvidenceModal';
import RunModal from './RunModal';
import ReviewModal from './ReviewModal';
import SpecPanel, { SPEC_TEMPLATE } from './SpecPanel';
import type { Card, CardStatus, DecisionRecord, QualitySignal } from '../../types';

interface Props {
  card: Card | null;
  project?: string;
  onClose: () => void;
  onChanged: () => void;
}

export default function CardDetailDrawer({ card, project, onClose, onChanged }: Props) {
  const { message, modal } = AntApp.useApp();
  const [evOpen, setEvOpen] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [specLoading, setSpecLoading] = useState(false);
  const [specContent, setSpecContent] = useState('');
  const [specHasFile, setSpecHasFile] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  // 完成标准覆盖状态以后端 checkCompletion 为准（消除前后端重复判定逻辑）
  const [coveredMap, setCoveredMap] = useState<Record<string, boolean>>({});

  const loadSpec = async (cardId: string) => {
    setSpecLoading(true);
    try {
      const data = await api.readSpec(cardId, project);
      setSpecHasFile(data.exists);
      setSpecContent(data.content || (data.exists ? '' : SPEC_TEMPLATE));
    } catch {
      setSpecHasFile(false);
      setSpecContent(SPEC_TEMPLATE);
    } finally {
      setSpecLoading(false);
    }
  };

  useEffect(() => {
    if (!card?.id) return;
    loadSpec(card.id);
    api
      .listDecisions(card.id, project)
      .then(setDecisions)
      .catch(() => setDecisions([]));
    api
      .checkCompletion(card.id, project)
      .then((res) => {
        const map: Record<string, boolean> = {};
        for (const d of res.details) map[d.criterion] = d.covered;
        setCoveredMap(map);
      })
      .catch(() => setCoveredMap({}));
    // card.updatedAt 变化（新增证据/运行后）需要重算覆盖状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, card?.updatedAt, project]);

  if (!card) return null;

  const meta = STATUS_META[card.status];
  const nextStatuses = VALID_TRANSITIONS[card.status];

  const handleMove = async (status: CardStatus) => {
    try {
      await api.moveCard(card.id, status, project);
      message.success(`已移动到 ${STATUS_META[status].label}`);
      onChanged();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  const handleCheck = async () => {
    try {
      const res = await api.checkCompletion(card.id, project);
      modal.info({
        title: '完成检查结果',
        width: 540,
        content: (
          <div>
            <p>
              {res.pass ? '✅ 全部完成标准已被证据覆盖' : '⚠️ 完成检查未通过'}
            </p>
            <p>
              已满足 {res.satisfied}/{res.total} 条标准，hasRun = {String(res.hasRun)}
            </p>
            {res.missing.length > 0 && (
              <>
                <p style={{ marginTop: 8, fontWeight: 600 }}>缺少证据的标准：</p>
                <ul>
                  {res.missing.map((m: string) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </>
            )}
            {res.qualitySignals && res.qualitySignals.length > 0 && (
              <>
                <p style={{ marginTop: 8, fontWeight: 600 }}>质量信号：</p>
                {res.qualitySignals.map((qs: QualitySignal) => (
                  <div
                    key={`${qs.signal}:${qs.criterion ?? ''}:${qs.message}`}
                    style={{
                      background: '#fffbe6',
                      border: '1px solid #ffe58f',
                      borderRadius: 6,
                      padding: '6px 10px',
                      marginBottom: 6,
                      fontSize: 13,
                      color: '#8c6d1f',
                    }}
                  >
                    {qs.message}
                  </div>
                ))}
              </>
            )}
          </div>
        ),
      });
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  const handleClose = async () => {
    modal.confirm({
      title: '确认关闭卡片？',
      content: '关闭前会再次执行完成检查并要求最近一次复核结果为 pass；关闭后自动生成 digest。',
      onOk: async () => {
        try {
          // 服务端在关闭时自动生成 digest，无需两步调用
          await api.closeCard(card.id, project);
          message.success('卡片已关闭并生成 digest');
          onChanged();
        } catch (e) {
          message.error(errMsg(e));
        }
      },
    });
  };

  const handleCancel = async () => {
    if (!cancelReason.trim()) {
      message.warning('请填写取消原因');
      return;
    }
    try {
      await api.cancelCard(card.id, cancelReason.trim(), project);
      message.success('卡片已取消');
      setCancelOpen(false);
      setCancelReason('');
      onChanged();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width={620}
      title={
        <Space>
          <Tag color={meta.color}>{meta.label}</Tag>
          <span>{card.title}</span>
        </Space>
      }
      footer={
        <Space wrap>
          {nextStatuses.map((s) => (
            <Button key={s} onClick={() => handleMove(s)} icon={<ArrowRightOutlined />}>
              {STATUS_META[s].label}
            </Button>
          ))}
          <Tooltip title="添加证据">
            <Button icon={<PaperClipOutlined />} onClick={() => setEvOpen(true)}>
              证据
            </Button>
          </Tooltip>
          <Tooltip title="记录一次 Agent 执行">
            <Button icon={<PlayCircleOutlined />} onClick={() => setRunOpen(true)}>
              记录运行
            </Button>
          </Tooltip>
          <Tooltip title="写入复核结果">
            <Button icon={<AuditOutlined />} onClick={() => setReviewOpen(true)}>
              写入复核
            </Button>
          </Tooltip>
          <Button icon={<CheckCircleOutlined />} onClick={handleCheck}>
            完成检查
          </Button>
          {card.status === 'Review' && (
            <Button type="primary" icon={<FileDoneOutlined />} onClick={handleClose}>
              关闭卡片
            </Button>
          )}
          {VALID_TRANSITIONS[card.status].includes('Cancelled') && (
            <Button danger onClick={() => setCancelOpen(true)}>
              取消卡片
            </Button>
          )}
        </Space>
      }
    >
      <Space size={6} style={{ marginBottom: 12 }} wrap>
        <Tag color={PRIORITY_META[card.priority].color}>
          {PRIORITY_META[card.priority].label}
        </Tag>
        <Tag>{card.type}</Tag>
        <Tag color={specHasFile ? 'green' : 'default'} icon={<FileTextOutlined />}>
          {specHasFile ? 'Spec 已就绪' : 'Spec 未规划'}
        </Tag>
        <Tag color="default">ID: {card.id}</Tag>
        {card.mode === 'lightweight' ? (
          <Tag color="lime">轻量模式</Tag>
        ) : (
          <Tag color="blue">标准模式</Tag>
        )}
      </Space>
      {card.status === 'Backlog' && !specHasFile && (
        <div
          style={{
            background: '#fff7ed',
            border: '1px solid #fed7aa',
            borderRadius: 8,
            padding: 8,
            fontSize: 12,
            color: '#9a3412',
            marginBottom: 12,
          }}
        >
          ⚠️ 进入 Ready 前需先撰写 Spec：切换到下方 “Spec” Tab 完成规划并保存。
        </div>
      )}
      {card.status === 'Cancelled' && card.cancellationReason && (
        <div
          style={{
            background: '#f3f4f6',
            border: '1px solid #d1d5db',
            borderRadius: 8,
            padding: 8,
            fontSize: 12,
            color: '#4b5563',
            marginBottom: 12,
          }}
        >
          取消原因：{card.cancellationReason}
        </div>
      )}

      {card.description && (
        <div className="detail-section">
          <div className="detail-section-title">描述</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{card.description}</div>
        </div>
      )}

      {card.agentPrompt && (
        <div className="detail-section">
          <div className="detail-section-title">Agent 执行提示</div>
          <div
            style={{
              whiteSpace: 'pre-wrap',
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
              borderRadius: 8,
              padding: 10,
              fontSize: 13,
            }}
          >
            {card.agentPrompt}
          </div>
        </div>
      )}

      <div className="detail-section">
        <div className="detail-section-title">完成标准</div>
        {card.completionCriteria.length === 0 ? (
          <Empty description="未设置完成标准" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          card.completionCriteria.map((c) => {
            const covered = coveredMap[c] ?? false;
            return (
              <div className="criterion-item" key={c}>
                <span
                  className="status-dot"
                  style={{
                    background: covered ? '#10b981' : '#9ca3af',
                    marginTop: 6,
                  }}
                />
                <span>{c}</span>
              </div>
            );
          })
        )}
      </div>

      <Divider />

      <Tabs
        items={[
          {
            key: 'spec',
            label: (
              <span>
                <FileTextOutlined /> Spec {specHasFile ? '✓' : ''}
              </span>
            ),
            children: (
              <SpecPanel
                cardId={card.id}
                project={project}
                content={specContent}
                loading={specLoading}
                specWrittenAt={card.specWrittenAt}
                onChange={setSpecContent}
                onSaved={() => {
                  setSpecHasFile(true);
                  onChanged();
                }}
                onReload={() => loadSpec(card.id)}
              />
            ),
          },
          {
            key: 'evidence',
            label: `证据 (${card.evidence.length})`,
            children:
              card.evidence.length === 0 ? (
                <Empty description="暂无证据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                card.evidence.map((e) => (
                  <div className="evidence-item" key={e.id}>
                    <Tag color="cyan">{e.type}</Tag>
                    <span style={{ marginLeft: 4 }}>{e.description}</span>
                    {e.data && (
                      <div className="meta" style={{ marginTop: 4, fontFamily: 'monospace' }}>
                        {e.data}
                      </div>
                    )}
                    <div className="meta">{new Date(e.createdAt).toLocaleString()}</div>
                  </div>
                ))
              ),
          },
          {
            key: 'runs',
            label: `运行 (${card.runs.length})`,
            children:
              card.runs.length === 0 ? (
                <Empty description="暂无运行记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                card.runs.map((r) => (
                  <div className="run-item" key={r.id}>
                    <Space>
                      <Tag color={r.status === 'success' ? 'green' : 'red'}>{r.status}</Tag>
                      <span>{r.agentCli}</span>
                    </Space>
                    <div style={{ marginTop: 4 }}>{r.outputSummary}</div>
                    {r.touchedFiles?.length > 0 && (
                      <div className="meta">touched: {r.touchedFiles.join(', ')}</div>
                    )}
                    <div className="meta">{new Date(r.createdAt).toLocaleString()}</div>
                  </div>
                ))
              ),
          },
          {
            key: 'reviews',
            label: `复核 (${card.reviews.length})`,
            children:
              card.reviews.length === 0 ? (
                <Empty description="暂无复核记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                card.reviews.map((r) => (
                  <div className="review-item" key={r.id}>
                    <Tag
                      color={
                        r.result === 'pass'
                          ? 'green'
                          : r.result === 'revise'
                          ? 'orange'
                          : 'blue'
                      }
                    >
                      {r.result}
                    </Tag>
                    <span style={{ marginLeft: 6 }}>{r.comments}</span>
                    <div className="meta">
                      {r.reviewer} · {new Date(r.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))
              ),
          },
          {
            key: 'decisions',
            label: `决策 (${decisions.length})`,
            children:
              decisions.length === 0 ? (
                <Empty description="暂无决策记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                decisions.map((d) => (
                  <div className="evidence-item" key={d.id}>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>Q: {d.question}</div>
                    <div>A: {d.decision}</div>
                    {d.reason && <div className="meta">原因：{d.reason}</div>}
                    {Array.isArray(d.alternatives) && d.alternatives.length > 0 && (
                      <div className="meta">
                        备选：{d.alternatives.join('、')}
                      </div>
                    )}
                    <div className="meta">{new Date(d.createdAt).toLocaleString()}</div>
                  </div>
                ))
              ),
          },
        ]}
      />

      {/* 取消卡片 Modal */}
      <Modal
        title="取消卡片"
        open={cancelOpen}
        onCancel={() => setCancelOpen(false)}
        onOk={handleCancel}
        okText="确认取消"
        okButtonProps={{ danger: true }}
      >
        <div style={{ marginBottom: 8 }}>请说明取消原因（需求变更、不再需要等）：</div>
        <Input.TextArea
          rows={3}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="取消原因"
        />
      </Modal>

      <EvidenceModal
        open={evOpen}
        cardId={card.id}
        criteria={card.completionCriteria}
        project={project}
        onClose={() => setEvOpen(false)}
        onSaved={onChanged}
      />
      <RunModal
        open={runOpen}
        cardId={card.id}
        project={project}
        onClose={() => setRunOpen(false)}
        onSaved={onChanged}
      />
      <ReviewModal
        open={reviewOpen}
        cardId={card.id}
        project={project}
        onClose={() => setReviewOpen(false)}
        onSaved={onChanged}
      />
    </Drawer>
  );
}
