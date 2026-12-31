import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  CLIENT_DIST,
  UPLOAD_DIR,
  containsSensitiveWord,
  db,
  dbFileSize,
  findUserByUsername,
  findUserById,
  getConfig,
  getConfigNumber,
  hashPassword,
  issueSession,
  logOperation,
  now,
  publicFileName,
  revokeSession,
  setConfig,
  verifyPassword,
} from './db.js';
import { authenticate, requireAuth, requireRole } from './auth.js';
import {
  AIError,
  diagnoseResume,
  generateInterviewReport,
  isRealAI,
  streamInterviewReply,
  stripMarkdown,
  type ChatHistoryItem,
  type InterviewMode,
  type InterviewReportData,
} from './ai.js';
import { createDiagnosisPdf, createReportPdf } from './pdf.js';

const app = express();
const PORT = Number(process.env.PORT ?? 4000);
const RAW_HOST = process.env.HOST ?? '127.0.0.1';
// Railway may provide "::"; force IPv4 binding so the healthcheck can reach it.
const HOST = RAW_HOST === '::' || RAW_HOST === '[::]' ? '0.0.0.0' : RAW_HOST;

// One in-flight AI stream per interview. This prevents two tabs/devices from
// writing interleaved user/AI messages and producing out-of-order history.
const activeInterviewStreams = new Set<number>();
function acquireInterviewStream(sessionId: number): boolean {
  if (activeInterviewStreams.has(sessionId)) return false;
  activeInterviewStreams.add(sessionId);
  return true;
}
function releaseInterviewStream(sessionId: number): void {
  activeInterviewStreams.delete(sessionId);
}

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map<string, { count: number; resetAt: number }>();
function loginFailureKey(req: Request, username: string): string {
  return `${req.ip}:${username}`;
}
function loginBlocked(key: string): number {
  const entry = loginFailures.get(key);
  if (!entry) return 0;
  const remaining = entry.resetAt - Date.now();
  if (remaining <= 0) {
    loginFailures.delete(key);
    return 0;
  }
  return entry.count >= LOGIN_MAX_FAILURES ? Math.ceil(remaining / 1000) : 0;
}
function recordLoginFailure(key: string): void {
  const current = loginFailures.get(key);
  if (!current || current.resetAt <= Date.now()) {
    loginFailures.set(key, { count: 1, resetAt: Date.now() + LOGIN_WINDOW_MS });
  } else {
    current.count += 1;
  }
}

app.disable('x-powered-by');
app.set('trust proxy', 1);
const CORS_ORIGINS = new Set(
  (
    process.env.CORS_ORIGINS ??
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost,capacitor://localhost,https://mianjian-ai-production-892b849d.up.railway.app'
  )
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || CORS_ORIGINS.has(origin)) return callback(null, true);
      return callback(null, false);
    },
  }),
);
app.use(express.json({ limit: '3mb' }));
app.use(authenticate);

interface ResumeRow {
  id: number;
  user_id: number;
  file_name: string;
  file_path: string;
  file_size: number;
  mime_type: string;
  resume_text: string;
  jd_text: string;
  target_role: string;
  parse_status: string;
  page_count: number;
  created_at: string;
  updated_at: string;
  diagnosis_score?: number | null;
  diagnosis_id?: number | null;
}

interface FeedbackRow {
  id: number;
  user_id: number;
  category: string;
  content: string;
  status: string;
  admin_reply: string;
  created_at: string;
  updated_at: string;
  user_name?: string;
  username?: string;
}

interface InterviewRow {
  id: number;
  user_id: number;
  resume_id: number | null;
  mode: InterviewMode;
  title: string;
  status: string;
  started_at: string;
  ended_at?: string | null;
  last_activity_at: string;
  elapsed_ms: number;
  active_since: string | null;
  resume_name?: string;
  report_score?: number | null;
  message_count?: number;
}

interface MessageRow {
  id: number;
  session_id: number;
  role: 'user' | 'ai';
  content: string;
  created_at: string;
}

interface ReportRow {
  id: number;
  session_id: number;
  user_id: number;
  score: number;
  dimensions: string;
  highlights: string;
  weaknesses: string;
  suggestions: string;
  summary: string;
  created_at: string;
}

function wrap(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ message });
}

function publicUser(user: NonNullable<Request['user']>) {
  return { id: user.id, username: user.username, name: user.name, roles: user.roles };
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function modeLabel(mode: string): string {
  return mode === 'tech' ? '技术面' : 'HR 面';
}

function safeFilenamePart(value: string, maxLength = 12): string {
  return (
    value
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength) || '未命名'
  );
}

function pdfFileTimestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).slice(-2)}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function titleFor(resume: ResumeRow, mode: InterviewMode): string {
  return `${modeLabel(mode)} · ${resume.target_role || publicFileName(resume.file_name).replace(/\.pdf$/i, '')}`;
}

function resumeForUser(id: number, userId: number): ResumeRow | undefined {
  return db.prepare('SELECT * FROM resume_info WHERE id = ? AND user_id = ?').get(
    id,
    userId,
  ) as ResumeRow | undefined;
}

function interviewForUser(id: number, userId: number): InterviewRow | undefined {
  return db
    .prepare(
      `SELECT s.*, r.file_name AS resume_name FROM interview_session s
       LEFT JOIN resume_info r ON r.id = s.resume_id
       WHERE s.id = ? AND s.user_id = ?`,
    )
    .get(id, userId) as InterviewRow | undefined;
}

function messagesFor(sessionId: number): MessageRow[] {
  return db
    .prepare(
      'SELECT id, session_id, role, content, created_at FROM interview_message WHERE session_id = ? ORDER BY id',
    )
    .all(sessionId) as unknown as MessageRow[];
}

function interviewElapsedMs(row: InterviewRow): number {
  const base = Math.max(0, row.elapsed_ms ?? 0);
  if (row.status !== 'ongoing' || !row.active_since) return base;
  const activeStart = Date.parse(row.active_since);
  if (!Number.isFinite(activeStart)) return base;
  return base + Math.max(0, Date.now() - activeStart);
}

function pauseInterview(row: InterviewRow): void {
  if (row.status !== 'ongoing' || !row.active_since) return;
  const at = now();
  const activeStart = Date.parse(row.active_since);
  const add = Number.isFinite(activeStart) ? Math.max(0, Date.parse(at) - activeStart) : 0;
  db.prepare(
    `UPDATE interview_session
     SET elapsed_ms = elapsed_ms + ?, active_since = NULL, last_activity_at = ?
     WHERE id = ? AND status = 'ongoing'`,
  ).run(add, at, row.id);
}

function serializeInterview(row: InterviewRow) {
  return {
    id: row.id,
    resumeId: row.resume_id,
    mode: row.mode,
    title: row.title,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? null,
    lastActivityAt: row.last_activity_at,
    elapsedMs: interviewElapsedMs(row),
    activeSince: row.active_since ?? null,
    paused: row.status === 'ongoing' && !row.active_since,
    resumeName: row.resume_name ? publicFileName(row.resume_name) : null,
    reportScore: row.report_score ?? null,
    messageCount: row.message_count ?? null,
  };
}

function serializeMessage(row: MessageRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  };
}

function serializeFeedback(row: FeedbackRow) {
  return {
    id: row.id,
    category: row.category,
    content: row.content,
    status: row.status,
    adminReply: row.admin_reply,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.user_name !== undefined ? { userName: row.user_name, username: row.username } : {}),
  };
}

