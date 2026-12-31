// Self-contained API smoke tests for 面见 AI.
// Starts its own server on a random local port with a throwaway data directory.
// Never touches server/data, server/uploads, production, or real AI keys.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(__dirname, '..');
const REQUIRE = createRequire(import.meta.url);
const { createTestPdf } = REQUIRE(path.resolve(SERVER_DIR, '..', 'scripts', 'make-test-pdf.cjs'));
const DOCX_FIXTURE = path.resolve(__dirname, 'fixtures', 'resume-test.docx');

const LONG_TEXT =
  '张同学，计算机科学与技术专业本科应届生。熟悉 Java、TypeScript、React 和 MySQL，' +
  '在实习期间参与开发校园招聘平台，负责简历模块与面试预约功能，使用 React 与 Express 完成。' +
  '项目中通过索引优化将查询耗时降低 40%，并编写单元测试覆盖核心流程。';

let pass = 0;
const failures = [];

function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL  ${name}${extra ? `  -> ${extra}` : ''}`);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const type = server.address();
      const port = typeof type === 'object' && type ? type.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base, child, getOutput, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error(`server exited early with code ${child.exitCode}\n${getOutput()}`);
    }
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`server did not become healthy in ${timeoutMs}ms\n${getOutput()}`);
}

async function main() {
  const port = await getFreePort();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mianjian-api-test-'));
  const dataDir = path.join(tmpRoot, 'data');
  const uploadDir = path.join(tmpRoot, 'uploads');
  const pdfPath = path.join(tmpRoot, 'resume-cn.pdf');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadDir, { recursive: true });
  await createTestPdf(pdfPath);

  const base = `http://127.0.0.1:${port}`;
  let serverOutput = '';
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: dataDir,
      UPLOAD_DIR: uploadDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => {
    serverOutput += chunk;
  });
  child.stderr.on('data', (chunk) => {
    serverOutput += chunk;
  });

  async function req(urlPath, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON response */
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  async function login(username, password) {
    return req('/api/auth/login', { method: 'POST', body: { username, password } });
  }

  try {
    await waitForHealth(base, child, () => serverOutput);

    // ---------- health / auth ----------
    let r = await req('/api/health');
    check('health 200 ok', r.status === 200 && r.json?.ok === true, r.text);

    r = await login('student1', 'wrong-password');
    check('wrong password -> 401', r.status === 401, String(r.status));

    r = await login('student1', 'Student@123');
    check('student login -> token', r.status === 200 && typeof r.json?.token === 'string', r.text);
    const student = r.json.token;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      r = await login('rate_limit_probe', 'wrong-password');
    }
    r = await login('rate_limit_probe', 'wrong-password');
    check('login rate limit -> 429', r.status === 429, String(r.status));

    r = await req('/api/auth/me', { token: student });
    check(
      'me returns student role + config',
      r.status === 200 &&
        r.json?.user?.roles?.includes('student') &&
        r.json?.config?.maxQuestions > 0,
      r.text,
    );

    r = await req('/api/auth/register', {
      method: 'POST',
      body: { username: 'student1', password: 'abcdef', name: '重复用户' },
    });
    check('duplicate register -> 409', r.status === 409, String(r.status));

    r = await req('/api/auth/register', {
      method: 'POST',
      body: { username: 'a b', password: 'abcdef', name: '非法' },
    });
    check('invalid username -> 400', r.status === 400, String(r.status));

    r = await req('/api/admin/stats', { token: student });
    check('student cannot read admin stats -> 403', r.status === 403, String(r.status));

    // ---------- resumes ----------
    r = await req('/api/resumes', { token: student });
    check('student resume list 200', r.status === 200 && Array.isArray(r.json?.items), r.text);

    r = await req('/api/resumes/manual', {
      method: 'POST',
      token: student,
      body: { resumeText: '太短', targetRole: '后端开发' },
    });
    check('manual resume <30 chars -> 400', r.status === 400, String(r.status));

    r = await req('/api/resumes/manual', {
      method: 'POST',
      token: student,
      body: {
        resumeText: LONG_TEXT,
        jdText: '需要熟悉 Java、Spring Boot、MySQL',
        targetRole: '后端开发工程师',
        fileName: '中文简历.pdf',
      },
    });
    check('manual resume create 201', r.status === 201 && r.json?.item?.id > 0, r.text);
    const resumeId = r.json?.item?.id;
    check(
      'Chinese fileName preserved',
      r.json?.item?.fileName === '中文简历.pdf',
      String(r.json?.item?.fileName),
    );

    r = await req('/api/resumes', { token: student });
    check('resume list contains new resume', r.json?.items?.some((x) => x.id === resumeId), r.text);

    // PDF upload + parse
    const uploadForm = new FormData();
    uploadForm.append(
      'file',
      new Blob([fs.readFileSync(pdfPath)], { type: 'application/pdf' }),
      'resume-cn.pdf',
    );
    uploadForm.append('targetRole', '后端开发工程师');
    uploadForm.append('jdText', '熟悉 Java、Spring Boot、MySQL');
    let uploadRes = await fetch(`${base}/api/resumes/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}` },
      body: uploadForm,
    });
    const uploadJson = await uploadRes.json();
    check(
      'PDF upload 201 + parsed Chinese text',
      uploadRes.status === 201 &&
        uploadJson?.item?.parseStatus === 'parsed' &&
        (uploadJson?.item?.resumeText?.length ?? 0) >= 30,
      JSON.stringify(uploadJson).slice(0, 300),
    );

    const docxForm = new FormData();
    docxForm.append(
      'file',
      new Blob([fs.readFileSync(DOCX_FIXTURE)], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      'resume-test.docx',
    );
    docxForm.append('targetRole', '后端开发工程师');
    uploadRes = await fetch(`${base}/api/resumes/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}` },
      body: docxForm,
    });
    const docxJson = await uploadRes.json();
    check(
      'DOCX upload 201 + parsed text',
      uploadRes.status === 201 &&
        docxJson?.item?.parseStatus === 'parsed' &&
        (docxJson?.item?.resumeText?.length ?? 0) >= 30,
      JSON.stringify(docxJson).slice(0, 300),
    );

    const badForm = new FormData();
    badForm.append('file', new Blob(['not a pdf'], { type: 'application/pdf' }), 'fake.pdf');
    uploadRes = await fetch(`${base}/api/resumes/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}` },
      body: badForm,
    });
    check('fake PDF upload -> 400', uploadRes.status === 400, String(uploadRes.status));

    const exeForm = new FormData();
    exeForm.append('file', new Blob(['MZ fake executable']), 'resume.exe');
    uploadRes = await fetch(`${base}/api/resumes/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}` },
      body: exeForm,
    });
    const exeBody = await uploadRes.text();
    check(
      'unsupported extension -> 400 with supported formats',
      uploadRes.status === 400 && exeBody.includes('PDF、DOC、DOCX、TXT、JPG、PNG'),
      `${uploadRes.status} ${exeBody}`,
    );

    const malformedJson = await fetch(`${base}/api/resumes/manual`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
      body: '{"resumeText":',
    });
    const malformedText = await malformedJson.text();
    check(
      'malformed JSON -> 400',
      malformedJson.status === 400 &&
        !malformedText.includes('Unexpected end of JSON input') &&
        malformedText.includes('请求格式有误'),
      `${malformedJson.status} ${malformedText}`,
    );

    const txtForm = new FormData();
    txtForm.append(
      'file',
      new Blob([LONG_TEXT], { type: 'text/plain' }),
      'resume-test.txt',
    );
    txtForm.append('targetRole', '后端开发工程师');
    uploadRes = await fetch(`${base}/api/resumes/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}` },
      body: txtForm,
    });
    const txtJson = await uploadRes.json();
    check(
      'TXT upload 201 + parsed text',
      uploadRes.status === 201 &&
        txtJson?.item?.parseStatus === 'parsed' &&
        (txtJson?.item?.resumeText?.length ?? 0) >= 30,
      JSON.stringify(txtJson).slice(0, 300),
    );
    if (txtJson?.item?.id) {
      const txtFile = await fetch(`${base}/api/resumes/${txtJson.item.id}/file`, {
        headers: { Authorization: `Bearer ${student}` },
      });
      const txtBody = await txtFile.text();
      check(
        'TXT preview 200 + editable text',
        txtFile.status === 200 &&
          (txtFile.headers.get('content-type') ?? '').includes('text/plain') &&
          txtBody.length >= 30,
        `${txtFile.status} ${txtFile.headers.get('content-type')}`,
      );
    }

    const pngForm = new FormData();
    pngForm.append(
      'file',
      new Blob(
        [Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')],
        { type: 'image/png' },
      ),
      'resume-test.png',
    );
    uploadRes = await fetch(`${base}/api/resumes/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}` },
      body: pngForm,
    });
    const pngJson = await uploadRes.json();
    check(
      'PNG upload 201 + previewable image',
      uploadRes.status === 201 &&
        pngJson?.item?.parseStatus === 'image' &&
        pngJson?.item?.mimeType === 'image/png',
      JSON.stringify(pngJson).slice(0, 300),
    );

    // cross-user isolation
    r = await login('student2', 'Student@123');
    const student2 = r.json?.token;
    r = await req(`/api/resumes/${resumeId}`, { token: student2 });
    check('other student cannot read resume -> 404', r.status === 404, String(r.status));

    r = await req(`/api/resumes/${resumeId}`, { token: student });
    check('owner can read resume detail', r.status === 200 && r.json?.item?.resumeText === LONG_TEXT, r.text);

    r = await req(`/api/resumes/${resumeId}/diagnose`, { method: 'POST', token: student, body: {} });
    check(
      'diagnose returns structured result',
      r.status === 200 &&
        typeof r.json?.item?.score === 'number' &&
        Array.isArray(r.json?.item?.strengths) &&
        Array.isArray(r.json?.item?.suggestions),
      r.text,
    );

    let pdf = await fetch(`${base}/api/resumes/${resumeId}/diagnosis.pdf`, {
      headers: { Authorization: `Bearer ${student}` },
    });
    const pdfBuf = Buffer.from(await pdf.arrayBuffer());
    check(
      'diagnosis PDF 200 + %PDF magic',
      pdf.status === 200 &&
        (pdf.headers.get('content-type') ?? '').includes('application/pdf') &&
        pdfBuf.subarray(0, 4).toString() === '%PDF',
      `${pdf.status} ${pdf.headers.get('content-type')}`,
    );
    const diagnosisDisposition = decodeURIComponent(
      pdf.headers.get('content-disposition') ?? '',
    );
    check(
      'diagnosis filename includes resume name and unique suffix',
      /简历诊断-中文简历-\d+-\d{6}-\d{6}\.pdf/.test(diagnosisDisposition),
      diagnosisDisposition,
    );

    // ---------- interviews ----------
    r = await req('/api/interviews', {
      method: 'POST',
      token: student,
      body: { resumeId, mode: 'bad-mode' },
    });
    check('invalid interview mode -> 400', r.status === 400, String(r.status));

    r = await req('/api/interviews', {
      method: 'POST',
      token: student,
      body: { resumeId, mode: 'tech' },
    });
    check('create tech interview 201', r.status === 201 && r.json?.item?.id > 0, r.text);
    const interviewId = r.json?.item?.id;

    r = await req(`/api/interviews/${interviewId}/messages`, {
      method: 'POST',
      token: student,
      body: { content: '未开场就发送的回答' },
    });
    check(
      'message before opening -> 409',
      r.status === 409 && r.text.includes('请先开始面试'),
      `${r.status} ${r.text}`,
    );

    r = await fetch(`${base}/api/interviews/${interviewId}/opening`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const openingText = await r.text();
    check(
      'opening SSE start/delta/done',
      r.status === 200 &&
        openingText.includes('event: start') &&
        openingText.includes('event: delta') &&
        openingText.includes('event: done'),
      openingText.slice(0, 300),
    );

    r = await req(`/api/interviews/${interviewId}/opening`, {
      method: 'POST',
      token: student,
      body: {},
    });
    check('second opening -> 409', r.status === 409, String(r.status));

    r = await req(`/api/interviews/${interviewId}/pause`, {
      method: 'POST',
      token: student,
      body: {},
    });
    const pausedElapsed = Number(r.json?.item?.elapsedMs ?? -1);
    check(
      'pause interview stops timer',
      r.status === 200 && r.json?.item?.paused === true && pausedElapsed >= 0,
      r.text,
    );
    await new Promise((resolve) => setTimeout(resolve, 350));
    r = await req(`/api/interviews/${interviewId}`, { token: student });
    check(
      'paused elapsed time does not increase',
      r.status === 200 && Number(r.json?.item?.elapsedMs ?? -1) === pausedElapsed,
      r.text,
    );
    r = await req(`/api/interviews/${interviewId}/resume`, {
      method: 'POST',
      token: student,
      body: {},
    });
    check(
      'resume interview restarts timer',
      r.status === 200 && r.json?.item?.paused === false,
      r.text,
    );

    const concurrent = await Promise.all([
      fetch(`${base}/api/interviews/${interviewId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '并发消息 A' }),
      }),
      fetch(`${base}/api/interviews/${interviewId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '并发消息 B' }),
      }),
    ]);
    const concurrentText = await Promise.all(concurrent.map((item) => item.text()));
    const concurrentStatuses = concurrent.map((item) => item.status).sort();
    check(
      'concurrent messages -> one 200 and one 409',
      concurrentStatuses[0] === 200 && concurrentStatuses[1] === 409,
      `${concurrent.map((item) => item.status).join(',')} ${concurrentText.join(' | ').slice(0, 300)}`,
    );
    r = await req(`/api/interviews/${interviewId}/messages`, {
      method: 'POST',
      token: student,
      body: { content: '' },
    });
    check('empty message -> 400', r.status === 400, String(r.status));

    r = await fetch(`${base}/api/interviews/${interviewId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '我在实习中负责简历模块，使用 React 和 Express，优化后查询耗时降低 40%。',
      }),
    });
    const msgText = await r.text();
    check(
      'answer SSE reaches done',
      r.status === 200 && msgText.includes('event: done') && !msgText.includes('event: error'),
      msgText.slice(0, 300),
    );

    r = await req(`/api/interviews/${interviewId}/end`, {
      method: 'POST',
      token: student,
      body: {},
    });
    check(
      'end interview returns report with score',
      r.status === 200 && typeof r.json?.report?.score === 'number',
      r.text,
    );

    r = await req(`/api/interviews/${interviewId}`, { token: student });
    check(
      'interview detail contains messages + report',
      r.status === 200 && r.json?.item?.report && r.json?.item?.messages?.length >= 2,
      r.text,
    );

    pdf = await fetch(`${base}/api/interviews/${interviewId}/report.pdf`, {
      headers: { Authorization: `Bearer ${student}` },
    });
    const reportPdf = Buffer.from(await pdf.arrayBuffer());
    check(
      'report PDF 200 + %PDF magic',
      pdf.status === 200 &&
        (pdf.headers.get('content-type') ?? '').includes('application/pdf') &&
        reportPdf.subarray(0, 4).toString() === '%PDF',
      `${pdf.status} ${pdf.headers.get('content-type')}`,
    );

    r = await req(`/api/interviews/${interviewId}/messages`, {
      method: 'POST',
      token: student,
      body: { content: '结束后还能发消息吗？' },
    });
    check('message after end -> 400', r.status === 400, String(r.status));

    r = await req(`/api/interviews/${interviewId}`, { token: student2 });
    check('other student cannot read interview -> 404', r.status === 404, String(r.status));

    // ---------- admin / roles ----------
    r = await login('operator', 'Operator@123');
    const operator = r.json?.token;
    check('operator login', r.status === 200 && !!operator, r.text);

    r = await req('/api/admin/stats', { token: operator });
    check('operator can read admin stats', r.status === 200, r.text);

    r = await req('/api/resumes', { token: operator });
    check('operator cannot read student resumes -> 403', r.status === 403, String(r.status));

    r = await login('superadmin', 'Super@123');
    const superadmin = r.json?.token;
    check('superadmin login', r.status === 200 && !!superadmin, r.text);

    r = await req('/api/admin/settings', { token: superadmin });
    check(
      'settings never returns raw apiKey',
      r.status === 200 &&
        !('apiKey' in (r.json?.settings ?? {})) &&
        'apiKeyMasked' in r.json.settings,
      r.text,
    );

    r = await req('/api/admin/settings', {
      method: 'PUT',
      token: superadmin,
      body: {
        appName: '面见 AI',
        maxFileMb: 0,
        provider: 'mock',
        baseUrl: '',
        model: 'gpt-4o-mini',
        timeoutMs: 30000,
        mockFailRate: 0,
        maxQuestions: 10,
      },
    });
    check('invalid settings -> 400', r.status === 400, String(r.status));

    const baseSettings = {
      appName: '面见 AI',
      maxFileMb: 10,
      provider: 'mock',
      baseUrl: '',
      model: 'gpt-4o-mini',
      timeoutMs: 30000,
      streamIdleTimeoutMs: 6000,
      mockFailRate: 0,
      maxQuestions: 1,
    };
    r = await req('/api/admin/settings', {
      method: 'PUT',
      token: superadmin,
      body: { ...baseSettings, maxQuestions: 0 },
    });
    check('maxQuestions out of range -> 400', r.status === 400, String(r.status));

    r = await req('/api/admin/settings', {
      method: 'PUT',
      token: superadmin,
      body: { ...baseSettings, streamIdleTimeoutMs: 500 },
    });
    check('stream idle timeout out of range -> 400', r.status === 400, String(r.status));

    r = await req('/api/admin/settings', {
      method: 'PUT',
      token: superadmin,
      body: baseSettings,
    });
    check('valid settings save -> 200', r.status === 200, r.text);

    r = await req('/api/admin/settings', { token: superadmin });
    check(
      'settings expose maxQuestions + streamIdleTimeoutMs',
      r.status === 200 &&
        r.json?.settings?.maxQuestions === 1 &&
        r.json?.settings?.streamIdleTimeoutMs === 6000,
      r.text,
    );

    // maxQuestions enforcement: with limit 1, the second answer must be rejected.
    r = await req('/api/interviews', {
      method: 'POST',
      token: student,
      body: { resumeId, mode: 'hr' },
    });
    const limitedInterviewId = r.json?.item?.id;
    check('create limited interview 201', r.status === 201 && limitedInterviewId > 0, r.text);
    await fetch(`${base}/api/interviews/${limitedInterviewId}/opening`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
      body: '{}',
    }).then((res) => res.text());
    let limitedRes = await fetch(`${base}/api/interviews/${limitedInterviewId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '第一轮回答：我负责校园招聘平台的简历模块开发。' }),
    });
    await limitedRes.text();
    check('first answer within limit -> 200', limitedRes.status === 200, String(limitedRes.status));
    r = await req(`/api/interviews/${limitedInterviewId}/messages`, {
      method: 'POST',
      token: student,
      body: { content: '第二轮回答：超过上限应被拒绝。' },
    });
    check(
      'answer beyond maxQuestions -> 400 with limit message',
      r.status === 400 && String(r.json?.message ?? '').includes('上限'),
      `${r.status} ${r.text}`,
    );

    r = await req('/api/admin/settings', {
      method: 'PUT',
      token: superadmin,
      body: { ...baseSettings, streamIdleTimeoutMs: 5000, maxQuestions: 10 },
    });
    check('restore default settings', r.status === 200, r.text);

    r = await req('/api/admin/logs', { token: superadmin });
    check('admin logs readable', r.status === 200, r.text);

    // sensitive words CRUD
    r = await req('/api/admin/sensitive-words', {
      method: 'POST',
      token: operator,
      body: { word: '测试敏感词', category: '自动化' },
    });
    check('add sensitive word', r.status === 201 && r.json?.id > 0, r.text);
    const wordId = r.json?.id;
    r = await req('/api/admin/sensitive-words', { token: operator });
    check('list sensitive words', r.status === 200 && r.json?.items?.some((x) => x.id === wordId), r.text);
    r = await req(`/api/admin/sensitive-words/${wordId}`, { method: 'DELETE', token: operator });
    check('delete sensitive word', r.status === 200, r.text);

    // disabled account
    r = await req('/api/admin/users?q=student2', { token: operator });
    const student2Row = r.json?.items?.find((x) => x.username === 'student2');
    if (student2Row) {
      r = await req(`/api/admin/users/${student2Row.id}/status`, {
        method: 'PATCH',
        token: operator,
        body: { status: 'disabled' },
      });
      check('disable student2', r.status === 200, r.text);
      r = await login('student2', 'Student@123');
      check('disabled account login -> 403', r.status === 403, String(r.status));
      r = await req('/api/auth/me', { token: student2 });
      check('disabled account old token rejected', r.status === 401 || r.status === 403, String(r.status));
      r = await req(`/api/admin/users/${student2Row.id}/status`, {
        method: 'PATCH',
        token: operator,
        body: { status: 'active' },
      });
      check('re-enable student2', r.status === 200, r.text);
    } else {
      check('find student2 for disable test', false, r.text);
    }

    // account profile + password
    r = await req('/api/auth/register', {
      method: 'POST',
      body: { username: 'account_test', password: 'OldPass123', name: '账户测试' },
    });
    const accountToken = r.json?.token;
    check('account test register', r.status === 201 && Boolean(accountToken), r.text);

    r = await req('/api/auth/profile', {
      method: 'PATCH',
      token: accountToken,
      body: { name: '新昵称' },
    });
    check('profile name update', r.status === 200 && r.json?.user?.name === '新昵称', r.text);

    r = await req('/api/auth/password', {
      method: 'POST',
      token: accountToken,
      body: { currentPassword: 'wrong', newPassword: 'NewPass123' },
    });
    check('password change rejects wrong current password', r.status === 400, r.text);

    r = await req('/api/auth/password', {
      method: 'POST',
      token: accountToken,
      body: { currentPassword: 'OldPass123', newPassword: 'NewPass123' },
    });
    check('password change 200', r.status === 200, r.text);

    r = await req('/api/auth/me', { token: accountToken });
    check('old session invalid after password change', r.status === 401, String(r.status));

    r = await login('account_test', 'OldPass123');
    check('old password rejected after change', r.status === 401, String(r.status));

    r = await login('account_test', 'NewPass123');
    check('new password login 200', r.status === 200 && Boolean(r.json?.token), r.text);

    // student feedback -> admin messages
    r = await req('/api/feedback', {
      method: 'POST',
      token: student,
      body: { category: '建议', content: '希望增加面试复盘导出功能。' },
    });
    const feedbackId = r.json?.item?.id;
    check(
      'student feedback create 201',
      r.status === 201 && feedbackId > 0 && r.json?.item?.status === 'open',
      r.text,
    );

    r = await req('/api/feedback', {
      method: 'POST',
      token: student,
      body: { content: '太短' },
    });
    check('feedback shorter than 5 chars -> 400', r.status === 400, r.text);

    r = await req('/api/admin/feedback', { token: operator });
    check(
      'admin feedback list includes student message',
      r.status === 200 &&
        r.json?.items?.some(
          (item) => item.id === feedbackId && item.userName && item.username === 'student1',
        ),
      r.text,
    );

    r = await req(`/api/admin/feedback/${feedbackId}`, {
      method: 'PATCH',
      token: operator,
      body: { status: 'read' },
    });
    check('admin mark feedback read', r.status === 200 && r.json?.item?.status === 'read', r.text);

    r = await req(`/api/admin/feedback/${feedbackId}`, {
      method: 'PATCH',
      token: operator,
      body: { status: 'resolved', adminReply: '已收到建议，后续会安排。' },
    });
    check(
      'admin reply feedback',
      r.status === 200 &&
        r.json?.item?.status === 'resolved' &&
        r.json?.item?.adminReply.includes('已收到建议'),
      r.text,
    );

    r = await req('/api/feedback/mine', { token: student });
    check(
      'student sees admin reply',
      r.status === 200 &&
        r.json?.items?.some(
          (item) =>
            item.id === feedbackId &&
            item.status === 'resolved' &&
            item.adminReply.includes('已收到建议'),
        ),
      r.text,
    );

    r = await req('/api/admin/feedback', { token: student });
    check('student cannot read admin feedback', r.status === 403, r.text);

    console.log(`\n${pass} passed, ${failures.length} failed`);
    if (failures.length) {
      console.log('Failed:', failures.join(' | '));
      console.error('--- server output (tail) ---\n' + serverOutput.slice(-2000));
      process.exitCode = 1;
    }
  } finally {
    child.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
