import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Segmented, Select, Tag, Tooltip, Button, Space, App as AntApp, Input, Modal } from 'antd';
import {
  ReloadOutlined,
  ProjectOutlined,
  AppstoreOutlined,
  DashboardOutlined,
  EditOutlined,
} from '@ant-design/icons';
import KanbanView from './pages/Board';
import DashboardView from './pages/Dashboard';
import { api, subscribeBoard, errMsg, isAuthError, setToken } from './api';
import type { Board, DashboardData, ProjectInfo } from './types';
import { HEALTH_META } from './constants/status';

type ViewKey = 'board' | 'dashboard';

export default function App() {
  const { message, modal } = AntApp.useApp();
  const [view, setView] = useState<ViewKey>('board');
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  // 用 path 作为内部 key（稳定，不受 displayName 修改影响）
  const [activeProject, setActiveProject] = useState<string | undefined>(undefined);
  const [board, setBoard] = useState<Board | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  // 服务端启用 SOLOMAP_TOKEN 时，首次 401 触发令牌输入
  const [authNeeded, setAuthNeeded] = useState(false);
  const [tokenInput, setTokenInput] = useState('');

  // 通过 ref 让 SSE 回调与一次性 effect 读到最新的 activeProject，避免闭包过期
  const activeProjectRef = useRef<string | undefined>(undefined);
  activeProjectRef.current = activeProject;

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const [list, dash] = await Promise.all([api.listProjects(), api.getDashboard()]);
      setProjects(list);
      setDashboard(dash);
      const target = activeProjectRef.current || list[0]?.path;
      if (target) {
        const b = await api.getBoard(target);
        setBoard(b);
        if (!activeProjectRef.current) setActiveProject(target);
      }
    } catch (e) {
      if (isAuthError(e)) {
        setAuthNeeded(true);
      } else {
        message.error(errMsg(e) || '加载失败');
      }
    } finally {
      setLoading(false);
    }
  }, [message]);

  const handleTokenSubmit = () => {
    if (!tokenInput.trim()) return;
    setToken(tokenInput.trim());
    // 重载页面：让 SSE 连接与所有后续请求都携带令牌
    window.location.reload();
  };

  useEffect(() => {
    refreshAll();
    const unsub = subscribeBoard((b) => {
      setBoard((prev) => {
        // 仅当广播属于当前查看的项目时才替换看板（按 path 精确匹配，
        // 项目可能重名，不能用 projectName 比较）
        if (!prev || b.projectPath === prev.projectPath) {
          return b;
        }
        return prev;
      });
      api.getDashboard().then(setDashboard).catch(() => {});
    });
    return () => unsub();
  }, [refreshAll]);

  useEffect(() => {
    if (!activeProject) return;
    api.getBoard(activeProject).then(setBoard).catch((e) => message.error(errMsg(e)));
  }, [activeProject, message]);

  const projectOptions = useMemo(
    () =>
      projects.map((p) => ({
        label: (
          <Space size={4}>
            <span
              className="status-dot"
              style={{ background: HEALTH_META[p.health.level].color }}
            />
            <span>{p.displayName || p.name}</span>
            <Tag color="default" style={{ marginLeft: 4 }}>
              {p.health.total}
            </Tag>
          </Space>
        ),
        value: p.path,
      })),
    [projects]
  );

  const currentProject = projects.find((p) => p.path === activeProject);
  const currentHealth = currentProject?.health;

  const handleRename = () => {
    if (!activeProject) return;
    let val = board?.projectName || currentProject?.displayName || '';
    modal.confirm({
      title: '重命名项目',
      content: (
        <div style={{ marginTop: 8 }}>
          <Input
            defaultValue={val}
            onChange={(e) => (val = e.target.value)}
            placeholder="输入新的展示名"
          />
          <div style={{ marginTop: 8, fontSize: 12, color: '#9ca3af' }}>
            只修改展示名，不会影响 Skill 与 MCP 通过路径定位项目。
          </div>
        </div>
      ),
      okText: '保存',
      onOk: async () => {
        try {
          await api.renameProject(val.trim(), activeProject);
          message.success('项目名已更新');
          await refreshAll();
        } catch (e) {
          message.error(errMsg(e));
        }
      },
    });
  };

  return (
    <div className="app-layout">
      <header className="app-header">
        <div className="brand">
          <span className="dot" />
          <span>SoloMap 任务看板</span>
        </div>
        <Segmented
          value={view}
          onChange={(v) => setView(v as ViewKey)}
          options={[
            { label: '看板', value: 'board', icon: <AppstoreOutlined /> },
            { label: '仪表盘', value: 'dashboard', icon: <DashboardOutlined /> },
          ]}
        />
        {view === 'board' && projects.length > 0 && (
          <Tooltip title="切换目标项目">
            <Select
              prefix={<ProjectOutlined />}
              style={{ minWidth: 240 }}
              value={activeProject}
              options={projectOptions}
              onChange={(v) => setActiveProject(v)}
            />
          </Tooltip>
        )}
        {view === 'board' && activeProject && (
          <Tooltip title="重命名当前项目（不影响 MCP 定位）">
            <Button type="text" icon={<EditOutlined />} onClick={handleRename} />
          </Tooltip>
        )}
        {view === 'board' && currentHealth && (
          <Tag color={HEALTH_META[currentHealth.level].color}>
            {HEALTH_META[currentHealth.level].label}
          </Tag>
        )}
        <div style={{ flex: 1 }} />
        <Button
          icon={<ReloadOutlined />}
          onClick={refreshAll}
          loading={loading}
          type="text"
        >
          刷新
        </Button>
      </header>

      <Modal
        title="需要访问令牌"
        open={authNeeded}
        closable={false}
        maskClosable={false}
        keyboard={false}
        onOk={handleTokenSubmit}
        okText="确定"
        cancelButtonProps={{ style: { display: 'none' } }}
      >
        <p style={{ color: '#6b7280', fontSize: 13 }}>
          服务端已启用 SOLOMAP_TOKEN 访问控制，请输入令牌（与启动服务时设置的环境变量一致）。
        </p>
        <Input.Password
          value={tokenInput}
          onChange={(e) => setTokenInput(e.target.value)}
          onPressEnter={handleTokenSubmit}
          placeholder="访问令牌"
          autoFocus
        />
      </Modal>

      <main className="app-main">
        {view === 'board' && (
          <KanbanView
            board={board}
            project={activeProject}
            onRefresh={refreshAll}
          />
        )}
        {view === 'dashboard' && (
          <DashboardView
            data={dashboard}
            onSelect={(projectPath) => {
              setActiveProject(projectPath);
              setView('board');
            }}
          />
        )}
      </main>
    </div>
  );
}
