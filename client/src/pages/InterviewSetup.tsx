import { ArrowRight, Code2, FileText, MessageSquareText, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { interviewsApi, resumesApi, type Resume } from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Loading,
  PageHeader,
  formatDate,
  useToast,
} from '../ui';

export function InterviewSetup() {
  const navigate = useNavigate();
  const toast = useToast();
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [resumeId, setResumeId] = useState<number | null>(null);
  const [mode, setMode] = useState<'tech' | 'hr'>('tech');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    resumesApi
      .list()
      .then((data) => {
        setResumes(data.items);
        const first = data.items.find((item) => (item.textLength ?? 0) >= 30);
        setResumeId(first?.id ?? data.items[0]?.id ?? null);
      })
      .finally(() => setLoading(false));
  }, []);

  const selected = useMemo(
    () => resumes.find((item) => item.id === resumeId),
    [resumes, resumeId],
  );

  async function start() {
    if (!resumeId) {
      toast.error('请选择简历');
      return;
    }
    setBusy(true);
    try {
      const data = await interviewsApi.create(resumeId, mode);
      navigate(`/app/interview/${data.item.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '创建面试失败');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;

  return (
    <>
      <PageHeader
        title="新建模拟面试"
        meta={<span>{resumes.length} 份简历可选</span>}
        actions={
          <Button variant="secondary" icon={<FileText size={16} />} onClick={() => navigate('/app/resumes')}>
            管理简历
          </Button>
        }
      />

      {!resumes.length ? (
        <Card>
          <Empty
            title="请先上传简历"
            icon={<FileText size={24} />}
            action={<Button onClick={() => navigate('/app/resumes')}>上传 PDF</Button>}
          />
        </Card>
      ) : (
        <div className="setup-grid">
          <Card>
            <div className="card-head">
              <h2>选择简历</h2>
            </div>
            <div className="select-list">
              {resumes.map((resume) => {
                const disabled = (resume.textLength ?? 0) < 30;
                return (
                  <button
                    key={resume.id}
                    className={`select-item ${resumeId === resume.id ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
                    onClick={() => !disabled && setResumeId(resume.id)}
                  >
                    <FileText size={19} />
                    <span>
                      <strong>{resume.fileName}</strong>
                      <span>{resume.targetRole || '未填写岗位'} · {formatDate(resume.createdAt)}</span>
                    </span>
                    {disabled ? <Badge tone="amber">缺少文本</Badge> : <Badge tone="green">可用</Badge>}
                  </button>
                );
              })}
            </div>
          </Card>

          <div className="stack">
            <Card>
              <div className="card-head">
                <h2>面试模式</h2>
              </div>
              <div className="mode-grid">
                <button
                  className={`mode-card ${mode === 'tech' ? 'active' : ''}`}
                  onClick={() => setMode('tech')}
                >
                  <Code2 size={24} />
                  <strong>技术面</strong>
                  <span>项目、技术原理、问题定位</span>
                </button>
                <button
                  className={`mode-card ${mode === 'hr' ? 'active' : ''}`}
                  onClick={() => setMode('hr')}
                >
                  <Users size={24} />
                  <strong>HR 面</strong>
                  <span>动机、协作、抗压、职业规划</span>
                </button>
              </div>
            </Card>

            <Card className="start-card">
              <div>
                <span className="field-label">本次配置</span>
                <strong>{selected?.targetRole || selected?.fileName || '未选择简历'}</strong>
                <span>{mode === 'tech' ? '技术面' : 'HR 面'} · 一问一答 · 可随时结束</span>
              </div>
              <Button
                size="lg"
                loading={busy}
                disabled={!selected || (selected.textLength ?? 0) < 30}
                icon={<MessageSquareText size={17} />}
                onClick={start}
              >
                开始面试
                <ArrowRight size={16} />
              </Button>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
