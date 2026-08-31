import { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Tag, Space, App as AntApp, Modal, Form, Input, Select } from 'antd';
import { PlusOutlined, RightOutlined, ThunderboltOutlined } from '@ant-design/icons';
import KanbanColumn from './KanbanColumn';
import CardDetailDrawer from './CardDetailDrawer';
import { STATUS_LIST, STATUS_META, PRIORITY_META } from '../../constants/status';
import { CARD_TYPES, CARD_PRIORITIES } from '../../generated/server-constants';
import { api, errMsg } from '../../api';
import type { Board, Card, NextCardResult } from '../../types';

interface Props {
  board: Board | null;
  project?: string;
  onRefresh: () => void;
}

const TYPE_OPTIONS = CARD_TYPES;
const PRIORITY_OPTIONS = CARD_PRIORITIES;

export default function KanbanView({ board, project, onRefresh }: Props) {
  const { message } = AntApp.useApp();
  const [selected, setSelected] = useState<Card | null>(null);
  const [next, setNext] = useState<NextCardResult | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form] = Form.useForm();

  useEffect(() => {
    if (!project) return;
    api
      .getNext(project)
      .then(setNext)
      .catch(() => setNext(null));
  }, [project, board?.updatedAt]);

  // 看板数据刷新（含 SSE 推送）后，同步抽屉中打开的卡片为最新版本
  useEffect(() => {
    setSelected((prev) => {
      if (!prev || !board) return prev;
      return board.cards.find((c) => c.id === prev.id) ?? prev;
    });
  }, [board]);

  const grouped = useMemo(() => {
    const map = new Map<string, Card[]>();
    STATUS_LIST.forEach((s) => map.set(s, []));
    board?.cards.forEach((c) => map.get(c.status)?.push(c));
    return map;
  }, [board]);

  const handleCreate = async () => {
    try {
      const values = await form.validateFields();
      const criteria = String(values.completionCriteria || '')
        .split('\n')
        .map((s: string) => s.trim())
        .filter(Boolean);
      const dependencies = String(values.dependencies || '')
        .split('\n')
        .map((s: string) => s.trim())
        .filter(Boolean);
      await api.createCard({
        ...values,
        completionCriteria: criteria,
        dependencies,
        project,
      });
      message.success('卡片已创建');
      setCreateOpen(false);
      form.resetFields();
      onRefresh();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return;
      message.error(errMsg(e) || '创建失败');
    }
  };

  if (!board) {
    return <Empty description="正在加载看板…" />;
  }

  return (
    <div>
      <div className="next-banner">
        <ThunderboltOutlined style={{ color: '#f59e0b', fontSize: 18 }} />
        <span className="label">下一步推荐</span>
        {next?.card ? (
          <>
            <Tag color={STATUS_META[next.card.status].color}>
              {STATUS_META[next.card.status].label}
            </Tag>
            <Tag color={PRIORITY_META[next.card.priority].color}>
              {PRIORITY_META[next.card.priority].label}
            </Tag>
            <span style={{ fontWeight: 600 }}>{next.card.title}</span>
            <span style={{ color: '#6b7280', fontSize: 12 }}>· {next.reason}</span>
            <div style={{ flex: 1 }} />
            <Button
              type="primary"
              icon={<RightOutlined />}
              onClick={() => setSelected(next.card)}
            >
              查看卡片
            </Button>
          </>
        ) : (
          <span style={{ color: '#6b7280' }}>{next?.reason || '暂无推荐'}</span>
        )}
        <Button icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
          新建卡片
        </Button>
      </div>

      <div className="kanban-board">
        {STATUS_LIST.map((status) => (
          <KanbanColumn
            key={status}
            status={status}
            cards={grouped.get(status) || []}
            onClickCard={setSelected}
          />
        ))}
      </div>

      <CardDetailDrawer
        card={selected}
        project={project}
        onClose={() => setSelected(null)}
        onChanged={onRefresh}
      />

      <Modal
        title="新建卡片"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
        okText="创建"
        width={640}
      >
        <Form form={form} layout="vertical" initialValues={{ type: 'feature', priority: 'medium', mode: 'standard' }}>
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '请填写标题' }]}>
            <Input placeholder="清晰描述这张卡要解决什么问题" />
          </Form.Item>
          <Form.Item name="description" label="背景与目标">
            <Input.TextArea rows={3} placeholder="为什么做、做什么、做到什么程度" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="type" label="类型" style={{ flex: 1 }}>
              <Select options={TYPE_OPTIONS.map((t) => ({ label: t, value: t }))} />
            </Form.Item>
            <Form.Item name="priority" label="优先级" style={{ flex: 1 }}>
              <Select
                options={PRIORITY_OPTIONS.map((p) => ({
                  label: PRIORITY_META[p].label,
                  value: p,
                }))}
              />
            </Form.Item>
            <Form.Item name="mode" label="模式" style={{ flex: 1 }}>
              <Select
                options={[
                  { label: '标准模式', value: 'standard' },
                  { label: '轻量模式', value: 'lightweight' },
                ]}
              />
            </Form.Item>
          </Space>
          <Form.Item name="agentPrompt" label="Agent 执行提示">
            <Input.TextArea rows={3} placeholder="给 Agent 的明确执行指令" />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(prev, cur) => prev.mode !== cur.mode}>
            {({ getFieldValue }) => {
              const mode = getFieldValue('mode');
              const minCount = mode === 'lightweight' ? 1 : 2;
              return (
                <Form.Item
                  name="completionCriteria"
                  label={`完成标准（每行一条，至少 ${minCount} 条）`}
                  rules={[
                    {
                      validator: (_, v) => {
                        const lines = String(v || '')
                          .split('\n')
                          .map((s: string) => s.trim())
                          .filter(Boolean);
                        return lines.length >= minCount
                          ? Promise.resolve()
                          : Promise.reject(new Error(`至少填写 ${minCount} 条可验证的完成标准`));
                      },
                    },
                  ]}
                >
                  <Input.TextArea rows={4} placeholder="可被验证的具体标准，每行一条" />
                </Form.Item>
              );
            }}
          </Form.Item>
          <Form.Item name="dependencies" label="依赖卡片ID（每行一条）">
            <Input.TextArea rows={3} placeholder="依赖的卡片 ID，每行一条" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