function reportFor(sessionId: number): ReportRow | undefined {
  return db
    .prepare('SELECT * FROM interview_report WHERE session_id = ?')
    .get(sessionId) as ReportRow | undefined;
}

function serializeReport(row: ReportRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    score: row.score,
    summary: stripMarkdown(row.summary),
    dimensions: parseJson<Array<{ name: string; score: number }>>(row.dimensions, []).map(
      (item) => ({ ...item, name: stripMarkdown(item.name) }),
    ),
    highlights: parseJson<string[]>(row.highlights, []).map((item) => stripMarkdown(item)),
    weaknesses: parseJson<string[]>(row.weaknesses, []).map((item) => stripMarkdown(item)),
    suggestions: parseJson<Array<{ question: string; advice: string }>>(row.suggestions, []).map(
      (item) => ({
        question: stripMarkdown(item.question),
        advice: stripMarkdown(item.advice),
      }),
    ),
    createdAt: row.created_at,
  };
}

function diagnosisRow(resumeId: number) {
  return db
    .prepare('SELECT * FROM resume_diagnose_report WHERE resume_id = ? ORDER BY id DESC LIMIT 1')
    .get(resumeId) as
    | {
        id: number;
        score: number;
        summary: string;
        strengths: string;
        flaws: string;
        suggestions: string;
        keywords: string;
        created_at: string;
      }
    | undefined;
}

function serializeDiagnosis(row: NonNullable<ReturnType<typeof diagnosisRow>>) {
  return {
    id: row.id,
    score: row.score,
    summary: stripMarkdown(row.summary),
    strengths: parseJson<string[]>(row.strengths, []).map((item) => stripMarkdown(item)),
    flaws: parseJson<string[]>(row.flaws, []).map((item) => stripMarkdown(item)),
    suggestions: parseJson<string[]>(row.suggestions, []).map((item) => stripMarkdown(item)),
    keywords: parseJson<string[]>(row.keywords, []).map((item) => stripMarkdown(item)),
    createdAt: row.created_at,
  };
}

function serializeResume(row: ResumeRow, includeText = true) {
  return {
    id: row.id,
    fileName: publicFileName(row.file_name),
    fileSize: row.file_size,
    mimeType: row.mime_type,
    targetRole: row.target_role,
    jdText: row.jd_text,
    parseStatus: row.parse_status,
    pageCount: row.page_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    diagnosisScore: row.diagnosis_score ?? null,
    diagnosisId: row.diagnosis_id ?? null,
    ...(includeText
      ? {
          resumeText: row.resume_text,
          latestDiagnosis: (() => {
            const diagnosis = diagnosisRow(row.id);
            return diagnosis ? serializeDiagnosis(diagnosis) : null;
          })(),
        }
      : { textLength: row.resume_text.length }),
  };
}

function sseHeaders(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

function writeEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded) return;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    /* client disconnected */
  }
}

async function streamAnswer(input: {
  req: Request;
  res: Response;
  session: InterviewRow;
  history: ChatHistoryItem[];
  resumeText: string;
  jdText: string;
  mode: InterviewMode;
}): Promise<MessageRow | undefined> {
  const { req, res, session } = input;
  sseHeaders(res);
  const started = Date.now();
  const controller = new AbortController();
  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      controller.abort();
    }
  });
  writeEvent(res, 'start', { sessionId: session.id });
  let full = '';
  try {
    full = await streamInterviewReply({
      mode: input.mode,
      resumeText: input.resumeText,
      jdText: input.jdText,
      history: input.history,
      signal: controller.signal,
      onDelta: (text) => writeEvent(res, 'delta', { text }),
    });
    if (
      clientClosed ||
      res.destroyed ||
      controller.signal.aborted ||
      res.writableEnded
    ) {
      logOperation({
        userId: req.user?.id,
        username: req.user?.username,
        action: 'ai_abort',
        targetType: 'interview',
        targetId: session.id,
        detail: `client_closed ${Date.now() - started}ms`,
        ip: req.ip,
      });
      return undefined;
    }
    const cleaned = stripMarkdown(full).trim();
    if (!cleaned) throw new AIError('AI 返回为空，请重试', 'empty');
    const inserted = db
      .prepare(
        'INSERT INTO interview_message (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(session.id, 'ai', cleaned, now());
    const message: MessageRow = {
      id: Number(inserted.lastInsertRowid),
      session_id: session.id,
      role: 'ai',
      content: cleaned,
      created_at: now(),
    };
    db.prepare('UPDATE interview_session SET last_activity_at = ? WHERE id = ?').run(
      message.created_at,
      session.id,
    );
    logOperation({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'ai_call',
      targetType: 'interview',
      targetId: session.id,
      detail: `${input.mode} ${Date.now() - started}ms`,
      ip: req.ip,
    });
    writeEvent(res, 'done', { message: serializeMessage(message) });
    res.end();
    return message;
  } catch (error) {
    const aborted =
      clientClosed ||
      res.destroyed ||
      controller.signal.aborted ||
      (error instanceof Error && error.name === 'AbortError');
    if (aborted) {
      logOperation({
        userId: req.user?.id,
        username: req.user?.username,
        action: 'ai_abort',
        targetType: 'interview',
        targetId: session.id,
        detail: `client_closed ${Date.now() - started}ms`,
        ip: req.ip,
      });
      return undefined;
    }
    const aiError =
      error instanceof AIError ? error : new AIError('AI 服务暂时不可用，请重试', 'unknown');
    logOperation({
      userId: req.user?.id,
      username: req.user?.username,
      action: 'ai_error',
      targetType: 'interview',
      targetId: session.id,
      detail: aiError.code,
      ip: req.ip,
    });
    if (!res.writableEnded) {
      writeEvent(res, 'error', {
        message: aiError.message,
        code: aiError.code,
        retryable: aiError.retryable,
      });
      res.end();
    }
    return undefined;
  }
}

type ResumeFileKind = 'pdf' | 'doc' | 'docx' | 'txt' | 'jpg' | 'png';

function resumeFileKind(name: string): ResumeFileKind | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.doc')) return 'doc';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpg';
  if (lower.endsWith('.png')) return 'png';
  return null;
}

function resumeMime(kind: ResumeFileKind): string {
  switch (kind) {
    case 'pdf': return 'application/pdf';
    case 'doc': return 'application/msword';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'txt': return 'text/plain; charset=utf-8';
    case 'jpg': return 'image/jpeg';
    case 'png': return 'image/png';
  }
}

function resumeMagicError(filePath: string, kind: ResumeFileKind): string | null {
  const buffer = fs.readFileSync(filePath);
  const hex = buffer.subarray(0, 8).toString('hex');
  if (kind === 'pdf' && !buffer.subarray(0, 5).toString('latin1').startsWith('%PDF-')) {
    return '文件不是有效的 PDF';
  }
  if ((kind === 'docx') && !hex.startsWith('504b')) return '文件不是有效的 DOCX';
  if (kind === 'doc' && !hex.startsWith('d0cf11e0a1b11ae1')) return '文件不是有效的 DOC';
  if (kind === 'jpg' && !hex.startsWith('ffd8ff')) return '文件不是有效的 JPG';
  if (kind === 'png' && !hex.startsWith('89504e470d0a1a0a')) return '文件不是有效的 PNG';
  if (kind === 'txt' && buffer.includes(0)) return '文件不是有效的 TXT 文本';
  return null;
}

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!resumeFileKind(file.originalname)) {
      callback(new Error('只支持 PDF、DOC、DOCX、TXT、JPG、PNG 文件'));
      return;
    }
    callback(null, true);
  },
});

