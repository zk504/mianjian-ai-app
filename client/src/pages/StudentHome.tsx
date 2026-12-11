import {
  ArrowRight,
  FilePlus2,
  FileText,
  MessageSquarePlus,
  Play,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { interviewsApi, resumesApi, type Interview, type Resume } from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  Button,
  Card,
  Empty,
  Loading,
  PageHeader,
  Stat,
  formatDate,
  modeName,
  scoreTone,
} from '../ui';

export function StudentHome() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([resumesApi.list(), interviewsApi.list()])
      .then(([resumeData, interviewData]) => {
        setResumes(resumeData.items);
        setInterviews(interviewData.items);
      })
      .finally(() => setLoading(false));
  }, []);

  const avg = useMemo(() => {
    const scores = interviews
      .map((item) => item.reportScore)
      .filter((score): score is number => typeof score === 'number');
    return scores.length
      ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)
      : 0;
  }, [interviews]);

  const ongoing = interviews.find((item) => item.status === 'ongoing');
  const recent = interviews.slice(0, 4);
  const latestResume = [...resumes].sort((a, b) => b.id - a.id)[0];

  if (loading) return <Loading />;

  return (
    <>
      <PageHeader
        title="工作台"
        meta={<span>{user?.name} · {resumes.length} 份简历 · {interviews.length} 次面试</span>}
        actions={
          <>
            <Button variant="secondary" icon={<FilePlus2 size={16} />} onClick={() => navigate('/app/resumes')}>
              上传简历
            </Button>
            <Button icon={<MessageSquarePlus size={16} />} onClick={() => navigate('/app/interview/new')}>
              新建面试
            </Button>
          </>
        }
      />

      {ongoing ? (
        <Card className="continue-card">
          <div>
            <Badge tone="amber">进行中</Badge>
            <h2>{ongoing.title}</h2>
            <p>{formatDate(ongoing.startedAt)} · {ongoing.messageCount ?? 0} 轮问答</p>
          </div>
          <Button icon={<Play size={16} />} onClick={() => navigate(`/app/interview/${ongoing.id}`)}>
            继续面试
          </Button>
        </Card>
      ) : null}

      <div className="stat-grid">
        <Stat label="简历" value={resumes.length} unit="份" hint={latestResume ? `最近：${latestResume.fileName}` : '尚未上传'} icon={<FileText size={17} />} tone="blue" />
        <Stat label="已诊断" value={resumes.filter((item) => item.diagnosisScore !== null).length} unit="份" hint={`${resumes.length - resumes.filter((item) => item.diagnosisScore !== null).length} 份待诊断`} icon={<Sparkles size={17} />} tone="violet" />
        <Stat label="模拟面试" value={interviews.length} unit="次" hint={`${interviews.filter((item) => item.status === 'finished').length} 次已完成`} icon={<MessageSquarePlus size={17} />} tone="green" />
        <Stat label="平均得分" value={avg || '—'} unit={avg ? '分' : undefined} hint="已完成面试" icon={<ArrowRight size={17} />} tone={avg ? scoreTone(avg) : 'default'} />
      </div>

      <div className="home-grid">
        <Card>
          <div className="card-head">
            <h2>最近面试</h2>
            <button className="link-btn" onClick={() => navigate('/app/history')}>
              全部 <ArrowRight size={14} />
            </button>
          </div>
          {recent.length ? (
            <div className="session-list">
              {recent.map((item) => (
                <button
                  className="session-row"
                  key={item.id}
                  onClick={() =>
                    navigate(item.status === 'finished' ? `/app/report/${item.id}` : `/app/interview/${item.id}`)
                  }
                >
                  <span className={`mode-mark mode-${item.mode}`}>{item.mode === 'tech' ? 'T' : 'H'}</span>
                  <span className="session-main">
                    <strong>{item.title}</strong>
                    <span>{formatDate(item.startedAt)} · {modeName(item.mode)}</span>
                  </span>
                  {item.reportScore !== null ? (
                    <Badge tone={scoreTone(item.reportScore)}>{item.reportScore} 分</Badge>
                  ) : (
                    <Badge tone="amber">进行中</Badge>
                  )}
                  <ArrowRight size={15} />
                </button>
              ))}
            </div>
          ) : (
            <Empty
              title="暂无面试记录"
              icon={<MessageSquarePlus size={22} />}
              action={<Button variant="secondary" size="sm" onClick={() => navigate('/app/interview/new')}>开始面试</Button>}
            />
          )}
        </Card>

        <Card>
          <div className="card-head">
            <h2>简历</h2>
            <button className="link-btn" onClick={() => navigate('/app/resumes')}>
              管理 <ArrowRight size={14} />
            </button>
          </div>
          {resumes.length ? (
            <div className="resume-mini-list">
              {resumes.slice(0, 4).map((resume) => (
                <button className="resume-mini" key={resume.id} onClick={() => navigate('/app/resumes')}>
                  <FileText size={18} />
                  <span>
                    <strong>{resume.fileName}</strong>
                    <span>{resume.targetRole || '未填写岗位'} · {resume.textLength ?? 0} 字</span>
                  </span>
                  {resume.diagnosisScore !== null ? (
                    <Badge tone={scoreTone(resume.diagnosisScore)}>{resume.diagnosisScore}</Badge>
                  ) : (
                    <Badge tone="neutral">未诊断</Badge>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <Empty
              title="尚未上传简历"
              icon={<FileText size={22} />}
              action={<Button variant="secondary" size="sm" onClick={() => navigate('/app/resumes')}>上传 PDF</Button>}
            />
          )}
        </Card>
      </div>
    </>
  );
}
