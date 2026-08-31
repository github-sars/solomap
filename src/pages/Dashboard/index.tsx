import { Empty, Space, Tag, Tooltip, Button } from 'antd';
import { RightOutlined } from '@ant-design/icons';
import { HEALTH_META, STATUS_META, STATUS_LIST } from '../../constants/status';
import type { DashboardData } from '../../types';

interface Props {
  data: DashboardData | null;
  onSelect: (projectPath: string) => void;
}

export default function DashboardView({ data, onSelect }: Props) {
  if (!data) return <Empty description="加载中…" />;
  if (data.projects.length === 0) {
    return (
      <Empty description="尚未发现任何项目。请先用 init 命令或 register API 注册目标项目" />
    );
  }
  return (
    <div>
      <div className="dashboard-summary">
        {(['red', 'orange', 'yellow', 'green'] as const).map((level) => (
          <div className={`summary-tile ${level}`} key={level}>
            <div style={{ color: HEALTH_META[level].color, fontSize: 12, fontWeight: 600 }}>
              {HEALTH_META[level].label}
            </div>
            <div className="value">{data.overall[level]}</div>
            <div style={{ color: '#9ca3af', fontSize: 12 }}>项目数</div>
          </div>
        ))}
      </div>
      <div className="dashboard-grid">
        {data.projects.map((p) => {
          const meta = HEALTH_META[p.health.level];
          return (
            <div className={`dashboard-card ${p.health.level}`} key={p.path}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="status-dot" style={{ background: meta.color, width: 12, height: 12 }} />
                <span style={{ fontWeight: 700, fontSize: 16 }}>{p.displayName || p.name}</span>
                <Tag color={meta.color} style={{ marginLeft: 'auto' }}>
                  {meta.label.replace('：', '·')}
                </Tag>
              </div>
              <div style={{ color: '#6b7280', fontSize: 12, wordBreak: 'break-all' }}>
                {p.path}
              </div>
              <Space size={4} wrap>
                {STATUS_LIST.map((s) => {
                  const count = p.health.counts[s] || 0;
                  if (count === 0) return null;
                  return (
                    <Tooltip title={s} key={s}>
                      <Tag color={STATUS_META[s].color} style={{ margin: 0 }}>
                        {STATUS_META[s].label} {count}
                      </Tag>
                    </Tooltip>
                  );
                })}
              </Space>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ color: '#6b7280', fontSize: 12 }}>共 {p.health.total} 张卡片</span>
                <div style={{ flex: 1 }} />
                <Button type="primary" size="small" icon={<RightOutlined />} onClick={() => onSelect(p.path)}>
                  进入看板
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