const require = createRequire(import.meta.url);
const PDFJS_ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));
const PDF_CMAP_URL = pathToFileURL(path.join(PDFJS_ROOT, 'cmaps') + path.sep).href;
const PDF_STANDARD_FONT_URL = pathToFileURL(
  path.join(PDFJS_ROOT, 'standard_fonts') + path.sep,
).href;

async function parsePdfFile(filePath: string): Promise<{ text: string; pages: number }> {
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({
    data: new Uint8Array(fs.readFileSync(filePath)),
    cMapUrl: PDF_CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: PDF_STANDARD_FONT_URL,
  });
  try {
    const result = await parser.getText();
    const text = result.text
      .replace(/\r/g, '')
      .replace(/\n*-- \d+ of \d+ --\n*/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return { text, pages: result.total };
  } finally {
    await parser.destroy();
  }
}

function normalizeResumeText(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeTextFile(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  try {
    return normalizeResumeText(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  } catch {
    try {
      return normalizeResumeText(new TextDecoder('gb18030').decode(buffer));
    } catch {
      return normalizeResumeText(buffer.toString('utf8'));
    }
  }
}

async function parseResumeFile(
  filePath: string,
  kind: ResumeFileKind,
): Promise<{ text: string; pages: number; parseStatus: string }> {
  if (kind === 'pdf') {
    const parsed = await parsePdfFile(filePath);
    return {
      text: parsed.text,
      pages: parsed.pages,
      parseStatus: parsed.text.length >= 30 ? 'parsed' : 'failed',
    };
  }
  if (kind === 'docx') {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    const text = normalizeResumeText(result.value);
    return { text, pages: 0, parseStatus: text.length >= 30 ? 'parsed' : 'failed' };
  }
  if (kind === 'doc') {
    const WordExtractor = (await import('word-extractor')).default;
    const extractor = new WordExtractor();
    const doc = await extractor.extract(filePath);
    const text = normalizeResumeText(doc.getBody());
    return { text, pages: 0, parseStatus: text.length >= 30 ? 'parsed' : 'failed' };
  }
  if (kind === 'txt') {
    const text = decodeTextFile(filePath);
    return { text, pages: 0, parseStatus: text.length >= 30 ? 'parsed' : 'failed' };
  }
  return { text: '', pages: 0, parseStatus: 'image' };
}

/* Auth */
app.post(
  '/api/auth/register',
  wrap((req, res) => {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    const name = String(req.body?.name ?? '').trim();
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return fail(res, 400, '用户名需为 3-20 位字母、数字或下划线');
    }
    if (password.length < 6) return fail(res, 400, '密码至少 6 位');
    if (!name || name.length > 20) return fail(res, 400, '请填写姓名');
    if (findUserByUsername(username)) return fail(res, 409, '用户名已存在');
    const role = db.prepare("SELECT id FROM sys_role WHERE code = 'student'").get() as {
      id: number;
    };
    const created = now();
    const result = db
      .prepare(
        `INSERT INTO sys_user (username, password_hash, name, status, created_at)
         VALUES (?, ?, ?, 'active', ?)`,
      )
      .run(username, hashPassword(password), name, created);
    const userId = Number(result.lastInsertRowid);
    db.prepare('INSERT INTO sys_user_role (user_id, role_id) VALUES (?, ?)').run(
      userId,
      role.id,
    );
    const token = issueSession(userId);
    logOperation({
      userId,
      username,
      action: 'register',
      targetType: 'user',
      targetId: userId,
      ip: req.ip,
    });
    res.status(201).json({ token, user: publicUser(findUserById(userId)!) });
  }),
);

app.post(
  '/api/auth/login',
  wrap((req, res) => {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    const failureKey = loginFailureKey(req, username);
    const retryAfter = loginBlocked(failureKey);
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      return fail(res, 429, `登录尝试过多，请 ${retryAfter} 秒后再试`);
    }
    const user = findUserByUsername(username);
    if (!user || !verifyPassword(password, user.password_hash)) {
      recordLoginFailure(failureKey);
      return fail(res, 401, '用户名或密码错误');
    }
    if (user.status !== 'active') return fail(res, 403, '账号已被禁用');
    loginFailures.delete(failureKey);
    const token = issueSession(user.id);
    logOperation({
      userId: user.id,
      username: user.username,
      action: 'login',
      targetType: 'user',
      targetId: user.id,
      ip: req.ip,
    });
    res.json({ token, user: publicUser(findUserById(user.id)!) });
  }),
);

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({
    user: publicUser(req.user!),
    config: {
      appName: getConfig('app.name', '面见 AI'),
      maxFileMb: getConfigNumber('file.max_mb', 10),
      aiProvider: isRealAI() ? 'openai' : 'mock',
      maxQuestions: getConfigNumber('interview.max_questions', 10),
    },
  });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  revokeSession(token);
  logOperation({
    userId: req.user!.id,
    username: req.user!.username,
    action: 'logout',
    ip: req.ip,
  });
  res.json({ ok: true });
});

app.patch(
  '/api/auth/profile',
  requireAuth,
  wrap((req, res) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name || name.length > 20) return fail(res, 400, '姓名需为 1-20 个字');
    db.prepare('UPDATE sys_user SET name = ? WHERE id = ?').run(name, req.user!.id);
    const updated = findUserById(req.user!.id);
    if (!updated) return fail(res, 404, '账号不存在');
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'profile_update',
      targetType: 'user',
      targetId: req.user!.id,
      detail: name,
      ip: req.ip,
    });
    res.json({ user: publicUser(updated) });
  }),
);

