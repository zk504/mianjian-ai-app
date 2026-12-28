import {
  ChevronRight,
  FileText,
  History,
  KeyRound,
  LogOut,
  Pencil,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  authApi,
  interviewsApi,
  resumesApi,
} from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  Button,
  Card,
  Field,
  Modal,
  PageHeader,
  useToast,
} from '../ui';

export function AccountPage() {
  const { user, config, logout, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [stats, setStats] = useState({ resumes: 0, interviews: 0, finished: 0 });
  const [nameOpen, setNameOpen] = useState(false);
  const [nameValue, setNameValue] = useState(user?.name ?? '');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([resumesApi.list(), interviewsApi.list()])
      .then(([resumeData, interviewData]) => {
        if (!active) return;
        setStats({
          resumes: resumeData.items.length,
          interviews: interviewData.items.length,
          finished: interviewData.items.filter((item) => item.status === 'finished').length,
        });
      })
      .catch(() => {
        /* 统计失败不影响账户操作 */
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setNameValue(user?.name ?? '');
  }, [user?.name]);

  async function saveName() {
    const next = nameValue.trim();
    if (!next || next.length > 20) {
      toast.error('姓名需为 1-20 个字');
      return;
    }
    setBusy(true);
    try {
      await authApi.updateProfile(next);
      await refresh();
      toast.success('昵称已更新');
      setNameOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '修改失败');
    } finally {
      setBusy(false);
    }
  }

  async function changePassword() {
    if (newPassword.length < 6) {
      toast.error('新密码至少 6 位');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('两次输入的新密码不一致');
      return;
    }
    setBusy(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setPasswordOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('密码已修改，请重新登录');
      await logout();
      navigate('/login');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '修改密码失败');
    } finally {
      setBusy(false);
    }
  }

  async function confirmLogout() {
    setBusy(true);
    try {
      await logout();
      navigate('/login');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="个人账户" meta={<span>账号资料、历史记录与安全设置</span>} />

      <Card className="account-profile-card">
        <div className="account-profile">
          <span className="account-avatar">{user?.name?.slice(0, 1) || '我'}</span>
          <div className="account-identity">
            <div className="account-name-row">
              <h2>{user?.name ?? '用户'}</h2>
              <Badge tone="green">学生账户</Badge>
            </div>
            <p>@{user?.username}</p>
            <span className="account-sub">
              {config?.aiProvider === 'openai' ? '真实 AI 在线' : '模拟 AI 模式'}
            </span>
          </div>
          <div className="account-edit">
            <Button
              variant="secondary"
              size="sm"
              icon={<Pencil size={15} />}
              onClick={() => setNameOpen(true)}
            >
              修改昵称
            </Button>
          </div>
        </div>
        <div className="account-stats">
          <div>
            <strong>{stats.interviews}</strong>
            <span>历史面试</span>
          </div>
          <div>
            <strong>{stats.finished}</strong>
            <span>已完成</span>
          </div>
          <div>
            <strong>{stats.resumes}</strong>
            <span>简历</span>
          </div>
        </div>
      </Card>

      <div className="account-grid">
        <Card>
          <div className="card-head">
            <h2>我的记录</h2>
          </div>
          <div className="account-menu">
            <NavLink to="/app/history" className="account-menu-item">
              <span className="account-menu-icon"><History size={18} /></span>
              <span className="account-menu-copy">
                <strong>历史记录</strong>
                <small>查看面试、继续练习和复盘报告</small>
              </span>
              <span className="account-menu-meta">
                {stats.interviews} 场
                <ChevronRight size={16} />
              </span>
            </NavLink>
            <NavLink to="/app/resumes" className="account-menu-item">
              <span className="account-menu-icon"><FileText size={18} /></span>
              <span className="account-menu-copy">
                <strong>我的简历</strong>
                <small>管理简历、查看预览和诊断结果</small>
              </span>
              <span className="account-menu-meta">
                {stats.resumes} 份
                <ChevronRight size={16} />
              </span>
            </NavLink>
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <h2>账号与安全</h2>
          </div>
          <div className="account-menu">
            <button
              type="button"
              className="account-menu-item"
              onClick={() => setPasswordOpen(true)}
            >
              <span className="account-menu-icon"><KeyRound size={18} /></span>
              <span className="account-menu-copy">
                <strong>修改密码</strong>
                <small>修改后需要重新登录</small>
              </span>
              <span className="account-menu-meta">
                <ChevronRight size={16} />
              </span>
            </button>
            <button
              type="button"
              className="account-menu-item danger"
              onClick={() => setLogoutOpen(true)}
            >
              <span className="account-menu-icon"><LogOut size={18} /></span>
              <span className="account-menu-copy">
                <strong>退出登录</strong>
                <small>退出当前账号</small>
              </span>
              <span className="account-menu-meta">
                <ChevronRight size={16} />
              </span>
            </button>
          </div>
        </Card>
      </div>

      <div className="account-footer">
        {config?.appName ?? '面见 AI'} · AI 模拟面试与简历诊断
      </div>

      <Modal
        open={nameOpen}
        onClose={() => !busy && setNameOpen(false)}
        title="修改昵称"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNameOpen(false)} disabled={busy}>取消</Button>
            <Button loading={busy} onClick={() => void saveName()}>保存</Button>
          </>
        }
      >
        <Field label="姓名">
          <input
            className="input"
            value={nameValue}
            maxLength={20}
            onChange={(event) => setNameValue(event.target.value)}
            placeholder="请输入姓名"
          />
        </Field>
      </Modal>

      <Modal
        open={passwordOpen}
        onClose={() => !busy && setPasswordOpen(false)}
        title="修改密码"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPasswordOpen(false)} disabled={busy}>取消</Button>
            <Button loading={busy} onClick={() => void changePassword()}>确认修改</Button>
          </>
        }
      >
        <Field label="当前密码">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </Field>
        <Field label="新密码">
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            placeholder="至少 6 位"
          />
        </Field>
        <Field label="确认新密码">
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </Field>
      </Modal>

      <Modal
        open={logoutOpen}
        onClose={() => !busy && setLogoutOpen(false)}
        title="退出登录"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLogoutOpen(false)} disabled={busy}>取消</Button>
            <Button variant="danger" loading={busy} onClick={() => void confirmLogout()}>退出登录</Button>
          </>
        }
      >
        <p>退出后需要重新登录，历史记录、简历和复盘报告不会丢失。</p>
      </Modal>
    </>
  );
}
