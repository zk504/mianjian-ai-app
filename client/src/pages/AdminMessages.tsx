import {
  Check,
  MessageSquareText,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { adminApi, type Feedback } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Loading,
  Modal,
  PageHeader,
  feedbackStatusName,
  feedbackTone,
  formatDate,
  useToast,
} from '../ui';

const STATUS_FILTERS = [
  ['all', '全部'],
  ['open', '待处理'],
  ['read', '已读'],
  ['resolved', '已处理'],
] as const;

export function AdminMessages() {
  const toast = useToast();
  const [items, setItems] = useState<Feedback[]>([]);
  const [filter, setFilter] = useState<'all' | 'open' | 'read' | 'resolved'>('all');
  const [loading, setLoading] = useState(true);
  const [replyTarget, setReplyTarget] = useState<Feedback | null>(null);
  const [replyText, setReplyText] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await adminApi.feedback();
      setItems(data.items);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载消息失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(
    () => items.filter((item) => filter === 'all' || item.status === filter),
    [items, filter],
  );

  async function markRead(item: Feedback) {
    try {
      await adminApi.updateFeedback(item.id, { status: 'read' });
      toast.success('已标记为已读');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败');
    }
  }

  function openReply(item: Feedback) {
    setReplyTarget(item);
    setReplyText(item.adminReply ?? '');
  }

  async function sendReply() {
    if (!replyTarget) return;
    const reply = replyText.trim();
    if (!reply) {
      toast.error('请填写回复内容');
      return;
    }
    setBusy(true);
    try {
      await adminApi.updateFeedback(replyTarget.id, {
        adminReply: reply,
        status: 'resolved',
      });
      toast.success('回复已发送');
      setReplyTarget(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '回复失败');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;

  return (
    <>
      <PageHeader
        title="消息"
        meta={<span>接收学生反馈与问题，回复后学生可在个人账户查看</span>}
        actions={
          <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => void load()}>
            刷新
          </Button>
        }
      />

      <div className="filter-row">
        {STATUS_FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`filter-chip ${filter === value ? 'active' : ''}`}
            onClick={() => setFilter(value)}
          >
            {label}
            <span>
              {value === 'all'
                ? items.length
                : items.filter((item) => item.status === value).length}
            </span>
          </button>
        ))}
      </div>

      {filtered.length ? (
        <div className="message-list">
          {filtered.map((item) => (
            <Card className="message-card" key={item.id}>
              <div className="message-main">
                <span className="message-icon"><MessageSquareText size={18} /></span>
                <div className="message-copy">
                  <div className="message-title">
                    <h2>{item.userName ?? '学生'}</h2>
                    <small>@{item.username}</small>
                    <Badge tone="blue">{item.category}</Badge>
                    <Badge tone={feedbackTone(item.status)}>{feedbackStatusName(item.status)}</Badge>
                  </div>
                  <p className="message-content">{item.content}</p>
                  <div className="message-meta">{formatDate(item.createdAt)}</div>
                  {item.adminReply ? (
                    <div className="message-reply">
                      <strong>管理员回复</strong>
                      <p>{item.adminReply}</p>
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="message-actions">
                {item.status === 'open' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Check size={14} />}
                    onClick={() => void markRead(item)}
                  >
                    标记已读
                  </Button>
                ) : null}
                <Button size="sm" onClick={() => openReply(item)}>
                  回复
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <Empty
            title={filter === 'all' ? '暂无学生反馈' : '该状态下暂无消息'}
            icon={<MessageSquareText size={24} />}
          />
        </Card>
      )}

      <Modal
        open={Boolean(replyTarget)}
        onClose={() => !busy && setReplyTarget(null)}
        title={`回复 ${replyTarget?.userName ?? '学生'}`}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReplyTarget(null)} disabled={busy}>取消</Button>
            <Button loading={busy} onClick={() => void sendReply()}>回复并处理</Button>
          </>
        }
      >
        <div className="message-original">
          <strong>{replyTarget?.category} · {replyTarget ? formatDate(replyTarget.createdAt) : ''}</strong>
          <p>{replyTarget?.content}</p>
        </div>
        <Field label="回复内容">
          <textarea
            className="textarea"
            rows={6}
            maxLength={1000}
            value={replyText}
            onChange={(event) => setReplyText(event.target.value)}
            placeholder="回复后学生会收到通知，并在个人账户中看到回复"
          />
        </Field>
      </Modal>
    </>
  );
}