app.post(
  '/api/auth/password',
  requireAuth,
  wrap((req, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword.length < 6) return fail(res, 400, '新密码至少 6 位');
    if (newPassword.length > 100) return fail(res, 400, '新密码不能超过 100 位');
    const account = findUserByUsername(req.user!.username);
    if (!account || !verifyPassword(currentPassword, account.password_hash)) {
      return fail(res, 400, '当前密码不正确');
    }
    if (verifyPassword(newPassword, account.password_hash)) {
      return fail(res, 400, '新密码不能和当前密码相同');
    }
    db.prepare('UPDATE sys_user SET password_hash = ? WHERE id = ?').run(
      hashPassword(newPassword),
      account.id,
    );
    db.prepare('DELETE FROM sys_session WHERE user_id = ?').run(account.id);
    logOperation({
      userId: account.id,
      username: account.username,
      action: 'password_change',
      targetType: 'user',
      targetId: account.id,
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

/* Feedback */
app.post(
  '/api/feedback',
  requireRole('student'),
  wrap((req, res) => {
    const content = String(req.body?.content ?? '').trim();
    const rawCategory = String(req.body?.category ?? '建议').trim();
    const category = ['建议', '问题', '其他'].includes(rawCategory) ? rawCategory : '建议';
    if (content.length < 5) return fail(res, 400, '反馈内容至少 5 个字');
    if (content.length > 1000) return fail(res, 400, '反馈内容不能超过 1000 字');
    const created = now();
    const result = db
      .prepare(
        `INSERT INTO feedback (user_id, category, content, status, admin_reply, created_at, updated_at)
         VALUES (?, ?, ?, 'open', '', ?, ?)`,
      )
      .run(req.user!.id, category, content, created, created);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'feedback_create',
      targetType: 'feedback',
      targetId: Number(result.lastInsertRowid),
      detail: category,
      ip: req.ip,
    });
    const row = db
      .prepare('SELECT * FROM feedback WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as FeedbackRow;
    res.status(201).json({ item: serializeFeedback(row) });
  }),
);

app.get(
  '/api/feedback/mine',
  requireRole('student'),
  wrap((req, res) => {
    const rows = db
      .prepare('SELECT * FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(req.user!.id) as unknown as FeedbackRow[];
    res.json({ items: rows.map(serializeFeedback) });
  }),
);

app.get(
  '/api/admin/feedback',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const status = String(req.query.status ?? '').trim();
    const allowed = ['open', 'read', 'resolved'];
    const params: string[] = [];
    const where = allowed.includes(status) ? 'WHERE f.status = ?' : '';
    if (where) params.push(status);
    const rows = db
      .prepare(
        `SELECT f.*, u.name AS user_name, u.username
         FROM feedback f JOIN sys_user u ON u.id = f.user_id
         ${where}
         ORDER BY CASE f.status WHEN 'open' THEN 0 WHEN 'read' THEN 1 ELSE 2 END,
                  f.created_at DESC
         LIMIT 200`,
      )
      .all(...params) as unknown as FeedbackRow[];
    res.json({ items: rows.map(serializeFeedback) });
  }),
);

app.patch(
  '/api/admin/feedback/:id',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const id = Number(req.params.id);
    const current = db
      .prepare(
        `SELECT f.*, u.name AS user_name, u.username
         FROM feedback f JOIN sys_user u ON u.id = f.user_id WHERE f.id = ?`,
      )
      .get(id) as FeedbackRow | undefined;
    if (!current) return fail(res, 404, '消息不存在');
    const allowed = ['open', 'read', 'resolved'];
    const status =
      req.body?.status !== undefined ? String(req.body.status) : current.status;
    if (!allowed.includes(status)) return fail(res, 400, '消息状态不正确');
    const adminReply =
      req.body?.adminReply !== undefined
        ? String(req.body.adminReply).trim().slice(0, 1000)
        : current.admin_reply;
    db.prepare(
      'UPDATE feedback SET status = ?, admin_reply = ?, updated_at = ? WHERE id = ?',
    ).run(status, adminReply, now(), id);
    const updated = db
      .prepare(
        `SELECT f.*, u.name AS user_name, u.username
         FROM feedback f JOIN sys_user u ON u.id = f.user_id WHERE f.id = ?`,
      )
      .get(id) as unknown as FeedbackRow;
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'feedback_update',
      targetType: 'feedback',
      targetId: id,
      detail: status,
      ip: req.ip,
    });
    res.json({ item: serializeFeedback(updated) });
  }),
);

/* Resumes */
app.get(
  '/api/resumes',
  requireRole('student'),
  wrap((req, res) => {
    const rows = db
      .prepare(
        `SELECT r.*,
          (SELECT d.score FROM resume_diagnose_report d WHERE d.resume_id = r.id ORDER BY d.id DESC LIMIT 1) AS diagnosis_score,
          (SELECT d.id FROM resume_diagnose_report d WHERE d.resume_id = r.id ORDER BY d.id DESC LIMIT 1) AS diagnosis_id
         FROM resume_info r WHERE r.user_id = ? ORDER BY r.id DESC`,
      )
      .all(req.user!.id) as unknown as ResumeRow[];
    res.json({ items: rows.map((row) => serializeResume(row, false)) });
  }),
);

