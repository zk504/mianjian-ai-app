import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const TOKEN_KEY = 'mianjian_token';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

function apiUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `${API_BASE}${url}`;
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export interface User {
  id: number;
  username: string;
  name: string;
  roles: string[];
}

export interface AppConfig {
  appName: string;
  maxFileMb: number;
  aiProvider: string;
  maxQuestions: number;
}

export interface Diagnosis {
  id: number;
  score: number;
  summary: string;
  strengths: string[];
  flaws: string[];
  suggestions: string[];
  keywords: string[];
  createdAt: string;
}

export interface Resume {
  id: number;
  fileName: string;
  fileSize: number;
  mimeType: string;
  targetRole: string;
  jdText: string;
  parseStatus: string;
  pageCount: number;
  createdAt: string;
  updatedAt: string;
  diagnosisScore: number | null;
  diagnosisId: number | null;
  resumeText?: string;
  latestDiagnosis?: Diagnosis | null;
  textLength?: number;
}

export interface Message {
  id: number;
  sessionId: number;
  role: 'user' | 'ai';
  content: string;
  createdAt: string;
}

export interface Report {
  id: number;
  sessionId: number;
  score: number;
  summary: string;
  dimensions: Array<{ name: string; score: number }>;
  highlights: string[];
  weaknesses: string[];
  suggestions: Array<{ question: string; advice: string }>;
  createdAt: string;
}

export interface Interview {
  id: number;
  resumeId: number | null;
  mode: 'tech' | 'hr';
  title: string;
  status: 'ongoing' | 'finished';
  startedAt: string;
  endedAt: string | null;
  lastActivityAt: string;
  elapsedMs?: number;
  activeSince?: string | null;
  paused?: boolean;
  resumeName: string | null;
  reportScore: number | null;
  messageCount: number | null;
  messages?: Message[];
  report?: Report | null;
  resume?: { id: number; fileName: string; targetRole: string } | null;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(apiUrl(url), { ...options, headers });
  if (response.status === 401 && token) {
    window.dispatchEvent(new Event('auth:unauthorized'));
  }
  if (!response.ok) {
    let message = `请求失败（${response.status}）`;
    try {
      const payload = (await response.json()) as { message?: string };
      if (payload.message) message = payload.message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const authApi = {
  login: (username: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (username: string, password: string, name: string) =>
    request<{ token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, name }),
    }),
  me: () => request<{ user: User; config: AppConfig }>('/api/auth/me'),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  updateProfile: (name: string) =>
    request<{ user: User }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
};

export interface Feedback {
  id: number;
  category: string;
  content: string;
  status: 'open' | 'read' | 'resolved';
  adminReply: string;
  createdAt: string;
  updatedAt: string;
  userName?: string;
  username?: string;
}

export const feedbackApi = {
  submit: (category: string, content: string) =>
    request<{ item: Feedback }>('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ category, content }),
    }),
  mine: () => request<{ items: Feedback[] }>('/api/feedback/mine'),
};

