import {
  AlertTriangle,
  Download,
  Eye,
  FileImage,
  FileSearch,
  FileText,
  FileType,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth';
import {
  downloadWithAuth,
  resumesApi,
  type Diagnosis,
  type Resume,
} from '../api';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Loading,
  Modal,
  PageHeader,
  ScoreRing,
  fileSize,
  formatDate,
  scoreTone,
  useToast,
} from '../ui';

const RESUME_FORMATS = [
  { key: 'pdf', label: 'PDF', hint: 'PDF 文档', accept: '.pdf,application/pdf', icon: FileText, tone: 'pdf' },
  { key: 'doc', label: 'DOC', hint: 'Word 97-2003', accept: '.doc,application/msword', icon: FileType, tone: 'doc' },
  { key: 'docx', label: 'DOCX', hint: 'Word 文档', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', icon: FileType, tone: 'docx' },
  { key: 'txt', label: 'TXT', hint: '纯文本', accept: '.txt,text/plain', icon: FileText, tone: 'txt' },
  { key: 'image', label: 'JPG / PNG', hint: '图片简历', accept: '.jpg,.jpeg,.png,image/jpeg,image/png', icon: FileImage, tone: 'image' },
] as const;

const RESUME_EXTENSIONS = ['.pdf', '.doc', '.docx', '.txt', '.jpg', '.jpeg', '.png'];
const RESUME_ACCEPT =
  '.pdf,.doc,.docx,.txt,.jpg,.jpeg,.png,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png';

function safePdfPart(value: string, maxLength = 12): string {
  return (
    value
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength) || '未命名'
  );
}

function pdfTimestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).slice(-2)}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function diagnosisPdfFileName(resume: Resume, diagnosis: Diagnosis): string {
  const resumeName = safePdfPart(resume.fileName.replace(/\.[^.]+$/, ''));
  return `简历诊断-${resumeName}-${diagnosis.id}-${pdfTimestamp()}.pdf`;
}

