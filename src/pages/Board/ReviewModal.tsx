import { Modal, Form, Input, Select, App as AntApp } from 'antd';
import { api, errMsg } from '../../api';
import type { ReviewResult } from '../../types';

const REVIEW_OPTIONS: { label: string; value: ReviewResult }[] = [
  { label: '通过 (pass)', value: 'pass' },
  { label: '需修改 (revise)', value: 'revise' },
  { label: '需用户确认 (needs_user_confirmation)', value: 'needs_user_confirmation' },
];

interface Props {
  open: boolean;
  cardId: string;
  project?: string;
  onClose: () => void;
  onSaved: () => void;
}

/** 写入复核结果对话框 */
export default function ReviewModal({ open, cardId, project, onClose, onSaved }: Props) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm();

  const submit = async () => {
    try {
      const values = await form.validateFields();
      await api.writeReview(cardId, values.result, values.comments, project);
      message.success('复核结果已写入');
      form.resetFields();
      onClose();
      onSaved();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return;
      message.error(errMsg(e));
    }
  };

  return (
    <Modal title="写入复核结果" open={open} onCancel={onClose} onOk={submit} okText="保存">
      <Form form={form} layout="vertical" initialValues={{ result: 'pass' }}>
        <Form.Item name="result" label="复核结论" rules={[{ required: true }]}>
          <Select options={REVIEW_OPTIONS} />
        </Form.Item>
        <Form.Item name="comments" label="复核意见">
          <Input.TextArea rows={4} placeholder="说明每条完成标准是否被证据覆盖" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
