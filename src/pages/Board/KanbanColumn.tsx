import { Tag, Tooltip } from 'antd';
import { STATUS_META, PRIORITY_META } from '../../constants/status';
import type { Card, CardStatus } from '../../types';

interface Props {
  status: CardStatus;
  cards: Card[];
  onClickCard: (c: Card) => void;
}

export default function KanbanColumn({ status, cards, onClickCard }: Props) {
  const meta = STATUS_META[status];
  return (
    <div className="kanban-column">
      <div className="kanban-column-header" style={{ background: meta.tone }}>
        <div className="kanban-column-title">
          <span className="status-dot" style={{ background: meta.color }} />
          <span style={{ color: meta.color }}>{meta.label}</span>
          <span style={{ color: '#9ca3af', fontSize: 11 }}>{status}</span>
        </div>
        <span className="kanban-column-count">{cards.length}</span>
      </div>
      <div className="kanban-column-body">
        {cards.length === 0 ? (
          <div className="kanban-empty">暂无卡片</div>
        ) : (
          cards.map((card) => <CardItem key={card.id} card={card} onClick={() => onClickCard(card)} />)
        )}
      </div>
    </div>
  );
}

function CardItem({ card, onClick }: { card: Card; onClick: () => void }) {
  const pmeta = PRIORITY_META[card.priority];
  return (
    <div className="kanban-card" onClick={onClick}>
      <div className="kanban-card-title">{card.title}</div>
      <div className="kanban-card-meta">
        <Tag color={pmeta.color} bordered={false} style={{ margin: 0 }}>
          {pmeta.label}
        </Tag>
        <Tag bordered={false} style={{ margin: 0 }}>
          {card.type}
        </Tag>
        {card.mode === 'lightweight' && (
          <Tag bordered={false} color="lime" style={{ margin: 0 }}>轻量</Tag>
        )}
        {card.dependencies?.length > 0 && (
          <Tag bordered={false} color="geekblue" style={{ margin: 0 }}>依赖 {card.dependencies.length}</Tag>
        )}
        {card.evidence.length > 0 && (
          <Tooltip title={`${card.evidence.length} 条证据`}>
            <Tag bordered={false} color="cyan" style={{ margin: 0 }}>
              证据 {card.evidence.length}
            </Tag>
          </Tooltip>
        )}
        {card.runs.length > 0 && (
          <Tooltip title={`${card.runs.length} 次执行`}>
            <Tag bordered={false} color="purple" style={{ margin: 0 }}>
              运行 {card.runs.length}
            </Tag>
          </Tooltip>
        )}
        {card.specPath && (
          <Tooltip title={`Spec 已就绪：${card.specPath}`}>
            <Tag bordered={false} color="green" style={{ margin: 0 }}>
              Spec
            </Tag>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
