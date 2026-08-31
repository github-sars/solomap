import { Modal, Form, Input, Select, App as AntApp } from 'antd';
import { api, errMsg } from '../../api';
import { EVIDENCE_TYPES } from '../../generated/server-constants';
import type { Evidence } from '../../types';

interface Props {
  open: boolean;
  cardId: string;
  criteria: string[];
  project?: string;
  onClose: () => void;
  onSaved: () => void;
}

/** 添加证据对话框（自包含表单，提交成功后回调 onSaved 触发看板刷新） */
export default function EvidenceModal({ open, cardId, criteria, project, onClose, onSaved }: Props) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm();

  const submit = async () => {
    try {
      const values = await form.validateFields();
      await api.addEvidence(cardId, values as Partial<Evidence>, project);
      message.success('证据已添加');
      form.resetFields();
      onClose();
      onSaved();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return;
      message.error(errMsg(e));
    }
  };

  return (
    <Modal title="添加证据" open={open} onCancel={onClose} onOk={submit} okText="保存">
      <Form form={form} layout="vertical" initialValues={{ type: 'file_change' }}>
        <Form.Item name="type" label="类型" rules={[{ required: true }]}>
          <Select options={EVIDENCE_TYPES.map((t) => ({ label: t, value: t }))} />
        </Form.Item>
        <Form.Item name="criterion" label="对应的完成标准（可选）">
          <Select allowClear options={criteria.map((c) => ({ label: c, value: c }))} />
        </Form.Item>
        <Form.Item name="description" label="描述" rules={[{ required: true }]}>
          <Input.TextArea rows={2} placeholder="说明这条证据如何支撑完成标准" />
        </Form.Item>
        <Form.Item name="data" label="数据 / 链接 / 命令输出">
          <Input.TextArea rows={3} placeholder="可粘贴命令输出、文件路径、截图地址等" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
