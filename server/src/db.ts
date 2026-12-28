import { DatabaseSync } from 'node:sqlite';
import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(SERVER_ROOT, 'data');
export const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(SERVER_ROOT, 'uploads');
export const CLIENT_DIST = path.resolve(SERVER_ROOT, '../client/dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'mianjian.sqlite'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS sys_role (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sys_user (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sys_user_role (
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    role_id INTEGER NOT NULL REFERENCES sys_role(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
  );

  CREATE TABLE IF NOT EXISTS sys_session (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS resume_info (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    file_path TEXT DEFAULT '',
    file_size INTEGER NOT NULL DEFAULT 0,
    mime_type TEXT DEFAULT 'application/pdf',
    resume_text TEXT NOT NULL DEFAULT '',
    jd_text TEXT NOT NULL DEFAULT '',
    target_role TEXT NOT NULL DEFAULT '',
    parse_status TEXT NOT NULL DEFAULT 'parsed',
    page_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS resume_diagnose_report (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resume_id INTEGER NOT NULL REFERENCES resume_info(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    score INTEGER NOT NULL,
    summary TEXT NOT NULL,
    strengths TEXT NOT NULL,
    flaws TEXT NOT NULL,
    suggestions TEXT NOT NULL,
    keywords TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS interview_session (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    resume_id INTEGER REFERENCES resume_info(id) ON DELETE SET NULL,
    mode TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ongoing',
    started_at TEXT NOT NULL,
    ended_at TEXT,
    last_activity_at TEXT NOT NULL,
    elapsed_ms INTEGER NOT NULL DEFAULT 0,
    active_since TEXT
  );

  CREATE TABLE IF NOT EXISTS interview_message (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES interview_session(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS interview_report (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL UNIQUE REFERENCES interview_session(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    score INTEGER NOT NULL,
    dimensions TEXT NOT NULL,
    highlights TEXT NOT NULL,
    weaknesses TEXT NOT NULL,
    suggestions TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sys_sensitive_word (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT '通用',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sys_oper_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sys_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT '建议',
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    admin_reply TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);
  CREATE INDEX IF NOT EXISTS idx_resume_user ON resume_info(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_diag_user ON resume_diagnose_report(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_session_user ON interview_session(user_id, started_at DESC);
  CREATE INDEX IF NOT EXISTS idx_message_session ON interview_message(session_id, id);
  CREATE INDEX IF NOT EXISTS idx_log_created ON sys_oper_log(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_log_action ON sys_oper_log(action);
`);

function ensureColumn(table: string, column: string, definition: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (columns.some((item) => item.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

const addedElapsedMs = ensureColumn('interview_session', 'elapsed_ms', 'INTEGER NOT NULL DEFAULT 0');
const addedActiveSince = ensureColumn('interview_session', 'active_since', 'TEXT');
if (addedElapsedMs) {
  db.exec(
    `UPDATE interview_session
     SET elapsed_ms = CAST(MAX(0, (julianday(ended_at) - julianday(started_at)) * 86400000) AS INTEGER)
     WHERE status = 'finished' AND ended_at IS NOT NULL AND elapsed_ms = 0`,
  );
}
if (addedActiveSince) {
  db.exec(
    "UPDATE interview_session SET active_since = started_at WHERE status = 'ongoing' AND active_since IS NULL",
  );
}

export function now(): string {
  return new Date().toISOString();
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface SessionUser {
  id: number;
  username: string;
  name: string;
  status: string;
  roles: string[];
}

export function rolesForUser(userId: number): string[] {
  return (
    db
      .prepare(
        `SELECT r.code FROM sys_role r
         JOIN sys_user_role ur ON ur.role_id = r.id
         WHERE ur.user_id = ? ORDER BY r.id`,
      )
      .all(userId) as Array<{ code: string }>
  ).map((row) => row.code);
}

export function findUserById(id: number): SessionUser | undefined {
  const user = db
    .prepare('SELECT id, username, name, status FROM sys_user WHERE id = ?')
    .get(id) as Omit<SessionUser, 'roles'> | undefined;
  if (!user) return undefined;
  return { ...user, roles: rolesForUser(user.id) };
}

export function findUserByUsername(username: string) {
  return db
    .prepare('SELECT * FROM sys_user WHERE username = ?')
    .get(username) as
    | {
        id: number;
        username: string;
        password_hash: string;
        name: string;
        email: string;
        status: string;
        created_at: string;
      }
    | undefined;
}

export function issueSession(userId: number): string {
  const token = randomBytes(32).toString('hex');
  const created = now();
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sys_session (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(token, userId, expires, created);
  return token;
}

export function userFromToken(token: string): SessionUser | undefined {
  const session = db
    .prepare('SELECT user_id, expires_at FROM sys_session WHERE token = ?')
    .get(token) as { user_id: number; expires_at: string } | undefined;
  if (!session) return undefined;
  if (session.expires_at <= now()) {
    db.prepare('DELETE FROM sys_session WHERE token = ?').run(token);
    return undefined;
  }
  const user = findUserById(session.user_id);
  if (!user || user.status !== 'active') return undefined;
  return user;
}

export function revokeSession(token: string): void {
  db.prepare('DELETE FROM sys_session WHERE token = ?').run(token);
}

export function getConfig(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM sys_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? fallback;
}

export function getConfigNumber(key: string, fallback: number): number {
  const value = Number(getConfig(key, String(fallback)));
  return Number.isFinite(value) ? value : fallback;
}

export function setConfig(key: string, value: string): void {
  db.prepare(
    `INSERT INTO sys_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now());
}

export function logOperation(input: {
  userId?: number | null;
  username?: string;
  action: string;
  targetType?: string;
  targetId?: string | number;
  detail?: string;
  ip?: string;
}): void {
  db.prepare(
    `INSERT INTO sys_oper_log
      (user_id, username, action, target_type, target_id, detail, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.userId ?? null,
    input.username ?? 'system',
    input.action,
    input.targetType ?? '',
    String(input.targetId ?? ''),
    input.detail ?? '',
    input.ip ?? '',
    now(),
  );
}

export function activeSensitiveWords(): string[] {
  return (
    db
      .prepare('SELECT word FROM sys_sensitive_word WHERE enabled = 1 ORDER BY id')
      .all() as Array<{ word: string }>
  ).map((row) => row.word);
}

export function containsSensitiveWord(text: string): string | undefined {
  const normalized = text.replace(/\s+/g, '');
  return activeSensitiveWords().find(
    (word) => normalized.includes(word.replace(/\s+/g, '')),
  );
}

export function repairFileName(name: string): string {
  const raw = String(name ?? '').trim();
  if (!raw) return 'resume.pdf';
  // Browsers send multipart filenames as UTF-8; multer/busboy may expose them
  // as latin-1 strings. Only repair strings that are clearly mojibake.
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;
  const cp1252: Record<string, number> = {
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
    'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
    '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96,
    '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c,
    'ž': 0x9e, 'Ÿ': 0x9f,
  };
  try {
    const bytes: number[] = [];
    for (const char of raw) {
      const code = char.codePointAt(0) ?? 0;
      if (cp1252[char] !== undefined) bytes.push(cp1252[char]);
      else if (code <= 0xff) bytes.push(code);
      else return raw;
    }
    const decoded = Buffer.from(bytes).toString('utf8');
    if (decoded.includes('\uFFFD')) return raw;
    if (/[\u4e00-\u9fff]/.test(decoded)) return decoded;
  } catch {
    /* keep original */
  }
  return raw;
}

export function publicFileName(name: string): string {
  const clean = repairFileName(name).replace(/[\\/:*?"<>|]/g, '_').trim();
  return clean || 'resume.pdf';
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function seedDatabase(): void {
  const count = db.prepare('SELECT COUNT(*) AS n FROM sys_user').get() as { n: number };
  if (count.n === 0) {
    const roles = [
      ['student', '学生'],
      ['operator', '运营管理员'],
      ['superadmin', '超级管理员'],
    ] as const;
    for (const [code, name] of roles) {
      db.prepare('INSERT OR IGNORE INTO sys_role (code, name) VALUES (?, ?)').run(code, name);
    }
    const roleIds = Object.fromEntries(
      (db.prepare('SELECT id, code FROM sys_role').all() as Array<{
        id: number;
        code: string;
      }>).map((row) => [row.code, row.id]),
    );
    const users = [
      ['student1', 'Student@123', '张晨', 'zhangchen@example.edu', 'student'],
      ['student2', 'Student@123', '林夏', 'linxia@example.edu', 'student'],
      ['operator', 'Operator@123', '周运营', 'ops@example.edu', 'operator'],
      ['superadmin', 'Super@123', '陈超管', 'admin@example.edu', 'superadmin'],
    ] as const;
    for (const [username, password, name, email, role] of users) {
      const result = db
        .prepare(
          `INSERT INTO sys_user (username, password_hash, name, email, status, created_at)
           VALUES (?, ?, ?, ?, 'active', ?)`,
        )
        .run(username, hashPassword(password), name, email, now());
      db.prepare('INSERT INTO sys_user_role (user_id, role_id) VALUES (?, ?)').run(
        Number(result.lastInsertRowid),
        roleIds[role],
      );
    }
  }

  const configs: Array<[string, string]> = [
    ['app.name', '面见 AI'],
    ['file.max_mb', '10'],
    ['ai.provider', 'mock'],
    ['ai.base_url', 'https://api.openai.com/v1'],
    ['ai.api_key', ''],
    ['ai.model', 'gpt-4o-mini'],
    ['ai.timeout_ms', '60000'],
    ['ai.stream_idle_timeout_ms', '5000'],
    ['ai.mock_fail_rate', '0'],
    ['interview.max_questions', '10'],
  ];
  for (const [key, value] of configs) {
    db.prepare(
      'INSERT OR IGNORE INTO sys_config (key, value, updated_at) VALUES (?, ?, ?)',
    ).run(key, value, now());
  }
  // Migrate the previous 12s default to the 5s test/user-facing default.
  db.prepare(
    "UPDATE sys_config SET value = '5000', updated_at = ? WHERE key = 'ai.stream_idle_timeout_ms' AND value = '12000'",
  ).run(now());
  // Reports with long interview history can take close to 30s; give them headroom.
  db.prepare(
    "UPDATE sys_config SET value = '60000', updated_at = ? WHERE key = 'ai.timeout_ms' AND value = '30000'",
  ).run(now());

  const wordCount = db.prepare('SELECT COUNT(*) AS n FROM sys_sensitive_word').get() as {
    n: number;
  };
  if (wordCount.n === 0) {
    const words = [
      ['作弊', '学术诚信'],
      ['代考', '学术诚信'],
      ['泄题', '学术诚信'],
      ['辱骂', '不当表达'],
      ['色情', '不当内容'],
      ['暴力', '不当内容'],
      ['毒品', '违法内容'],
    ];
    for (const [word, category] of words) {
      db.prepare(
        'INSERT OR IGNORE INTO sys_sensitive_word (word, category, enabled, created_at) VALUES (?, ?, 1, ?)',
      ).run(word, category, now());
    }
  }

  // Repair rows uploaded before multipart filename normalization was added.
  const resumeNames = db.prepare('SELECT id, file_name FROM resume_info').all() as Array<{
    id: number;
    file_name: string;
  }>;
  for (const row of resumeNames) {
    const fixed = publicFileName(row.file_name);
    if (fixed !== row.file_name) {
      db.prepare('UPDATE resume_info SET file_name = ? WHERE id = ?').run(fixed, row.id);
    }
  }

  db.prepare('DELETE FROM sys_session WHERE expires_at <= ?').run(now());
}

seedDatabase();

export function dbFileSize(): number {
  try {
    return fs.statSync(path.join(DATA_DIR, 'mianjian.sqlite')).size;
  } catch {
    return 0;
  }
}

export function newRequestId(): string {
  return randomUUID();
}