app.post(
  '/api/resumes/upload',
  requireRole('student'),
  upload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) return fail(res, 400, '请选择简历文件');
    const maxMb = getConfigNumber('file.max_mb', 10);
    if (req.file.size > maxMb * 1024 * 1024) {
      fs.rmSync(req.file.path, { force: true });
      return fail(res, 400, `文件不能超过 ${maxMb}MB`);
    }
    const kind = resumeFileKind(req.file.originalname);
    if (!kind) {
      fs.rmSync(req.file.path, { force: true });
      return fail(res, 400, '只支持 PDF、DOC、DOCX、TXT、JPG、PNG 文件');
    }
    const magicError = resumeMagicError(req.file.path, kind);
    if (magicError) {
      fs.rmSync(req.file.path, { force: true });
      return fail(res, 400, magicError);
    }
    const jdText = String(req.body?.jdText ?? '').trim();
    const targetRole = String(req.body?.targetRole ?? '').trim();
    let text = '';
    let pages = 0;
    let parseStatus = 'parsed';
    try {
      const parsed = await parseResumeFile(req.file.path, kind);
      text = parsed.text;
      pages = parsed.pages;
      parseStatus = parsed.parseStatus;
    } catch {
      parseStatus = 'failed';
    }
    const created = now();
    const fileName = publicFileName(String(req.body?.fileName ?? req.file.originalname));
    const result = db
      .prepare(
        `INSERT INTO resume_info
          (user_id, file_name, file_path, file_size, mime_type, resume_text, jd_text,
           target_role, parse_status, page_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.user!.id,
        fileName,
        req.file.path,
        req.file.size,
        resumeMime(kind),
        text,
        jdText,
        targetRole,
        parseStatus,
        pages,
        created,
        created,
      );
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'resume_upload',
      targetType: 'resume',
      targetId: Number(result.lastInsertRowid),
      detail: `${fileName} ${Math.round(req.file.size / 1024)}KB ${parseStatus}`,
      ip: req.ip,
    });
    res.status(201).json({
      item: serializeResume(resumeForUser(Number(result.lastInsertRowid), req.user!.id)!),
    });
  }),
);

app.post(
  '/api/resumes/manual',
  requireRole('student'),
  wrap((req, res) => {
    const text = String(req.body?.resumeText ?? '').trim();
    const jdText = String(req.body?.jdText ?? '').trim();
    const targetRole = String(req.body?.targetRole ?? '').trim();
    const fileName = publicFileName(String(req.body?.fileName ?? '手动录入简历').trim() || '手动录入简历');
    if (text.length < 30) return fail(res, 400, '简历文本至少 30 个字');
    const created = now();
    const result = db
      .prepare(
        `INSERT INTO resume_info
          (user_id, file_name, file_path, file_size, mime_type, resume_text, jd_text,
           target_role, parse_status, page_count, created_at, updated_at)
         VALUES (?, ?, '', 0, 'text/plain', ?, ?, ?, 'manual', 0, ?, ?)`,
      )
      .run(req.user!.id, fileName, text, jdText, targetRole, created, created);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'resume_manual',
      targetType: 'resume',
      targetId: Number(result.lastInsertRowid),
      detail: fileName,
      ip: req.ip,
    });
    res.status(201).json({
      item: serializeResume(resumeForUser(Number(result.lastInsertRowid), req.user!.id)!),
    });
  }),
);

app.get(
  '/api/resumes/:id',
  requireRole('student'),
  wrap((req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row) return fail(res, 404, '简历不存在');
    res.json({ item: serializeResume(row) });
  }),
);

app.get(
  '/api/resumes/:id/file',
  requireRole('student'),
  wrap((req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row || !row.file_path || !fs.existsSync(row.file_path)) {
      return fail(res, 404, '简历文件不存在');
    }
    const resolved = path.resolve(row.file_path);
    const uploadRoot = path.resolve(UPLOAD_DIR);
    if (!resolved.startsWith(`${uploadRoot}${path.sep}`)) {
      return fail(res, 404, '简历文件不存在');
    }
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(publicFileName(row.file_name))}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
  }),
);

app.patch(
  '/api/resumes/:id',
  requireRole('student'),
  wrap((req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row) return fail(res, 404, '简历不存在');
    const resumeText =
      req.body?.resumeText !== undefined ? String(req.body.resumeText).trim() : row.resume_text;
    const jdText = req.body?.jdText !== undefined ? String(req.body.jdText).trim() : row.jd_text;
    const targetRole =
      req.body?.targetRole !== undefined ? String(req.body.targetRole).trim() : row.target_role;
    if (resumeText.length < 30) return fail(res, 400, '简历文本至少 30 个字');
    db.prepare(
      `UPDATE resume_info SET resume_text = ?, jd_text = ?, target_role = ?,
       parse_status = CASE WHEN parse_status = 'failed' THEN 'manual' ELSE parse_status END,
       updated_at = ? WHERE id = ?`,
    ).run(resumeText, jdText, targetRole, now(), row.id);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'resume_update',
      targetType: 'resume',
      targetId: row.id,
      ip: req.ip,
    });
    res.json({ item: serializeResume(resumeForUser(row.id, req.user!.id)!) });
  }),
);

app.post(
  '/api/resumes/:id/reparse',
  requireRole('student'),
  wrap(async (req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row) return fail(res, 404, '简历不存在');
    if (!row.file_path || !fs.existsSync(row.file_path)) {
      return fail(res, 400, '该简历没有可解析的文件');
    }
    const kind = resumeFileKind(row.file_name);
    if (!kind) return fail(res, 400, '不支持的文件格式');
    if (kind === 'jpg' || kind === 'png') {
      return fail(res, 400, '图片简历需要手动录入文本');
    }
    try {
      const parsed = await parseResumeFile(row.file_path, kind);
      if (parsed.text.length < 30) return fail(res, 422, '未识别到有效文本，请手动录入');
      db.prepare(
        "UPDATE resume_info SET resume_text = ?, parse_status = 'parsed', page_count = ?, updated_at = ? WHERE id = ?",
      ).run(parsed.text, parsed.pages, now(), row.id);
      res.json({ item: serializeResume(resumeForUser(row.id, req.user!.id)!) });
    } catch {
      fail(res, 422, '文件解析失败，请手动录入简历文本');
    }
  }),
);

app.post(
  '/api/resumes/:id/diagnose',
  requireRole('student'),
  wrap(async (req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row) return fail(res, 404, '简历不存在');
    if (row.resume_text.trim().length < 30) return fail(res, 400, '请先补充简历文本');
    const started = Date.now();
    try {
      const diagnosis = await diagnoseResume({
        resumeText: row.resume_text,
        jdText: row.jd_text,
        targetRole: row.target_role,
      });
      const result = db
        .prepare(
          `INSERT INTO resume_diagnose_report
            (resume_id, user_id, score, summary, strengths, flaws, suggestions, keywords, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          row.id,
          req.user!.id,
          diagnosis.score,
          diagnosis.summary,
          JSON.stringify(diagnosis.strengths),
          JSON.stringify(diagnosis.flaws),
          JSON.stringify(diagnosis.suggestions),
          JSON.stringify(diagnosis.keywords),
          now(),
        );
      logOperation({
        userId: req.user!.id,
        username: req.user!.username,
        action: 'ai_call',
        targetType: 'diagnosis',
        targetId: Number(result.lastInsertRowid),
        detail: `resume ${Date.now() - started}ms`,
        ip: req.ip,
      });
      res.json({
        item: serializeDiagnosis(
          db
            .prepare('SELECT * FROM resume_diagnose_report WHERE id = ?')
            .get(Number(result.lastInsertRowid)) as NonNullable<
            ReturnType<typeof diagnosisRow>
          >,
        ),
      });
    } catch (error) {
      logOperation({
        userId: req.user!.id,
        username: req.user!.username,
        action: 'ai_error',
        targetType: 'diagnosis',
        targetId: row.id,
        detail: error instanceof AIError ? error.code : 'unknown',
        ip: req.ip,
      });
      throw error;
    }
  }),
);

app.get(
  '/api/resumes/:id/diagnosis.pdf',
  requireRole('student'),
  wrap((req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row) return fail(res, 404, '简历不存在');
    const diagnosis = diagnosisRow(row.id);
    if (!diagnosis) return fail(res, 404, '尚未生成诊断报告');
    const doc = createDiagnosisPdf(serializeDiagnosis(diagnosis), {
      studentName: req.user!.name,
      resumeName: publicFileName(row.file_name),
      targetRole: row.target_role,
      createdAt: diagnosis.created_at,
    });
    res.setHeader('Content-Type', 'application/pdf');
    const resumeName = safeFilenamePart(
      publicFileName(row.file_name).replace(/\.[^.]+$/, ''),
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`简历诊断-${resumeName}-${diagnosis.id}-${pdfFileTimestamp()}.pdf`)}`,
    );
    doc.pipe(res);
    doc.end();
  }),
);

app.delete(
  '/api/resumes/:id',
  requireRole('student'),
  wrap((req, res) => {
    const row = resumeForUser(Number(req.params.id), req.user!.id);
    if (!row) return fail(res, 404, '简历不存在');
    if (row.file_path) fs.rmSync(row.file_path, { force: true });
    db.prepare('DELETE FROM resume_info WHERE id = ?').run(row.id);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'resume_delete',
      targetType: 'resume',
      targetId: row.id,
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

/* Interviews */
app.post(
  '/api/interviews',
  requireRole('student'),
  wrap((req, res) => {
    const resumeId = Number(req.body?.resumeId);
    const mode = String(req.body?.mode ?? '') as InterviewMode;
    if (!['tech', 'hr'].includes(mode)) return fail(res, 400, '请选择面试模式');
    const resume = resumeForUser(resumeId, req.user!.id);
    if (!resume) return fail(res, 404, '简历不存在');
    if (resume.resume_text.trim().length < 30) return fail(res, 400, '简历文本不足，无法开始面试');
    const created = now();
    const result = db
      .prepare(
        `INSERT INTO interview_session
          (user_id, resume_id, mode, title, status, started_at, last_activity_at, active_since)
         VALUES (?, ?, ?, ?, 'ongoing', ?, ?, ?)`,
      )
      .run(req.user!.id, resume.id, mode, titleFor(resume, mode), created, created, created);
    const id = Number(result.lastInsertRowid);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'interview_start',
      targetType: 'interview',
      targetId: id,
      detail: mode,
      ip: req.ip,
    });
    res.status(201).json({ item: serializeInterview(interviewForUser(id, req.user!.id)!) });
  }),
);

app.get(
  '/api/interviews',
  requireRole('student'),
  wrap((req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, r.file_name AS resume_name,
          (SELECT score FROM interview_report WHERE session_id = s.id) AS report_score,
          (SELECT COUNT(*) FROM interview_message WHERE session_id = s.id AND role = 'user') AS message_count
         FROM interview_session s
         LEFT JOIN resume_info r ON r.id = s.resume_id
         WHERE s.user_id = ? ORDER BY s.id DESC`,
      )
      .all(req.user!.id) as unknown as InterviewRow[];
    res.json({ items: rows.map(serializeInterview) });
  }),
);