export function Resumes() {
  const toast = useToast();
  const { config } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Resume[]>([]);
  const [selected, setSelected] = useState<Resume | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [targetRole, setTargetRole] = useState('');
  const [jdText, setJdText] = useState('');
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [manualText, setManualText] = useState('');
  const [editText, setEditText] = useState('');
  const [editJd, setEditJd] = useState('');
  const [editTarget, setEditTarget] = useState('');
  const [formatKey, setFormatKey] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);

  async function load(id?: number) {
    const data = await resumesApi.list();
    setItems(data.items);
    const nextId = id ?? selected?.id ?? data.items[0]?.id;
    if (nextId) {
      try {
        const detail = await resumesApi.get(nextId);
        setSelected(detail.item);
        setEditText(detail.item.resumeText ?? '');
        setEditJd(detail.item.jdText);
        setEditTarget(detail.item.targetRole);
      } catch {
        setSelected(null);
      }
    } else {
      setSelected(null);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetUpload() {
    setFile(null);
    setFormatKey('');
    if (fileRef.current) fileRef.current.accept = RESUME_ACCEPT;
    setTargetRole('');
    setJdText('');
    setProgress(0);
  }

  function pickFormat(format: (typeof RESUME_FORMATS)[number]) {
    setFormatKey(format.key);
    const input = fileRef.current;
    if (!input) return;
    input.accept = format.accept;
    input.value = '';
    input.click();
  }

  function chooseFile(next: File | null) {
    if (!next) return;
    const lower = next.name.toLowerCase();
    if (!RESUME_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      toast.error('只支持 PDF、DOC、DOCX、TXT、JPG、PNG 文件');
      return;
    }
    setFile(next);
  }

  async function openPreview() {
    if (!selected || selected.fileSize === 0) return;
    setPreviewLoading(true);
    try {
      const blob = await resumesApi.file(selected.id);
      const nextUrl = URL.createObjectURL(blob);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(nextUrl);
      setPreviewOpen(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '简历预览失败');
    } finally {
      setPreviewLoading(false);
    }
  }

  function closePreview() {
    setPreviewOpen(false);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl('');
    }
  }

  async function upload() {
    if (!file) {
      toast.error('请选择简历文件');
      return;
    }
    if (!RESUME_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      toast.error('只支持 PDF、DOC、DOCX、TXT、JPG、PNG 文件');
      return;
    }
    setBusy(true);
    try {
      const item = await resumesApi.upload(file, jdText, targetRole, setProgress);
      toast.success(item.parseStatus === 'parsed' ? '上传成功' : '未提取到文本，可手动补充后诊断');
      setUploadOpen(false);
      resetUpload();
      await load(item.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '上传失败');
    } finally {
      setBusy(false);
    }
  }

  async function saveManual() {
    if (manualText.trim().length < 30) {
      toast.error('简历文本至少 30 个字');
      return;
    }
    setBusy(true);
    try {
      const item = await resumesApi.manual({
        resumeText: manualText,
        jdText,
        targetRole,
        fileName: '手动录入简历',
      });
      setManualOpen(false);
      setManualText('');
      toast.success('已保存');
      await load(item.item.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function diagnose() {
    if (!selected) return;
    setDiagnosing(true);
    try {
      const data = await resumesApi.diagnose(selected.id);
      setSelected((current) => (current ? { ...current, latestDiagnosis: data.item, diagnosisScore: data.item.score } : current));
      toast.success('诊断完成');
      await load(selected.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '诊断失败');
    } finally {
      setDiagnosing(false);
    }
  }

  async function saveEdit() {
    if (!selected) return;
    if (editText.trim().length < 30) {
      toast.error('简历文本至少 30 个字');
      return;
    }
    setBusy(true);
    try {
      await resumesApi.update(selected.id, {
        resumeText: editText,
        jdText: editJd,
        targetRole: editTarget,
      });
      setEditOpen(false);
      toast.success('已保存');
      await load(selected.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!selected) return;
    setBusy(true);
    try {
      await resumesApi.remove(selected.id);
      setDeleteOpen(false);
      toast.success('已删除');
      setSelected(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败');
    } finally {
      setBusy(false);
    }
  }

  async function exportDiagnosis() {
    if (!selected?.latestDiagnosis) return;
    try {
      await downloadWithAuth(
        `/api/resumes/${selected.id}/diagnosis.pdf`,
        diagnosisPdfFileName(selected, selected.latestDiagnosis),
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出失败');
    }
  }

  const diagnosis: Diagnosis | null | undefined = selected?.latestDiagnosis;
  const needsText =
    selected && (selected.parseStatus === 'failed' || selected.resumeText?.trim().length === 0);

  return (
    <>
      <PageHeader
        title="简历诊断"
        meta={selected ? `${items.length} 份简历 · 当前 ${selected.fileName}` : `${items.length} 份简历`}
        actions={
          <>
            <Button variant="ghost" icon={<Pencil size={16} />} onClick={() => setManualOpen(true)}>
              手动录入
            </Button>
            <Button icon={<Upload size={16} />} onClick={() => setUploadOpen(true)}>
              提交简历
            </Button>
          </>
        }
      />

      {loading ? (
        <Loading />
      ) : (
        <div className="resume-layout">
          <Card className="resume-list-card">
            <div className="card-head">
              <h2>简历列表</h2>
              <Badge tone="neutral">{items.length}</Badge>
            </div>
            {items.length ? (
              <div className="resume-list">
                {items.map((item) => (
                  <button
                    key={item.id}
                    className={`resume-list-item ${selected?.id === item.id ? 'active' : ''}`}
                    onClick={() => void load(item.id)}
                  >
                    <FileText size={18} />
                    <span>
                      <strong>{item.fileName}</strong>
                      <span>{item.targetRole || '未填写岗位'} · {formatDate(item.createdAt)}</span>
                    </span>
                    {item.diagnosisScore !== null ? (
                      <Badge tone={scoreTone(item.diagnosisScore)}>{item.diagnosisScore}</Badge>
                    ) : (
                      <Badge tone="neutral">未诊断</Badge>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <Empty
                title="暂无简历"
                icon={<FileText size={22} />}
                action={<Button variant="secondary" size="sm" onClick={() => setUploadOpen(true)}>提交简历</Button>}
              />
            )}
          </Card>

          <div className="resume-detail">
            {!selected ? (
              <Card>
                <Empty title="选择或上传一份简历" icon={<FileSearch size={24} />} />
              </Card>
            ) : (
              <>
                <Card>
                  <div className="resume-head">
                    <div className="resume-title">
                      <span className="file-mark">{selected.fileName.split('.').pop()?.toUpperCase().slice(0, 4) || 'FILE'}</span>
                      <div>
                        <h2>{selected.fileName}</h2>
                        <p>
                          {selected.targetRole || '未填写目标岗位'} · {fileSize(selected.fileSize)}
                          {selected.pageCount ? ` · ${selected.pageCount} 页` : ''} · {selected.textLength ?? selected.resumeText?.length ?? 0} 字
                        </p>
                      </div>
                    </div>
                    <div className="resume-actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Eye size={15} />}
                        loading={previewLoading}
                        disabled={selected.fileSize === 0}
                        onClick={() => void openPreview()}
                      >
                        预览
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Pencil size={15} />}
                        onClick={() => {
                          setEditText(selected.resumeText ?? '');
                          setEditJd(selected.jdText);
                          setEditTarget(selected.targetRole);
                          setEditOpen(true);
                        }}
                      >
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Trash2 size={15} />}
                        onClick={() => setDeleteOpen(true)}
                      >
                        删除
                      </Button>
                      <Button
                        size="sm"
                        icon={<Sparkles size={15} />}
                        loading={diagnosing}
                        onClick={diagnose}
                        disabled={!selected.resumeText?.trim()}
                      >
                        重新诊断
                      </Button>
                    </div>
                  </div>

                  {needsText ? (
                    <div className="inline-edit">
                      <div className="notice warning">
                        <AlertTriangle size={16} />
                        <span>{selected.parseStatus === 'image' ? '图片简历已保存，可预览；请粘贴文字后诊断。' : '未提取到文本，请粘贴简历文本后诊断。'}</span>
                      </div>
                      <textarea
                        className="textarea"
                        value={editText}
                        onChange={(event) => setEditText(event.target.value)}
                        placeholder="粘贴简历文本"
                      />
                      <Button
                        size="sm"
                        loading={busy}
                        onClick={async () => {
                          await saveEdit();
                        }}
                      >
                        保存文本
                      </Button>
                    </div>
                  ) : null}
                </Card>

                <div className="diagnosis-layout">
                  <Card>
                    <div className="card-head">
                      <h2>简历文本</h2>
                      <Badge tone={selected.parseStatus === 'parsed' ? 'green' : 'amber'}>
                        {selected.parseStatus === 'manual' ? '手动录入' : selected.parseStatus === 'failed' ? '解析失败' : selected.parseStatus === 'image' ? '图片简历' : '已解析'}
                      </Badge>
                    </div>
                    <pre className="resume-text">{selected.resumeText || '暂无文本'}</pre>
                  </Card>

                  <Card>
                    <div className="card-head">
                      <h2>岗位 JD</h2>
                    </div>
                    <pre className="resume-text jd">{selected.jdText || '未填写'}</pre>
                  </Card>
                </div>

                <Card>
                  <div className="card-head">
                    <h2>诊断报告</h2>
                    {diagnosis ? (
                      <Button variant="secondary" size="sm" icon={<Download size={15} />} onClick={exportDiagnosis}>
                        导出 PDF
                      </Button>
                    ) : null}
                  </div>
                  {!diagnosis ? (
                    <Empty
                      title="尚未诊断"
                      icon={<Sparkles size={22} />}
                      action={<Button size="sm" loading={diagnosing} onClick={diagnose} disabled={!selected.resumeText?.trim()}>开始诊断</Button>}
                    />
                  ) : (
                    <div className="diagnosis-content">
                      <div className="diagnosis-score">
                        <ScoreRing score={diagnosis.score} />
                        <div>
                          <strong>岗位匹配度</strong>
                          <p>{diagnosis.summary}</p>
                          <span className="field-label">简历关键词</span>
                          <div className="keyword-row">
                            {diagnosis.keywords.slice(0, 8).map((word) => (
                              <Badge tone="blue" key={word}>{word}</Badge>
                            ))}
                          </div>
                        </div>
                      </div>
                      <div className="insight-grid">
                        <div>
                          <h3>核心优势</h3>
                          <ul>{diagnosis.strengths.map((item) => <li key={item}>{item}</li>)}</ul>
                        </div>
                        <div>
                          <h3>主要问题</h3>
                          <ul>{diagnosis.flaws.map((item) => <li key={item}>{item}</li>)}</ul>
                        </div>
                      </div>
                      <div>
                        <h3>修改建议</h3>
                        <ol className="suggestion-list">
                          {diagnosis.suggestions.map((item) => <li key={item}>{item}</li>)}
                        </ol>
                      </div>
                    </div>
                  )}
                </Card>
              </>
            )}
          </div>
        </div>
      )}

      <Modal
        open={uploadOpen}
        onClose={() => !busy && setUploadOpen(false)}
        title="提交简历"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUploadOpen(false)} disabled={busy}>取消</Button>
            <Button loading={busy} onClick={upload}>提交</Button>
          </>
        }
      >
        <div className="format-grid">
          {RESUME_FORMATS.map((format) => {
            const Icon = format.icon;
            return (
              <button
                key={format.key}
                type="button"
                className={`format-tile tone-${format.tone} ${formatKey === format.key ? 'active' : ''}`}
                onClick={() => pickFormat(format)}
              >
                <span className="format-icon"><Icon size={24} /></span>
                <strong>{format.label}</strong>
                <small>{format.hint}</small>
              </button>
            );
          })}
        </div>
        <div className="upload-zone" onClick={() => fileRef.current?.click()}>
          <Upload size={24} />
          <strong>{file?.name ?? '选择简历文件'}</strong>
          <span>支持 PDF、DOC、DOCX、TXT、JPG、PNG，最大 {config?.maxFileMb ?? 10}MB</span>
          <input
            ref={fileRef}
            type="file"
            accept={RESUME_ACCEPT}
            hidden
            onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
          />
        </div>
        {progress > 0 && progress < 100 ? <div className="progress"><span style={{ width: `${progress}%` }} /></div> : null}
        <Field label="目标岗位">
          <input className="input" value={targetRole} onChange={(event) => setTargetRole(event.target.value)} placeholder="如：前端开发工程师" />
        </Field>
        <Field label="岗位 JD">
          <textarea className="textarea" value={jdText} onChange={(event) => setJdText(event.target.value)} rows={7} />
        </Field>
      </Modal>

      <Modal
        open={manualOpen}
        onClose={() => !busy && setManualOpen(false)}
        title="手动录入简历"
        footer={
          <>
            <Button variant="secondary" onClick={() => setManualOpen(false)} disabled={busy}>取消</Button>
            <Button loading={busy} onClick={saveManual}>保存</Button>
          </>
        }
      >
        <Field label="简历文本">
          <textarea className="textarea" rows={10} value={manualText} onChange={(event) => setManualText(event.target.value)} />
        </Field>
        <Field label="目标岗位">
          <input className="input" value={targetRole} onChange={(event) => setTargetRole(event.target.value)} />
        </Field>
        <Field label="岗位 JD">
          <textarea className="textarea" rows={5} value={jdText} onChange={(event) => setJdText(event.target.value)} />
        </Field>
      </Modal>

      <Modal
        open={editOpen}
        onClose={() => !busy && setEditOpen(false)}
        title="编辑简历"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)} disabled={busy}>取消</Button>
            <Button loading={busy} onClick={saveEdit}>保存</Button>
          </>
        }
      >
        <Field label="目标岗位">
          <input className="input" value={editTarget} onChange={(event) => setEditTarget(event.target.value)} />
        </Field>
        <Field label="简历文本">
          <textarea className="textarea" rows={12} value={editText} onChange={(event) => setEditText(event.target.value)} />
        </Field>
        <Field label="岗位 JD">
          <textarea className="textarea" rows={6} value={editJd} onChange={(event) => setEditJd(event.target.value)} />
        </Field>
      </Modal>

      <Modal
        open={previewOpen}
        onClose={closePreview}
        title={`简历预览${selected ? ` · ${selected.fileName}` : ''}`}
        size="lg"
        footer={
          <>
            {selected && selected.fileSize > 0 ? (
              <Button
                variant="secondary"
                icon={<Download size={15} />}
                onClick={() => void downloadWithAuth(`/api/resumes/${selected.id}/file`, selected.fileName)}
              >
                {Capacitor.isNativePlatform() ? '打开原文件' : '下载原文件'}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={closePreview}>关闭</Button>
          </>
        }
      >
        {selected && previewUrl && selected.mimeType.startsWith('image/') ? (
          <img className="resume-preview-image" src={previewUrl} alt={selected.fileName} />
        ) : selected && previewUrl && selected.mimeType === 'application/pdf' && !Capacitor.isNativePlatform() ? (
          <iframe className="resume-preview-frame" src={previewUrl} title={selected.fileName} />
        ) : (
          <>
            {selected?.mimeType === 'application/pdf' && Capacitor.isNativePlatform() ? (
              <div className="notice preview-note">手机端以文本方式预览 PDF；需要查看原版可点“打开原文件”。</div>
            ) : null}
            <pre className="resume-text preview-text">{selected?.resumeText || '该文件暂无可预览文本，可以手动补充文本后诊断。'}</pre>
          </>
        )}
      </Modal>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="删除简历"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteOpen(false)}>取消</Button>
            <Button variant="danger" loading={busy} onClick={remove}>删除</Button>
          </>
        }
      >
        <p>将同时删除该简历的诊断记录和原文件。关联面试保留。</p>
      </Modal>
    </>
  );
}
