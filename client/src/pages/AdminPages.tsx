import * as echarts from 'echarts';
import {
  Activity,
  BookOpen,
  Check,
  CircleAlert,
  FileText,
  MessageSquareText,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  adminApi,
  type AdminStats,
  type AdminUser,
  type OperLog,
  type SensitiveWord,
  type Settings,
} from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Loading,
  PageHeader,
  Stat,
  statusName,
  formatDate,
  useToast,
} from '../ui';

function EChart({ option, height = 260 }: { option: echarts.EChartsOption; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chart.setOption(option);
    const resize = () => chart.resize();
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      chart.dispose();
    };
  }, [option]);
  return <div ref={ref} style={{ height }} />;
}

const chartText = '#6b7a8e';
const chartGrid = '#e6ebf2';
const chartGreen = '#1f7a5c';

export function AdminHome() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    adminApi.stats().then(setStats).finally(() => setLoading(false));
  }, []);

  if (loading || !stats) return <Loading />;

  const days = Array.from(new Set([...stats.daily, ...stats.diagnosisDaily].map((item) => item.day))).sort();
  const interviewMap = new Map(stats.daily.map((item) => [item.day, item.n]));
  const diagnosisMap = new Map(stats.diagnosisDaily.map((item) => [item.day, item.n]));

  return (
    <>
      <PageHeader title="数据概览" meta={<span>平台统计不读取简历与聊天内容</span>} />
      <div className="stat-grid">
        <Stat label="学生账号" value={stats.totals.users} unit="人" hint={`${stats.totals.activeUsers} 个正常账号`} icon={<Users size={17} />} tone="blue" />
        <Stat label="简历" value={stats.totals.resumes} unit="份" hint={`${stats.totals.diagnoses} 次诊断`} icon={<FileText size={17} />} tone="violet" />
        <Stat label="模拟面试" value={stats.totals.interviews} unit="次" hint={`${stats.totals.finished} 次完成`} icon={<MessageSquareText size={17} />} tone="green" />
        <Stat label="平均面试分" value={stats.totals.avgScore || '—'} unit={stats.totals.avgScore ? '分' : undefined} hint="已完成报告" icon={<Activity size={17} />} tone="amber" />
      </div>

      <div className="admin-chart-grid">
        <Card>
          <div className="card-head"><h2>近 7 日使用量</h2></div>
          <EChart
            option={{
              color: [chartGreen, '#3d6f9e'],
              grid: { left: 36, right: 18, top: 28, bottom: 26 },
              tooltip: { trigger: 'axis' },
              legend: { right: 8, top: 0, textStyle: { color: chartText }, data: ['面试', '诊断'] },
              xAxis: {
                type: 'category',
                data: days.length ? days.map((day) => day.slice(5)) : ['暂无'],
                axisLine: { lineStyle: { color: chartGrid } },
                axisLabel: { color: chartText },
              },
              yAxis: {
                type: 'value',
                splitLine: { lineStyle: { color: chartGrid } },
                axisLabel: { color: chartText },
              },
              series: [
                { name: '面试', type: 'bar', barWidth: 14, data: days.map((day) => interviewMap.get(day) ?? 0) },
                { name: '诊断', type: 'line', smooth: true, symbolSize: 6, data: days.map((day) => diagnosisMap.get(day) ?? 0) },
              ],
            }}
          />
        </Card>
        <Card>
          <div className="card-head"><h2>面试模式</h2></div>
          <EChart
            option={{
              color: [chartGreen, '#a66a2a'],
              tooltip: { trigger: 'item' },
              legend: { bottom: 0, textStyle: { color: chartText } },
              series: [
                {
                  type: 'pie',
                  radius: ['52%', '74%'],
                  center: ['50%', '46%'],
                  label: { show: false },
                  data: stats.modes.length ? stats.modes : [{ name: '暂无数据', value: 1 }],
                },
              ],
            }}
          />
        </Card>
      </div>

      <div className="admin-bottom-grid">
        <Card>
          <div className="card-head"><h2>AI 接口</h2></div>
          <div className="ai-usage">
            <div>
              <span>成功</span>
              <strong>{stats.ai.success}</strong>
            </div>
            <div>
              <span>失败</span>
              <strong>{stats.ai.failure}</strong>
            </div>
            <Badge tone={stats.ai.failure ? 'amber' : 'green'}>
              {stats.ai.failure ? '有失败记录' : '运行正常'}
            </Badge>
          </div>
          <div className="divider" />
          <div className="side-kv"><span>总消息</span><strong>{stats.totals.messages}</strong></div>
        </Card>
        <Card>
          <div className="card-head"><h2>最近操作</h2></div>
          {stats.recent.length ? (
            <div className="log-list compact">
              {stats.recent.map((log) => (
                <div className="log-row" key={log.id}>
                  <Badge tone="neutral">{log.action}</Badge>
                  <span>{log.targetType}{log.targetId ? ` #${log.targetId}` : ''}</span>
                  <time>{formatDate(log.createdAt)}</time>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="暂无日志" />
          )}
        </Card>
      </div>
    </>
  );
}

export function AdminUsers() {
  const toast = useToast();
  const { user: currentUser } = useAuth();
  const [items, setItems] = useState<AdminUser[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  async function load(search = q) {
    setLoading(true);
    const data = await adminApi.users(search);
    setItems(data.items);
    setLoading(false);
  }

  useEffect(() => {
    void load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggle(user: AdminUser) {
    setBusyId(user.id);
    try {
      await adminApi.setUserStatus(user.id, user.status === 'active' ? 'disabled' : 'active');
      toast.success('账号状态已更新');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader title="用户管理" meta={<span>只显示账号与使用次数，不显示简历和聊天内容</span>} />
      <Card>
        <form
          className="toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            void load();
          }}
        >
          <div className="search-box">
            <Search size={16} />
            <input className="input" value={q} onChange={(event) => setQ(event.target.value)} placeholder="用户名或姓名" />
          </div>
          <Button variant="secondary" type="submit">搜索</Button>
          <Button variant="ghost" type="button" icon={<RefreshCw size={15} />} onClick={() => void load()}>刷新</Button>
        </form>
        {loading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>用户</th><th>角色</th><th>简历</th><th>面试</th><th>状态</th><th>注册时间</th><th /></tr>
              </thead>
              <tbody>
                {items.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="table-user">
                        <span className="avatar small">{user.name.slice(0, 1)}</span>
                        <div><strong>{user.name}</strong><span>{user.username}</span></div>
                      </div>
                    </td>
                    <td>
                      <div className="badge-row">
                        {user.roles.map((role) => (
                          <Badge key={role} tone={role === 'superadmin' ? 'violet' : role === 'operator' ? 'blue' : 'neutral'}>
                            {role === 'student' ? '学生' : role === 'operator' ? '运营' : '超级管理员'}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td>{user.resumeCount}</td>
                    <td>{user.interviewCount}</td>
                    <td><Badge tone={user.status === 'active' ? 'green' : 'red'}>{statusName(user.status)}</Badge></td>
                    <td className="muted">{formatDate(user.createdAt)}</td>
                    <td className="right">
                      {user.roles.includes('superadmin') || user.id === currentUser?.id ? null : (
                        <Button
                          size="sm"
                          variant={user.status === 'active' ? 'ghost' : 'secondary'}
                          loading={busyId === user.id}
                          onClick={() => toggle(user)}
                        >
                          {user.status === 'active' ? '禁用' : '启用'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!items.length ? <Empty title="没有匹配账号" icon={<UserRound size={22} />} /> : null}
          </div>
        )}
      </Card>
    </>
  );
}

const actionLabels: Record<string, string> = {
  login: '登录',
  logout: '退出',
  register: '注册',
  resume_upload: '上传简历',
  resume_manual: '手动录入',
  resume_update: '修改简历',
  resume_delete: '删除简历',
  interview_start: '开始面试',
  interview_end: '结束面试',
  interview_delete: '删除面试',
  ai_call: 'AI 调用',
  ai_error: 'AI 失败',
  sensitive_block: '敏感词拦截',
  sensitive_add: '新增敏感词',
  sensitive_update: '修改敏感词',
  sensitive_delete: '删除敏感词',
  user_disable: '禁用账号',
  user_enable: '启用账号',
  settings_update: '修改配置',
};

export function AdminLogs() {
  const [items, setItems] = useState<OperLog[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);

  async function load(value = action) {
    setLoading(true);
    const data = await adminApi.logs(value);
    setItems(data.items);
    setActions(data.actions);
    setLoading(false);
  }

  useEffect(() => {
    void load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <PageHeader title="系统日志" meta={<span>记录行为，不记录简历和聊天原文</span>} />
      <Card>
        <div className="toolbar">
          <select className="select" value={action} onChange={(event) => { setAction(event.target.value); void load(event.target.value); }}>
            <option value="">全部操作</option>
            {actions.map((item) => <option key={item} value={item}>{actionLabels[item] ?? item}</option>)}
          </select>
          <Button variant="ghost" icon={<RefreshCw size={15} />} onClick={() => void load()}>刷新</Button>
        </div>
        {loading ? (
          <Loading />
        ) : items.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>操作</th><th>账号</th><th>对象</th><th>详情</th><th>来源</th><th>时间</th></tr></thead>
              <tbody>
                {items.map((log) => (
                  <tr key={log.id}>
                    <td><Badge tone={log.action === 'ai_error' ? 'red' : log.action === 'sensitive_block' ? 'amber' : 'neutral'}>{actionLabels[log.action] ?? log.action}</Badge></td>
                    <td>{log.username}</td>
                    <td>{log.targetType}{log.targetId ? ` #${log.targetId}` : ''}</td>
                    <td className="muted log-detail">{log.detail || '—'}</td>
                    <td className="muted mono">{log.ip || '—'}</td>
                    <td className="muted">{formatDate(log.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="暂无日志" />
        )}
      </Card>
    </>
  );
}

export function AdminWords() {
  const toast = useToast();
  const [items, setItems] = useState<SensitiveWord[]>([]);
  const [word, setWord] = useState('');
  const [category, setCategory] = useState('通用');
  const [loading, setLoading] = useState(true);

  async function load() {
    const data = await adminApi.words();
    setItems(data.items);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    try {
      await adminApi.addWord(word.trim(), category.trim() || '通用');
      setWord('');
      toast.success('已添加');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '添加失败');
    }
  }

  async function toggle(item: SensitiveWord) {
    try {
      await adminApi.updateWord(item.id, !item.enabled);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败');
    }
  }

  async function remove(id: number) {
    try {
      await adminApi.deleteWord(id);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败');
    }
  }

  return (
    <>
      <PageHeader title="敏感词" meta={<span>命中后拦截发送，不写入聊天</span>} />
      <Card>
        <form className="toolbar" onSubmit={add}>
          <input className="input" value={word} onChange={(event) => setWord(event.target.value)} placeholder="敏感词" />
          <input className="input" value={category} onChange={(event) => setCategory(event.target.value)} placeholder="分类" />
          <Button type="submit" icon={<Check size={15} />} disabled={!word.trim()}>添加</Button>
        </form>
        {loading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>敏感词</th><th>分类</th><th>状态</th><th>添加时间</th><th /></tr></thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td><strong>{item.word}</strong></td>
                    <td>{item.category}</td>
                    <td><Badge tone={item.enabled ? 'green' : 'neutral'}>{item.enabled ? '启用' : '停用'}</Badge></td>
                    <td className="muted">{formatDate(item.createdAt)}</td>
                    <td className="right">
                      <div className="badge-row end">
                        <Button size="sm" variant="ghost" onClick={() => toggle(item)}>{item.enabled ? '停用' : '启用'}</Button>
                        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => remove(item.id)}>删除</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!items.length ? <Empty title="暂无敏感词" icon={<ShieldAlert size={22} />} /> : null}
          </div>
        )}
      </Card>
    </>
  );
}

export function AdminSettings() {
  const { isSuper } = useAuth();
  const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isSuper) return;
    adminApi.settings().then((data) => setSettings(data.settings)).finally(() => setLoading(false));
  }, [isSuper]);

  if (!isSuper) return <Empty title="仅超级管理员可访问" icon={<CircleAlert size={22} />} />;
  if (loading || !settings) return <Loading />;

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((current) => (current ? { ...current, [key]: value } : current));
  }

  async function save() {
    if (!settings) return;
    setBusy(true);
    try {
      await adminApi.saveSettings({
        appName: settings.appName,
        maxFileMb: settings.maxFileMb,
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        model: settings.model,
        timeoutMs: settings.timeoutMs,
        streamIdleTimeoutMs: settings.streamIdleTimeoutMs,
        mockFailRate: settings.mockFailRate,
        maxQuestions: settings.maxQuestions,
        apiKey,
        clearApiKey: clearKey,
      });
      setApiKey('');
      setClearKey(false);
      toast.success('配置已保存');
      const data = await adminApi.settings();
      setSettings(data.settings);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="系统设置" meta={<span>仅超级管理员</span>} actions={<Button loading={busy} onClick={save} icon={<Settings2 size={16} />}>保存</Button>} />
      <div className="settings-grid">
        <Card>
          <div className="card-head"><h2>文件</h2></div>
          <Field label="文件大小上限（MB）">
            <input className="input" type="number" min={1} max={20} value={settings.maxFileMb} onChange={(event) => update('maxFileMb', Number(event.target.value))} />
          </Field>
          <Field label="单场面试问题上限">
            <input className="input" type="number" min={1} max={30} value={settings.maxQuestions} onChange={(event) => update('maxQuestions', Number(event.target.value))} />
          </Field>
        </Card>
        <Card>
          <div className="card-head"><h2>AI 接口</h2></div>
          <Field label="模式">
            <select className="select" value={settings.provider} onChange={(event) => update('provider', event.target.value)}>
              <option value="mock">本地模拟</option>
              <option value="openai">OpenAI 兼容接口</option>
            </select>
          </Field>
          <Field label="Base URL">
            <input className="input" value={settings.baseUrl} onChange={(event) => update('baseUrl', event.target.value)} />
          </Field>
          <Field label="模型">
            <input className="input" value={settings.model} onChange={(event) => update('model', event.target.value)} />
          </Field>
          <Field label={`API Key${settings.apiKeySet ? `（${settings.apiKeyMasked}）` : ''}`}>
            <input className="input" type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={settings.apiKeySet ? '留空保持不变' : '输入 API Key'} />
          </Field>
          <label className="check-line">
            <input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} />
            清除已保存的 API Key
          </label>
        </Card>
        <Card>
          <div className="card-head"><h2>容错</h2></div>
          <Field label="超时时间（毫秒）">
            <input className="input" type="number" min={5000} max={120000} step={1000} value={settings.timeoutMs} onChange={(event) => update('timeoutMs', Number(event.target.value))} />
          </Field>
          <Field label="流式空闲超时（毫秒）">
            <input className="input" type="number" min={1000} max={60000} step={1000} value={settings.streamIdleTimeoutMs} onChange={(event) => update('streamIdleTimeoutMs', Number(event.target.value))} />
          </Field>
          <Field label="模拟接口故障率">
            <input className="input" type="number" min={0} max={1} step={0.05} value={settings.mockFailRate} onChange={(event) => update('mockFailRate', Number(event.target.value))} />
          </Field>
        </Card>
      </div>
    </>
  );
}