app.get(
  '/api/interviews/:id',
  requireRole('student'),
  wrap((req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    const resume = session.resume_id
      ? resumeForUser(session.resume_id, req.user!.id)
      : undefined;
    const report = reportFor(session.id);
    const detailMessages = messagesFor(session.id);
    res.json({
      item: {
        ...serializeInterview(session),
        messageCount: detailMessages.filter((item) => item.role === 'user').length,
        messages: detailMessages.map(serializeMessage),
        report: report ? serializeReport(report) : null,
        resume: resume
          ? { id: resume.id, fileName: publicFileName(resume.file_name), targetRole: resume.target_role }
          : null,
      },
    });
  }),
);

app.post(
  '/api/interviews/:id/pause',
  requireRole('student'),
  wrap((req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    pauseInterview(session);
    res.json({ ok: true, item: serializeInterview(interviewForUser(session.id, req.user!.id)!) });
  }),
);

app.post(
  '/api/interviews/:id/resume',
  requireRole('student'),
  wrap((req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    if (session.status !== 'ongoing') return fail(res, 400, '面试已结束');
    if (!session.active_since) {
      const at = now();
      db.prepare(
        "UPDATE interview_session SET active_since = ?, last_activity_at = ? WHERE id = ? AND status = 'ongoing'",
      ).run(at, at, session.id);
    }
    res.json({ ok: true, item: serializeInterview(interviewForUser(session.id, req.user!.id)!) });
  }),
);

app.post(
  '/api/interviews/:id/opening',
  requireRole('student'),
  wrap(async (req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    if (session.status !== 'ongoing') return fail(res, 400, '面试已结束');
    if (messagesFor(session.id).length) return fail(res, 409, '面试已开始');
    if (!acquireInterviewStream(session.id)) {
      return fail(res, 409, '当前面试正在生成，请稍候');
    }
    try {
      const resume = session.resume_id
        ? resumeForUser(session.resume_id, req.user!.id)
        : undefined;
      await streamAnswer({
        req,
        res,
        session,
        history: [],
        resumeText: resume?.resume_text ?? '',
        jdText: resume?.jd_text ?? '',
        mode: session.mode,
      });
    } finally {
      releaseInterviewStream(session.id);
    }
  }),
);

app.post(
  '/api/interviews/:id/messages',
  requireRole('student'),
  wrap(async (req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    if (session.status !== 'ongoing') return fail(res, 400, '面试已结束');
    const content = String(req.body?.content ?? '').trim();
    if (!content) return fail(res, 400, '消息不能为空');
    if (content.length > 4000) return fail(res, 400, '单条消息不能超过 4000 字');
    const word = containsSensitiveWord(content);
    if (word) {
      logOperation({
        userId: req.user!.id,
        username: req.user!.username,
        action: 'sensitive_block',
        targetType: 'interview',
        targetId: session.id,
        detail: `命中：${word}`,
        ip: req.ip,
      });
      return fail(res, 400, '消息包含敏感内容，请修改后发送');
    }
    const before = messagesFor(session.id);
    if (!before.some((item) => item.role === 'ai')) {
      return fail(res, 409, '请先开始面试');
    }
    const maxQuestions = Math.max(1, Math.floor(getConfigNumber('interview.max_questions', 10)));
    const answeredRounds = before.filter((item) => item.role === 'user').length;
    if (answeredRounds >= maxQuestions) {
      return fail(
        res,
        400,
        `已达到本场面试问题上限（${maxQuestions} 轮），请结束面试生成复盘报告`,
      );
    }
    const resume = session.resume_id
      ? resumeForUser(session.resume_id, req.user!.id)
      : undefined;
    if (!acquireInterviewStream(session.id)) {
      return fail(res, 409, '当前面试正在生成，请稍候');
    }
    try {
      db.prepare(
        'INSERT INTO interview_message (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
      ).run(session.id, 'user', content, now());
      db.prepare('UPDATE interview_session SET last_activity_at = ? WHERE id = ?').run(
        now(),
        session.id,
      );
      await streamAnswer({
        req,
        res,
        session,
        history: [
          ...before.map((item) => ({ role: item.role, content: item.content })),
          { role: 'user', content },
        ],
        resumeText: resume?.resume_text ?? '',
        jdText: resume?.jd_text ?? '',
        mode: session.mode,
      });
    } finally {
      releaseInterviewStream(session.id);
    }
  }),
);

app.post(
  '/api/interviews/:id/retry',
  requireRole('student'),
  wrap(async (req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    if (session.status !== 'ongoing') return fail(res, 400, '面试已结束');
    const messages = messagesFor(session.id);
    if (!messages.some((item) => item.role === 'ai')) {
      return fail(res, 409, '请先开始面试');
    }
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'user') return fail(res, 400, '当前没有需要重试的回答');
    const resume = session.resume_id
      ? resumeForUser(session.resume_id, req.user!.id)
      : undefined;
    if (!acquireInterviewStream(session.id)) {
      return fail(res, 409, '当前面试正在生成，请稍候');
    }
    try {
      await streamAnswer({
        req,
        res,
        session,
        history: messages.map((item) => ({ role: item.role, content: item.content })),
        resumeText: resume?.resume_text ?? '',
        jdText: resume?.jd_text ?? '',
        mode: session.mode,
      });
    } finally {
      releaseInterviewStream(session.id);
    }
  }),
);

app.post(
  '/api/interviews/:id/end',
  requireRole('student'),
  wrap(async (req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    if (session.status !== 'ongoing') return fail(res, 400, '面试已结束');
    if (activeInterviewStreams.has(session.id)) {
      return fail(res, 409, '当前面试正在生成，请先等待或停止生成');
    }
    const messages = messagesFor(session.id);
    if (!messages.some((item) => item.role === 'user')) {
      return fail(res, 400, '至少完成一轮问答后再结束');
    }
    // 报告生成可能耗时几十秒，结束面试时先把计时停住。
    pauseInterview(session);
    const resume = session.resume_id
      ? resumeForUser(session.resume_id, req.user!.id)
      : undefined;
    const started = Date.now();
    let report: InterviewReportData;
    try {
      report = await generateInterviewReport({
        mode: session.mode,
        resumeText: resume?.resume_text ?? '',
        jdText: resume?.jd_text ?? '',
        history: messages.map((item) => ({ role: item.role, content: item.content })),
      });
    } catch (error) {
      logOperation({
        userId: req.user!.id,
        username: req.user!.username,
        action: 'ai_error',
        targetType: 'report',
        targetId: session.id,
        detail: error instanceof AIError ? error.code : 'unknown',
        ip: req.ip,
      });
      throw error;
    }
    const ended = now();
    db.prepare(
      "UPDATE interview_session SET status = 'finished', ended_at = ?, last_activity_at = ?, active_since = NULL WHERE id = ?",
    ).run(ended, ended, session.id);
    db.prepare(
      `INSERT INTO interview_report
        (session_id, user_id, score, dimensions, highlights, weaknesses, suggestions, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         score = excluded.score, dimensions = excluded.dimensions,
         highlights = excluded.highlights, weaknesses = excluded.weaknesses,
         suggestions = excluded.suggestions, summary = excluded.summary,
         created_at = excluded.created_at`,
    ).run(
      session.id,
      req.user!.id,
      report.score,
      JSON.stringify(report.dimensions),
      JSON.stringify(report.highlights),
      JSON.stringify(report.weaknesses),
      JSON.stringify(report.suggestions),
      report.summary,
      ended,
    );
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'ai_call',
      targetType: 'report',
      targetId: session.id,
      detail: `report ${Date.now() - started}ms`,
      ip: req.ip,
    });
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'interview_end',
      targetType: 'interview',
      targetId: session.id,
      detail: `${session.mode} ${messages.length}条 ${Date.now() - started}ms`,
      ip: req.ip,
    });
    res.json({
      report: serializeReport(reportFor(session.id)!),
      session: serializeInterview(interviewForUser(session.id, req.user!.id)!),
    });
  }),
);

