import {
  ArrowLeft,
  Download,
  MessageSquareText,
  Sparkles,
  Target,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { downloadWithAuth, interviewsApi, type Interview } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Loading,
  PageHeader,
  ScoreRing,
  formatDate,
  modeName,
  scoreTone,
  useToast,
} from '../ui';

export function ReportPage() {
  const { id } = useParams();
  const interviewId = Number(id);
  const navigate = useNavigate();
  const toast = useToast();
  const [item, setItem] = useState<Interview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    interviewsApi
      .get(interviewId)
      .then((data) => setItem(data.item))
      .catch((err) => setError(err instanceof Error ? err.message : '报告不存在'))
      .finally(() => setLoading(false));
  }, [interviewId]);

  async function exportPdf() {
    if (!item?.report) return;
    try {
      const now = new Date();
      const pad = (value: number) => String(value).padStart(2, '0');
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const safeTitle = item.title.replace(/[\\/:*?"<>|]/g, '-');
      await downloadWithAuth(
        `/api/interviews/${item.id}/report.pdf`,
        `面试复盘-${safeTitle}-${stamp}.pdf`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败');
    }
  }

  function reportTime(value: string): string {
    return new Date(value).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }

  if (loading) return <Loading />;
  if (error || !item) {
    return (
      <div className="center-state">
        <p>{error || '报告不存在'}</p>
        <Button variant="secondary" onClick={() => navigate('/app/history')}>返回历史记录</Button>
      </div>
    );
  }

  const report = item.report;
  if (!report) {
    return (
      <Card>
        <Empty
          title="尚未生成复盘报告"
          icon={<MessageSquareText size={24} />}
          action={<Button onClick={() => navigate(`/app/interview/${item.id}`)}>返回面试</Button>}
        />
      </Card>
    );
  }

  return (
    <>
      <PageHeader
        title="面试复盘"
        meta={
          <span>
            {modeName(item.mode)} · {formatDate(item.startedAt)} · {item.messageCount ?? 0} 轮问答
          </span>
        }
        actions={
          <>
            <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => navigate('/app/history')}>
              历史记录
            </Button>
            <Button variant="secondary" icon={<MessageSquareText size={16} />} onClick={() => navigate(`/app/interview/${item.id}`)}>
              查看对话
            </Button>
            <Button icon={<Download size={16} />} onClick={exportPdf}>导出 PDF</Button>
          </>
        }
      />

      <Card className="report-hero">
        <div className="report-score">
          <ScoreRing score={report.score} size={160} />
          <div>
            <span className="field-label">综合得分</span>
            <h2>{report.summary}</h2>
            <div className="keyword-row">
              <Badge tone={scoreTone(report.score)}>{report.score} 分</Badge>
              <Badge tone="neutral">{modeName(item.mode)}</Badge>
              <Badge tone="neutral">{item.resumeName ?? '未关联简历'}</Badge>
            </div>
          </div>
        </div>
      </Card>

      <div className="report-grid">
        <Card>
          <div className="card-head"><h2>能力维度</h2></div>
          <div className="dimension-list">
            {report.dimensions.map((dimension) => (
              <div className="dimension-row" key={dimension.name}>
                <div className="dimension-label">
                  <span>{dimension.name}</span>
                  <strong>{dimension.score}</strong>
                </div>
                <div className="bar"><span style={{ width: `${dimension.score}%` }} /></div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <div className="card-head"><h2>亮点</h2></div>
          <ul className="insight-list good">
            {report.highlights.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <div className="divider" />
          <div className="card-head"><h2>短板</h2></div>
          <ul className="insight-list bad">
            {report.weaknesses.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>逐轮改进</h2>
          <Target size={18} />
        </div>
        <div className="advice-list">
          {report.suggestions.map((suggestion, index) => (
            <div className="advice-item" key={`${suggestion.question}-${index}`}>
              <span className="advice-index">{String(index + 1).padStart(2, '0')}</span>
              <div>
                <strong>{suggestion.question}</strong>
                <p>{suggestion.advice}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="report-foot">
        <Sparkles size={15} />
        <span>报告仅用于个人复盘</span>
        <span className="report-foot-time">生成时间：{reportTime(report.createdAt)}</span>
      </div>
    </>
  );
}
