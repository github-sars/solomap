import { Button, Input, App as AntApp } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { api, errMsg } from '../../api';

export const SPEC_TEMPLATE = `# Spec：<在此填写卡片标题>

## 1. 背景与目标
- 为什么做：
- 期望结果：
- 影响范围：

## 2. 需求与验收
- 功能点：
- 边界场景：
- 验收标准（与卡片 completionCriteria 对齐）：
  -

## 3. 设计与方案
- 数据模型 / 接口契约：
- 关键交互或流程：
- 依赖与外部影响：

## 4. 实现拆解
- 要修改 / 新增的文件：
- 关键代码片段或步骤：
- 验证方式：

## 5. 风险与回滚
- 主要风险：
- 回滚方案：
`;

interface Props {
  cardId: string;
  project?: string;
  content: string;
  loading: boolean;
  specWrittenAt?: string;
  onChange: (v: string) => void;
  onSaved: () => void;
  onReload: () => void;
}

/** Spec 编辑面板：编辑、保存、重新加载 .solomap/specs/<cardId>.md */
export default function SpecPanel({
  cardId, project, content, loading, specWrittenAt, onChange, onSaved, onReload,
}: Props) {
  const { message } = AntApp.useApp();

  const handleSave = async () => {
    try {
      await api.writeSpec(cardId, content, project);
      message.success('Spec 已保存到 .solomap/specs/');
      onSaved();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 8, color: '#6b7280', fontSize: 12 }}>
        Spec 文件保存在 <code>.solomap/specs/{cardId}.md</code>。
        Backlog → Ready 必须先填写完整 Spec。
      </div>
      <Input.TextArea
        value={content}
        onChange={(e) => onChange(e.target.value)}
        autoSize={{ minRows: 14, maxRows: 28 }}
        style={{ fontFamily: 'monospace', fontSize: 12 }}
        placeholder="撰写本卡的规格说明（Markdown）"
      />
      <div style={{ marginTop: 8 }}>
        <Button type="primary" icon={<SaveOutlined />} loading={loading} onClick={handleSave}>
          保存 Spec
        </Button>
        <Button style={{ marginLeft: 8 }} onClick={onReload}>
          重新加载
        </Button>
        {specWrittenAt && (
          <span style={{ marginLeft: 12, color: '#9ca3af', fontSize: 12 }}>
            上次保存：{new Date(specWrittenAt).toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}
