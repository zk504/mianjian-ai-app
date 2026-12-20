import { AlertTriangle, ArrowRight, MessageSquareText, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { interviewsApi, type Interview } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Loading,
  Modal,
  PageHeader,
  formatDate,
  modeName,
  scoreTone,
  statusName,
  useToast,
} from '../ui';

export function HistoryPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState<Interview[]>([]);
  const [filter, setFilter] = useState<'all' | 'ongoing' | 'finished'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Interview | null>(null);
  const [busy, setBusy] = useState(false);
  const loadSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);

  function clearRetryTimer() {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }

  async function load(manual = false) {
    clearRetryTimer();
    if (manual) retryCountRef.current = 0;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeq.current;
    setLoading(true);
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      const data = await interviewsApi.list(controller.signal);
      if (seq !== loadSeq.current) return;
      setItems(data.items);
      setError('');
      retryCountRef.current = 0;
    } catch (err) {
      if (seq !== loadSeq.current) return;
      const aborted = err instanceof Error && err.name === 'AbortError';
      setError(
        aborted
          ? '请求超时，请检查网络后重试'
          : err instanceof Error
            ? err.message
            : '加载失败，请检查网络后重试',
      );
      // Backoff retries are scheduled only after the previous request has
      // finished, so timed-out fetches cannot pile up and queue new ones.
      if (retryCountRef.current < 4) {
        const delays = [2000, 4000, 8000, 15000];
        const delay = delays[retryCountRef.current];
        retryCountRef.current += 1;
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          void load();
        }, delay);
      }
    } finally {
      window.clearTimeout(timeout);
      if (seq === loadSeq.current) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }

  useEffect(() => {
    void load();
    const onOnline = () => {
      void load(true);
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      clearRetryTimer();
      loadSeq.current += 1;
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(
    () => items.filter((item) => filter === 'all' || item.status === filter),
    [items, filter],
  );

  async function remove() {
    if (!target) return;
    setBusy(true);
    try {
      await interviewsApi.remove(target.id);
      setTarget(null);
      toast.success('已删除');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;

  return (
    <>
      <PageHeader
        title="历史记录"
        meta={<span>{items.length} 次面试</span>}
        actions={<Button onClick={() => navigate('/app/interview/new')} icon={<MessageSquareText size={16} />}>新建面试</Button>}
      />

      {error ? (
        <div className="notice warning history-error">
          <AlertTriangle size={16} />
          <span>加载失败：{error}</span>
          <Button variant="secondary" size="sm" onClick={() => void load(true)}>重试</Button>
        </div>
      ) : null}

      <div className="filter-row">
        {([
          ['all', '全部'],
          ['ongoing', '进行中'],
          ['finished', '已完成'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            className={`filter-chip ${filter === value ? 'active' : ''}`}
            onClick={() => setFilter(value)}
          >
            {label}
            <span>{value === 'all' ? items.length : items.filter((item) => item.status === value).length}</span>
          </button>
        ))}
      </div>

      {filtered.length ? (
        <div className="history-list">
          {filtered.map((item) => (
            <Card className="history-card" key={item.id}>
              <div className="history-main">
                <span className={`mode-mark mode-${item.mode}`}>{item.mode === 'tech' ? 'T' : 'H'}</span>
                <div className="history-copy">
                  <div className="history-title">
                    <h2>{item.title}</h2>
                    <Badge tone={item.status === 'finished' ? 'green' : 'amber'}>{statusName(item.status)}</Badge>
                  </div>
                  <p>
                    {modeName(item.mode)} · {item.resumeName ?? '未关联简历'} · {formatDate(item.startedAt)} · {item.messageCount ?? 0} 轮
                  </p>
                </div>
                {item.reportScore !== null ? (
                  <span className={`history-score tone-${scoreTone(item.reportScore)}`}>{item.reportScore}<small>分</small></span>
                ) : null}
              </div>
              <div className="history-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    navigate(item.status === 'finished' ? `/app/report/${item.id}` : `/app/interview/${item.id}`)
                  }
                >
                  {item.status === 'finished' ? '查看报告' : '继续面试'}
                  <ArrowRight size={14} />
                </Button>
                <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => setTarget(item)}>
                  删除
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <Empty
            title="暂无面试记录"
            icon={<MessageSquareText size={24} />}
            action={<Button onClick={() => navigate('/app/interview/new')}>开始面试</Button>}
          />
        </Card>
      )}

      <Modal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title="删除面试记录"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>取消</Button>
            <Button variant="danger" loading={busy} onClick={remove}>删除</Button>
          </>
        }
      >
        <p>将删除该面试的全部聊天消息和复盘报告。</p>
      </Modal>
    </>
  );
}