export const resumesApi = {
  list: () => request<{ items: Resume[] }>('/api/resumes'),
  get: (id: number) => request<{ item: Resume }>(`/api/resumes/${id}`),
  file: async (id: number): Promise<Blob> => {
    const token = getToken();
    const response = await fetch(apiUrl(`/api/resumes/${id}/file`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      let message = '简历预览失败';
      try {
        const payload = (await response.json()) as { message?: string };
        if (payload.message) message = payload.message;
      } catch {
        /* ignore */
      }
      throw new Error(message);
    }
    return response.blob();
  },
  manual: (payload: {
    resumeText: string;
    jdText: string;
    targetRole: string;
    fileName?: string;
  }) =>
    request<{ item: Resume }>('/api/resumes/manual', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (
    id: number,
    payload: { resumeText?: string; jdText?: string; targetRole?: string },
  ) =>
    request<{ item: Resume }>(`/api/resumes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  diagnose: (id: number) =>
    request<{ item: Diagnosis }>(`/api/resumes/${id}/diagnose`, {
      method: 'POST',
      body: '{}',
    }),
  remove: (id: number) => request<{ ok: boolean }>(`/api/resumes/${id}`, { method: 'DELETE' }),
  reparse: (id: number) =>
    request<{ item: Resume }>(`/api/resumes/${id}/reparse`, {
      method: 'POST',
      body: '{}',
    }),
  upload: (
    file: File,
    jdText: string,
    targetRole: string,
    onProgress: (percent: number) => void,
  ) =>
    new Promise<Resume>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', apiUrl('/api/resumes/upload'));
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const payload = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) resolve(payload.item as Resume);
          else reject(new Error(payload.message || `上传失败（${xhr.status}）`));
        } catch {
          reject(new Error('上传失败，请重试'));
        }
      };
      xhr.onerror = () => reject(new Error('网络中断，上传失败'));
      const form = new FormData();
      form.append('fileName', file.name);
      form.append('file', file);
      form.append('jdText', jdText);
      form.append('targetRole', targetRole);
      xhr.send(form);
    }),
};

export const interviewsApi = {
  list: (signal?: AbortSignal) =>
    request<{ items: Interview[] }>('/api/interviews', { signal }),
  get: (id: number) => request<{ item: Interview }>(`/api/interviews/${id}`),
  create: (resumeId: number, mode: 'tech' | 'hr') =>
    request<{ item: Interview }>('/api/interviews', {
      method: 'POST',
      body: JSON.stringify({ resumeId, mode }),
    }),
  remove: (id: number) =>
    request<{ ok: boolean }>(`/api/interviews/${id}`, { method: 'DELETE' }),
  pause: (id: number) =>
    request<{ ok: boolean; item: Interview }>(`/api/interviews/${id}/pause`, {
      method: 'POST',
      body: '{}',
    }),
  resume: (id: number) =>
    request<{ ok: boolean; item: Interview }>(`/api/interviews/${id}/resume`, {
      method: 'POST',
      body: '{}',
    }),
  end: (id: number) =>
    request<{ report: Report; session: Interview }>(`/api/interviews/${id}/end`, {
      method: 'POST',
      body: '{}',
    }),
};

export interface StreamHandlers {
  onStart?: (data: { sessionId: number }) => void;
  onDelta?: (text: string) => void;
  onDone?: (message: Message) => void;
  onError?: (error: { message: string; code: string; retryable: boolean }) => void;
}

export async function streamInterview(
  interviewId: number,
  path: 'opening' | 'messages' | 'retry',
  body: Record<string, unknown>,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const token = getToken();
  let response: Response;
  try {
    response = await fetch(apiUrl(`/api/interviews/${interviewId}/${path}`), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return;
    handlers.onError?.({ message: '网络连接中断，请检查网络后重试', code: 'network', retryable: true });
    return;
  }
  if (!response.ok) {
    let message = `请求失败（${response.status}）`;
    try {
      const payload = (await response.json()) as { message?: string };
      if (payload.message) message = payload.message;
    } catch {
      /* ignore */
    }
    handlers.onError?.({ message, code: 'http', retryable: true });
    return;
  }
  if (!response.body) {
    handlers.onError?.({ message: '未收到 AI 响应', code: 'empty', retryable: true });
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = block.match(/^event: (.*)$/m)?.[1];
        const dataLine = block.match(/^data: (.*)$/m)?.[1];
        if (!event || !dataLine) continue;
        let data: any;
        try {
          data = JSON.parse(dataLine);
        } catch {
          continue;
        }
        if (event === 'start') handlers.onStart?.(data);
        else if (event === 'delta') handlers.onDelta?.(String(data.text ?? ''));
        else if (event === 'done') handlers.onDone?.(data.message as Message);
        else if (event === 'error') handlers.onError?.(data);
      }
    }
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return;
    handlers.onError?.({ message: 'AI 回复中断，请重试', code: 'stream_error', retryable: true });
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('读取 PDF 失败'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function safeFileName(filename: string): string {
  const cleaned = filename.replace(/[\\/:*?"<>|]/g, '-').trim();
  return cleaned || '导出文件.pdf';
}

async function sharePdfOnNative(blob: Blob, filename: string): Promise<void> {
  const data = await blobToBase64(blob);
  const name = safeFileName(filename);
  const written = await Filesystem.writeFile({
    path: name,
    data,
    directory: Directory.Cache,
    recursive: true,
  });
  await Share.share({
    title: name,
    dialogTitle: '保存或分享 PDF',
    files: [written.uri],
  });
}

export async function downloadWithAuth(url: string, filename: string): Promise<void> {
  const token = getToken();
  const response = await fetch(apiUrl(url), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    let message = '下载失败';
    try {
      const payload = (await response.json()) as { message?: string };
      if (payload.message) message = payload.message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  if (Capacitor.isNativePlatform()) {
    await sharePdfOnNative(blob, filename);
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 延迟释放，避免部分浏览器在下载开始前就取消 blob URL
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export interface AdminStats {
  totals: {
    users: number;
    activeUsers: number;
    resumes: number;
    diagnoses: number;
    interviews: number;
    finished: number;
    messages: number;
    avgScore: number;
  };
  modes: Array<{ name: string; value: number }>;
  ai: { success: number; failure: number };
  daily: Array<{ day: string; n: number }>;
  diagnosisDaily: Array<{ day: string; n: number }>;
  recent: Array<{
    id: number;
    action: string;
    targetType: string;
    targetId: string;
    detail: string;
    createdAt: string;
  }>;
}

export interface AdminUser {
  id: number;
  username: string;
  name: string;
  email: string;
  status: string;
  createdAt: string;
  resumeCount: number;
  interviewCount: number;
  roles: string[];
}

export interface OperLog {
  id: number;
  username: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  ip: string;
  createdAt: string;
}

export interface SensitiveWord {
  id: number;
  word: string;
  category: string;
  enabled: number;
  createdAt: string;
}

export interface Settings {
  appName: string;
  maxFileMb: number;
  provider: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  streamIdleTimeoutMs: number;
  mockFailRate: number;
  maxQuestions: number;
  apiKeySet: boolean;
  apiKeyMasked: string;
}

export const adminApi = {
  stats: () => request<AdminStats>('/api/admin/stats'),
  users: (q = '') =>
    request<{ items: AdminUser[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`),
  setUserStatus: (id: number, status: 'active' | 'disabled') =>
    request<{ ok: boolean }>(`/api/admin/users/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  logs: (action = '') =>
    request<{ items: OperLog[]; actions: string[] }>(
      `/api/admin/logs?action=${encodeURIComponent(action)}`,
    ),
  feedback: (status = '') =>
    request<{ items: Feedback[] }>(
      `/api/admin/feedback${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),
  updateFeedback: (id: number, payload: { status?: string; adminReply?: string }) =>
    request<{ item: Feedback }>(`/api/admin/feedback/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  words: () => request<{ items: SensitiveWord[] }>('/api/admin/sensitive-words'),
  addWord: (word: string, category: string) =>
    request<{ id: number }>('/api/admin/sensitive-words', {
      method: 'POST',
      body: JSON.stringify({ word, category }),
    }),
  updateWord: (id: number, enabled: boolean, word?: string) =>
    request<{ ok: boolean }>(`/api/admin/sensitive-words/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled, ...(word !== undefined ? { word } : {}) }),
    }),
  deleteWord: (id: number) =>
    request<{ ok: boolean }>(`/api/admin/sensitive-words/${id}`, { method: 'DELETE' }),
  settings: () => request<{ settings: Settings }>('/api/admin/settings'),
  saveSettings: (payload: Record<string, unknown>) =>
    request<{ ok: boolean }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
};