app.get(
  '/api/interviews/:id/report.pdf',
  requireRole('student'),
  wrap((req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    const report = reportFor(session.id);
    if (!report) return fail(res, 404, '尚未生成复盘报告');
    const messages = messagesFor(session.id);
    const doc = createReportPdf(serializeReport(report), {
      studentName: req.user!.name,
      mode: modeLabel(session.mode),
      startedAt: session.started_at,
      endedAt: session.ended_at ?? now(),
      questionCount: messages.filter((item) => item.role === 'user').length,
      resumeName: session.resume_name ?? '未关联简历',
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`面试复盘-${session.title}.pdf`)}`,
    );
    doc.pipe(res);
    doc.end();
  }),
);

app.delete(
  '/api/interviews/:id',
  requireRole('student'),
  wrap((req, res) => {
    const session = interviewForUser(Number(req.params.id), req.user!.id);
    if (!session) return fail(res, 404, '面试不存在');
    db.prepare('DELETE FROM interview_session WHERE id = ?').run(session.id);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'interview_delete',
      targetType: 'interview',
      targetId: session.id,
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

/* Admin */
app.get(
  '/api/admin/stats',
  requireRole('operator', 'superadmin'),
  wrap((_req, res) => {
    const one = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    const modeRows = db
      .prepare('SELECT mode, COUNT(*) AS n FROM interview_session GROUP BY mode')
      .all() as Array<{ mode: string; n: number }>;
    const aiRows = db
      .prepare(
        "SELECT action, COUNT(*) AS n FROM sys_oper_log WHERE action IN ('ai_call','ai_error') GROUP BY action",
      )
      .all() as Array<{ action: string; n: number }>;
    const daily = db
      .prepare(
        `SELECT substr(started_at, 1, 10) AS day, COUNT(*) AS n
         FROM interview_session
         WHERE substr(started_at, 1, 10) >= date('now', '-6 days')
         GROUP BY substr(started_at, 1, 10) ORDER BY day`,
      )
      .all();
    const diagnosisDaily = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n
         FROM resume_diagnose_report
         WHERE substr(created_at, 1, 10) >= date('now', '-6 days')
         GROUP BY substr(created_at, 1, 10) ORDER BY day`,
      )
      .all();
    const recent = db
      .prepare(
        `SELECT id, action, target_type AS targetType, target_id AS targetId, detail, created_at AS createdAt
         FROM sys_oper_log ORDER BY id DESC LIMIT 8`,
      )
      .all();
    const aiSuccess = aiRows.find((row) => row.action === 'ai_call')?.n ?? 0;
    const aiFail = aiRows.find((row) => row.action === 'ai_error')?.n ?? 0;
    res.json({
      totals: {
        users: one('SELECT COUNT(*) AS n FROM sys_user'),
        activeUsers: one("SELECT COUNT(*) AS n FROM sys_user WHERE status = 'active'"),
        resumes: one('SELECT COUNT(*) AS n FROM resume_info'),
        diagnoses: one('SELECT COUNT(*) AS n FROM resume_diagnose_report'),
        interviews: one('SELECT COUNT(*) AS n FROM interview_session'),
        finished: one("SELECT COUNT(*) AS n FROM interview_session WHERE status = 'finished'"),
        messages: one('SELECT COUNT(*) AS n FROM interview_message'),
        avgScore: Math.round(
          (db.prepare('SELECT AVG(score) AS v FROM interview_report').get() as {
            v: number | null;
          }).v ?? 0,
        ),
      },
      modes: modeRows.map((row) => ({
        name: row.mode === 'tech' ? '技术面' : 'HR 面',
        value: row.n,
      })),
      ai: { success: aiSuccess, failure: aiFail },
      daily,
      diagnosisDaily,
      recent,
    });
  }),
);

