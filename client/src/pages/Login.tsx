import { ArrowRight, LockKeyhole, Mail, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { Button, Field, useToast } from '../ui';

export function Login() {
  const { user, login, register, loading } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  if (!loading && user) {
    return <Navigate to={user.roles.some((r) => r === 'operator' || r === 'superadmin') ? '/admin/home' : '/app/home'} replace />;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (tab === 'login') await login(username.trim(), password);
      else await register(username.trim(), password, name.trim());
      const target =
        tab === 'login' && ['operator', 'superadmin'].includes(username.trim())
          ? '/admin/home'
          : '/app/home';
      navigate(target, { replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  function fill(account: string, pass: string) {
    setTab('login');
    setUsername(account);
    setPassword(pass);
  }

  return (
    <div className="login-page">
      <section className="login-card">
        <div className="login-brand">
          <span className="brand-mark large">M</span>
          <div>
            <strong>面见 AI</strong>
            <span>AI 面试教练</span>
            <em className="login-slogan">面试之前，先见自己。</em>
          </div>
        </div>

        <div className="login-tabs">
          <button className={tab === 'login' ? 'active' : ''} onClick={() => setTab('login')}>
            登录
          </button>
          <button className={tab === 'register' ? 'active' : ''} onClick={() => setTab('register')}>
            注册
          </button>
        </div>

        <form className="login-form" onSubmit={submit}>
          <Field label="用户名">
            <div className="input-icon">
              <Mail size={16} />
              <input
                className="input"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                required
              />
            </div>
          </Field>
          {tab === 'register' ? (
            <Field label="姓名">
              <div className="input-icon">
                <UserRound size={16} />
                <input
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </div>
            </Field>
          ) : null}
          <Field label="密码">
            <div className="input-icon">
              <LockKeyhole size={16} />
              <input
                className="input"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                required
              />
            </div>
          </Field>
          <Button type="submit" size="lg" loading={busy} icon={<ArrowRight size={17} />}>
            {tab === 'login' ? '登录' : '创建账号'}
          </Button>
        </form>

        <div className="demo-accounts">
          <span>演示账号</span>
          <button onClick={() => fill('student1', 'Student@123')}>学生</button>
          <button onClick={() => fill('operator', 'Operator@123')}>运营</button>
          <button onClick={() => fill('superadmin', 'Super@123')}>超级管理员</button>
        </div>
      </section>

    </div>
  );
}
