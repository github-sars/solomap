import { Modal, Form, Input, Select, App as AntApp } from 'antd';
import { api, errMsg } from '../../api';
import type { RunRecord } from '../../types';

interface Props {
  open: boolean;
  cardId: string;
  project?: string;
  onClose: () => void;
  onSaved: () => void;
}

/** 记录一次 Agent 执行的对话框 */
export default function RunModal({ open, cardId, project, onClose, onSaved }: Props) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm();

  const submit = async () => {
    try {
      const values = await form.validateFields();
      const touchedFiles = String(values.touchedFiles || '')
        .split('\n')
        .map((s: string) => s.trim())
        .filter(Boolean);
      await api.recordRun(cardId, { ...values, touchedFiles } as Partial<RunRecord>, project);
      message.success('运行记录已写入');
      form.resetFields();
      onClose();
      onSaved();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return;
      message.error(errMsg(e));
    }
  };

  return (
    <Modal title="记录一次 Agent 执行" open={open} onCancel={onClose} onOk={submit} okText="保存">
      <Form form={form} layout="vertical" initialValues={{ status: 'success', agentCli: 'manual' }}>
        <Form.Item name="agentCli" label="Agent / CLI">
          <Input placeholder="Aone Copilot / Claude Code / Cursor" />
        </Form.Item>
        <Form.Item name="command" label="主要命令或操作">
          <Input placeholder="例如 npm test、修改 server/index.ts" />
        </Form.Item>
        <Form.Item name="status" label="状态">
          <Select
            options={[
              { label: 'success', value: 'success' },
              { label: 'failed', value: 'failed' },
              { label: 'partial', value: 'partial' },
            ]}
          />
        </Form.Item>
        <Form.Item name="outputSummary" label="执行结果摘要" rules={[{ required: true }]}>
          <Input.TextArea rows={3} />
        </Form.Item>
        <Form.Item name="touchedFiles" label="修改文件（每行一条）">
          <Input.TextArea rows={3} placeholder="src/index.ts" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