app.get(
  '/api/admin/users',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const q = String(req.query.q ?? '').trim();
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.name, u.email, u.status, u.created_at AS createdAt,
          (SELECT COUNT(*) FROM resume_info r WHERE r.user_id = u.id) AS resumeCount,
          (SELECT COUNT(*) FROM interview_session s WHERE s.user_id = u.id) AS interviewCount,
          (SELECT GROUP_CONCAT(r.code) FROM sys_role r JOIN sys_user_role ur ON ur.role_id = r.id WHERE ur.user_id = u.id) AS roles
         FROM sys_user u
         WHERE (? = '' OR u.username LIKE ? OR u.name LIKE ?)
         ORDER BY u.id`,
      )
      .all(q, `%${q}%`, `%${q}%`) as Array<{
      id: number;
      username: string;
      name: string;
      email: string;
      status: string;
      createdAt: string;
      resumeCount: number;
      interviewCount: number;
      roles: string;
    }>;
    res.json({ items: rows.map((row) => ({ ...row, roles: row.roles.split(',') })) });
  }),
);

app.patch(
  '/api/admin/users/:id/status',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const id = Number(req.params.id);
    const status = String(req.body?.status ?? '');
    if (!['active', 'disabled'].includes(status)) return fail(res, 400, '状态无效');
    if (id === req.user!.id) return fail(res, 400, '不能禁用当前账号');
    const target = findUserById(id);
    if (!target) return fail(res, 404, '用户不存在');
    if (target.roles.includes('superadmin') && !req.user!.roles.includes('superadmin')) {
      return fail(res, 403, '只有超级管理员可以操作超级管理员');
    }
    db.prepare('UPDATE sys_user SET status = ? WHERE id = ?').run(status, id);
    if (status === 'disabled') db.prepare('DELETE FROM sys_session WHERE user_id = ?').run(id);
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: status === 'disabled' ? 'user_disable' : 'user_enable',
      targetType: 'user',
      targetId: id,
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

app.get(
  '/api/admin/logs',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const action = String(req.query.action ?? '').trim();
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 80));
    const rows = db
      .prepare(
        `SELECT id, username, action, target_type AS targetType, target_id AS targetId,
          detail, ip, created_at AS createdAt
         FROM sys_oper_log
         WHERE (? = '' OR action = ?)
         ORDER BY id DESC LIMIT ?`,
      )
      .all(action, action, limit);
    const actions = db.prepare('SELECT DISTINCT action FROM sys_oper_log ORDER BY action').all();
    res.json({ items: rows, actions: actions.map((row: any) => row.action) });
  }),
);

app.get(
  '/api/admin/sensitive-words',
  requireRole('operator', 'superadmin'),
  wrap((_req, res) => {
    const items = db
      .prepare(
        'SELECT id, word, category, enabled, created_at AS createdAt FROM sys_sensitive_word ORDER BY id DESC',
      )
      .all();
    res.json({ items });
  }),
);

app.post(
  '/api/admin/sensitive-words',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const word = String(req.body?.word ?? '').trim();
    const category = String(req.body?.category ?? '通用').trim() || '通用';
    if (!word || word.length > 30) return fail(res, 400, '敏感词长度需为 1-30 字');
    try {
      const result = db
        .prepare(
          'INSERT INTO sys_sensitive_word (word, category, enabled, created_at) VALUES (?, ?, 1, ?)',
        )
        .run(word, category, now());
      logOperation({
        userId: req.user!.id,
        username: req.user!.username,
        action: 'sensitive_add',
        targetType: 'sensitive',
        targetId: Number(result.lastInsertRowid),
        detail: word,
        ip: req.ip,
      });
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch {
      fail(res, 409, '该敏感词已存在');
    }
  }),
);

app.patch(
  '/api/admin/sensitive-words/:id',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    const id = Number(req.params.id);
    const enabled = req.body?.enabled ? 1 : 0;
    const word = req.body?.word !== undefined ? String(req.body.word).trim() : undefined;
    if (word !== undefined && (!word || word.length > 30)) {
      return fail(res, 400, '敏感词长度需为 1-30 字');
    }
    if (word !== undefined) {
      db.prepare('UPDATE sys_sensitive_word SET word = ?, enabled = ? WHERE id = ?').run(
        word,
        enabled,
        id,
      );
    } else {
      db.prepare('UPDATE sys_sensitive_word SET enabled = ? WHERE id = ?').run(enabled, id);
    }
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'sensitive_update',
      targetType: 'sensitive',
      targetId: id,
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

app.delete(
  '/api/admin/sensitive-words/:id',
  requireRole('operator', 'superadmin'),
  wrap((req, res) => {
    db.prepare('DELETE FROM sys_sensitive_word WHERE id = ?').run(Number(req.params.id));
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'sensitive_delete',
      targetType: 'sensitive',
      targetId: Number(req.params.id),
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

app.get(
  '/api/admin/settings',
  requireRole('superadmin'),
  wrap((_req, res) => {
    const key = getConfig('ai.api_key', '');
    res.json({
      settings: {
        appName: getConfig('app.name', '面见 AI'),
        maxFileMb: getConfigNumber('file.max_mb', 10),
        provider: getConfig('ai.provider', 'mock'),
        baseUrl: getConfig('ai.base_url', 'https://api.openai.com/v1'),
        model: getConfig('ai.model', 'gpt-4o-mini'),
        timeoutMs: getConfigNumber('ai.timeout_ms', 30000),
        streamIdleTimeoutMs: getConfigNumber('ai.stream_idle_timeout_ms', 5000),
        mockFailRate: getConfigNumber('ai.mock_fail_rate', 0),
        maxQuestions: getConfigNumber('interview.max_questions', 10),
        apiKeySet: Boolean(key),
        apiKeyMasked: key ? `${key.slice(0, 3)}••••${key.slice(-4)}` : '',
      },
    });
  }),
);

app.put(
  '/api/admin/settings',
  requireRole('superadmin'),
  wrap((req, res) => {
    const body = req.body ?? {};
    const maxFileMb = Number(body.maxFileMb);
    if (!Number.isFinite(maxFileMb) || maxFileMb < 1 || maxFileMb > 20) {
      return fail(res, 400, '文件大小需在 1-20MB');
    }
    const provider = String(body.provider ?? 'mock');
    if (!['mock', 'openai'].includes(provider)) return fail(res, 400, 'AI 模式无效');
    const timeoutMs = Number(body.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 5000 || timeoutMs > 120000) {
      return fail(res, 400, '超时时间需在 5-120 秒');
    }
    const mockFailRate = Number(body.mockFailRate ?? 0);
    if (!Number.isFinite(mockFailRate) || mockFailRate < 0 || mockFailRate > 1) {
      return fail(res, 400, '模拟故障率需在 0-1 之间');
    }
    const maxQuestions = Number(body.maxQuestions ?? 10);
    if (!Number.isInteger(maxQuestions) || maxQuestions < 1 || maxQuestions > 30) {
      return fail(res, 400, '单场面试问题上限需为 1-30 的整数');
    }
    const streamIdleTimeoutMs =
      body.streamIdleTimeoutMs === undefined
        ? getConfigNumber('ai.stream_idle_timeout_ms', 5000)
        : Number(body.streamIdleTimeoutMs);
    if (
      !Number.isFinite(streamIdleTimeoutMs) ||
      streamIdleTimeoutMs < 1000 ||
      streamIdleTimeoutMs > 60000
    ) {
      return fail(res, 400, '流式空闲超时需在 1000-60000 毫秒');
    }
    setConfig('app.name', String(body.appName ?? '面见 AI').slice(0, 30));
    setConfig('file.max_mb', String(maxFileMb));
    setConfig('ai.provider', provider);
    setConfig('ai.base_url', String(body.baseUrl ?? '').trim());
    setConfig('ai.model', String(body.model ?? 'gpt-4o-mini').trim());
    setConfig('ai.timeout_ms', String(timeoutMs));
    setConfig('ai.stream_idle_timeout_ms', String(streamIdleTimeoutMs));
    setConfig('ai.mock_fail_rate', String(mockFailRate));
    setConfig('interview.max_questions', String(maxQuestions));
    if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
      setConfig('ai.api_key', body.apiKey.trim());
    }
    if (body.clearApiKey === true) setConfig('ai.api_key', '');
    logOperation({
      userId: req.user!.id,
      username: req.user!.username,
      action: 'settings_update',
      targetType: 'config',
      detail: `${provider} / ${maxFileMb}MB`,
      ip: req.ip,
    });
    res.json({ ok: true });
  }),
);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'mianjian-api',
    time: now(),
    dbBytes: dbFileSize(),
    ai: isRealAI() ? 'openai' : 'mock',
  });
});

/* Static */
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return fail(res, 404, '接口不存在');
  next();
});

if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
  app.use(express.static(CLIENT_DIST));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof multer.MulterError) {
    return fail(
      res,
      400,
      error.code === 'LIMIT_FILE_SIZE'
        ? '文件不能超过 20MB'
        : error.code === 'LIMIT_UNEXPECTED_FILE'
          ? '上传文件字段不正确'
          : '上传文件失败，请重新选择文件',
    );
  }
  if (error instanceof Error && error.message.startsWith('只支持 ')) {
    return fail(res, 400, error.message);
  }
  const bodyError = error as { type?: string; status?: number; statusCode?: number } | null;
  if (
    bodyError?.type === 'entity.too.large' ||
    bodyError?.status === 413 ||
    bodyError?.statusCode === 413
  ) {
    return fail(res, 413, '请求内容过大');
  }
  if (
    bodyError?.type === 'entity.parse.failed' ||
    (error instanceof SyntaxError && (bodyError?.status === 400 || bodyError?.statusCode === 400))
  ) {
    return fail(res, 400, '请求格式有误');
  }
  if (error instanceof AIError) {
    return fail(res, error.code === 'timeout' ? 504 : 502, error.message);
  }
  console.error(`[${req.method} ${req.path}]`, error);
  const message =
    error instanceof Error && error.message && !/SQLITE|stack|at .*\(/i.test(error.message)
      ? error.message
      : '服务器处理失败，请稍后重试';
  fail(res, 500, message);
});

app.listen(PORT, HOST, () => {
  console.log(`[api] http://${HOST}:${PORT}`);
  console.log(`[api] ai=${isRealAI() ? 'openai' : 'mock'} db=${dbFileSize()}B`);
});
