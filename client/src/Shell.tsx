import {
  BarChart3,
  BookOpen,
  ChevronRight,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Settings,
  ShieldAlert,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth';

const studentNav = [
  { to: '/app/home', label: '工作台', icon: LayoutDashboard },
  { to: '/app/resumes', label: '简历诊断', icon: FileText },
  { to: '/app/interview/new', label: '模拟面试', icon: MessageSquareText },
  { to: '/app/account', label: '个人账户', icon: UserRound },
];

const adminNav = [
  { to: '/admin/home', label: '数据概览', icon: BarChart3 },
  { to: '/admin/users', label: '用户管理', icon: Users },
  { to: '/admin/logs', label: '系统日志', icon: ClipboardList },
  { to: '/admin/words', label: '敏感词', icon: ShieldAlert },
];

export function AppShell() {
  const { user, isAdmin, isSuper, logout, config } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const nav = [...(isAdmin ? adminNav : studentNav)];
  if (isSuper) nav.push({ to: '/admin/settings', label: '系统设置', icon: Settings });

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  async function handleLogout() {
    await logout();
    navigate('/login');
  }

  function isSectionActive(to: string, active: boolean) {
    if (active) return true;
    if (to === '/app/interview/new') {
      return (
        location.pathname.startsWith('/app/interview/') ||
        location.pathname.startsWith('/app/report/')
      );
    }
    if (to === '/app/account') return location.pathname.startsWith('/app/history');
    return false;
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${open ? 'is-open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>{config?.appName ?? '面见 AI'}</strong>
            <span>{isAdmin ? '运营后台' : '学生工作台'}</span>
          </div>
          <button className="sidebar-close" onClick={() => setOpen(false)} aria-label="关闭">
            <X size={20} />
          </button>
        </div>
        <nav className="nav">
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-item ${isSectionActive(item.to, isActive) ? 'active' : ''}`}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                <ChevronRight size={14} className="nav-arrow" />
              </NavLink>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-line">
            <span className="avatar">{user?.name.slice(0, 1)}</span>
            <div>
              <strong>{user?.name}</strong>
              <span>{isAdmin ? (isSuper ? '超级管理员' : '运营管理员') : '学生'}</span>
            </div>
          </div>
          {isAdmin ? (
            <button className="logout-btn" onClick={handleLogout}>
              <LogOut size={16} />
              退出登录
            </button>
          ) : null}
        </div>
      </aside>
      {open ? <div className="scrim" onClick={() => setOpen(false)} /> : null}
      <main className="main">
        <header className="topbar">
          <button className="menu-btn" onClick={() => setOpen(true)} aria-label="菜单">
            <Menu size={20} />
          </button>
          <div className="topbar-title">
            {isAdmin ? '运营管理' : 'AI 面试教练'}
          </div>
          <div className="topbar-right">
            <span className={`ai-chip ${config?.aiProvider === 'openai' ? 'live' : ''}`}>
              {config?.aiProvider === 'openai' ? 'AI 在线' : '模拟 AI'}
            </span>
            {!isAdmin ? (
              <button className="topbar-link" onClick={() => navigate('/app/interview/new')}>
                <BookOpen size={15} />
                新建面试
              </button>
            ) : null}
            {isAdmin ? (
              <button className="topbar-logout" type="button" onClick={() => void handleLogout()} aria-label="退出登录" title="退出登录">
                <LogOut size={18} />
              </button>
            ) : null}
          </div>
        </header>
        <div className="content">
          <Outlet />
        </div>
      </main>
      <nav className="bottom-nav" aria-label="主导航">
        {nav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `bottom-nav-item ${isSectionActive(item.to, isActive) ? 'active' : ''}`}
            >
              <Icon size={19} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
