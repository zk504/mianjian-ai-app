const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { createTestPdf } = require('../../scripts/make-test-pdf.cjs');

const OUT = path.join(__dirname, '..', 'test-results', 'artifacts');
const PDF = path.join(OUT, 'resume-cn.pdf');
const SHOTS = path.join(OUT, 'screenshots');

const LONG_TEXT =
  '张同学，计算机科学与技术专业本科应届生。熟悉 Java、TypeScript、React 和 MySQL，' +
  '在实习期间参与开发校园招聘平台，负责简历模块与面试预约功能，使用 React 与 Express 完成。' +
  '项目中通过索引优化将查询耗时降低 40%，并编写单元测试覆盖核心流程。';

test.beforeAll(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await createTestPdf(PDF);
});

async function login(page, username, password) {
  await page.goto('/login');
  const form = page.locator('form.login-form');
  await form.getByLabel('用户名').fill(username);
  await form.getByLabel('密码').fill(password);
  await form.locator('button[type=submit]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 20000 });
}

async function logout(page) {
  const adminPath = new URL(page.url()).pathname.startsWith('/admin');
  await page.goto(adminPath ? '/admin/account' : '/app/account');
  await page.locator('.account-menu-item.danger').click();
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await page.waitForURL('**/login', { timeout: 15000 });
}

async function savePdf(page, buttonName, prefix) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.getByRole('button', { name: buttonName }).click(),
  ]);
  const downloaded = await download.path();
  const buf = fs.readFileSync(downloaded);
  expect(buf.subarray(0, 4).toString(), 'PDF 文件头').toBe('%PDF');
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  fs.mkdirSync(OUT, { recursive: true });
  const saved = path.join(OUT, `${prefix}-${Date.now()}.pdf`);
  fs.copyFileSync(downloaded, saved);
  return { saved, suggested: download.suggestedFilename() };
}

test('学生端：上传→解析→诊断→PDF→面试→报告→历史', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await login(page, 'student1', 'Student@123');
  await expect(page).toHaveURL(/\/app\/home/);
  await page.screenshot({ path: path.join(SHOTS, '01-student-home.png'), fullPage: true });

  await page.getByRole('link', { name: '简历诊断' }).click();
  await expect(page.getByRole('heading', { name: '简历诊断' })).toBeVisible();

  await page.getByRole('button', { name: '提交简历' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('PDF', { exact: true })).toBeVisible();
  await expect(dialog.getByText('JPG / PNG', { exact: true })).toBeVisible();
  await dialog.locator('input[type=file]').setInputFiles(PDF);
  await dialog.getByLabel('目标岗位').fill('后端开发工程师');
  await dialog.getByLabel('岗位 JD').fill('熟悉 Java、Spring Boot、MySQL，有项目经验。');
  await dialog.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.locator('.toast').last()).toContainText(/上传成功|未提取到文本/, {
    timeout: 30000,
  });
  await expect(page.locator('.resume-list-item', { hasText: 'resume-cn.pdf' }).first()).toBeVisible();
  await page.getByRole('button', { name: '预览', exact: true }).click();
  await expect(page.getByRole('dialog').locator('.resume-preview-frame')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click();

  // 如果 PDF 没解析出文本，走手动补充路径
  const inline = page.locator('.inline-edit');
  if (await inline.isVisible().catch(() => false)) {
    await inline.locator('textarea').fill(LONG_TEXT);
    await page.getByRole('button', { name: '保存文本' }).click();
    await expect(inline).toBeHidden({ timeout: 30000 });
  }
  await expect(page.locator('pre.resume-text').first()).not.toHaveText('暂无文本');

  const startDiag = page.getByRole('button', { name: '开始诊断' });
  if (await startDiag.isVisible().catch(() => false)) await startDiag.click();
  else await page.getByRole('button', { name: '重新诊断' }).click();
  await expect(page.getByText('岗位匹配度', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.toast').last()).toContainText('诊断完成', { timeout: 30000 });
  await page.screenshot({ path: path.join(SHOTS, '02-diagnosis.png'), fullPage: true });

  const diagnosisPdf = await savePdf(page, '导出 PDF', 'diagnosis');
  console.log('诊断 PDF:', diagnosisPdf.suggested, '->', diagnosisPdf.saved);
  expect(diagnosisPdf.suggested).toMatch(/^简历诊断-resume-cn-\d+-\d{6}-\d{6}\.pdf$/);
  expect(diagnosisPdf.suggested.length).toBeLessThan(48);

  await page.getByRole('link', { name: '模拟面试' }).click();
  await expect(page.getByRole('heading', { name: '新建模拟面试' })).toBeVisible();
  const resumeOption = page.locator('.select-item', { hasText: 'resume-cn.pdf' });
  if (await resumeOption.count()) await resumeOption.first().click();
  await page.getByRole('button', { name: '开始面试' }).click();
  await page.waitForURL(/\/app\/interview\/\d+/, { timeout: 20000 });

  await expect(page.locator('.coach-thought p').first()).toContainText(
    /[一-龥A-Za-z]/,
    { timeout: 30000 },
  );
  await expect(page.locator('.message-avatar')).toHaveCount(0);
  await expect(page.locator('.composer-input')).toBeEnabled({ timeout: 30000 });
  await expect(page.getByText('面试已开始')).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, '03-interview.png'), fullPage: true });

  await page.getByRole('button', { name: '暂停面试' }).click();
  await expect(page.getByRole('button', { name: '继续面试' })).toBeVisible();
  await expect(page.getByText('面试已暂停，计时已停止')).toBeVisible();
  await expect(page.getByRole('button', { name: '退出', exact: true })).toBeVisible();
  const pausedTimer = await page.locator('.chat-timer').innerText();
  await page.waitForTimeout(1500);
  expect(await page.locator('.chat-timer').innerText()).toBe(pausedTimer);
  await page.getByRole('button', { name: '继续面试' }).click();
  await expect(page.getByRole('button', { name: '暂停面试' })).toBeVisible();

  await page.locator('.composer-input').fill(
    '我在实习中负责简历模块，使用 React 和 Express，优化后查询耗时降低 40%。',
  );
  await page.getByRole('button', { name: '发送' }).click();
  await expect(page.locator('.chat-text.is-user')).toHaveCount(1, { timeout: 30000 });
  await expect(page.locator('.chat-text.is-ai')).toHaveCount(1, { timeout: 30000 });
  await expect(page.locator('.composer-input')).toBeEnabled({ timeout: 30000 });

  await page.getByRole('button', { name: '结束面试' }).click();
  const endDialog = page.getByRole('dialog');
  await expect(endDialog).toBeVisible();
  await endDialog.getByRole('button', { name: '结束并生成报告' }).click();
  await page.waitForURL(/\/app\/report\/\d+/, { timeout: 60000 });
  await expect(page.getByRole('heading', { name: '面试复盘' })).toBeVisible();
  await expect(page.getByText('综合得分', { exact: true })).toBeVisible();
  await expect(page.getByText('能力维度')).toBeVisible();
  await expect(page.getByText('逐轮改进')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, '04-report.png'), fullPage: true });

  const reportPdf = await savePdf(page, '导出 PDF', 'report');
  console.log('复盘 PDF:', reportPdf.suggested, '->', reportPdf.saved);

  await page.getByRole('link', { name: '个人账户' }).first().click();
  await expect(page.getByRole('heading', { name: '个人账户' })).toBeVisible();
  await page.getByRole('link', { name: /历史记录/ }).click();
  await expect(page.getByRole('heading', { name: '历史记录' })).toBeVisible();
  await expect(page.getByText('已完成').first()).toBeVisible();
  await expect(page.getByRole('button', { name: '查看报告' }).first()).toBeVisible();
  await page.getByRole('button', { name: /^已完成/ }).click();
  await page.screenshot({ path: path.join(SHOTS, '05-history.png'), fullPage: true });

  expect(pageErrors, '页面未捕获异常').toEqual([]);
});

test('后台：运营权限、用户、日志、敏感词、超管设置', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await login(page, 'operator', 'Operator@123');
  await expect(page).toHaveURL(/\/admin\/home/);
  await expect(page.getByRole('heading', { name: '数据概览' })).toBeVisible();
  await expect(page.getByRole('link', { name: '系统设置' })).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOTS, '06-admin-home.png'), fullPage: true });

  await page.getByRole('link', { name: '用户管理' }).click();
  await expect(page.getByRole('heading', { name: '用户管理' })).toBeVisible();
  await page.getByPlaceholder('用户名或姓名').fill('student1');
  await page.getByRole('button', { name: '搜索' }).click();
  await expect(page.locator('table')).toContainText('student1');

  await page.getByRole('link', { name: '系统日志' }).click();
  await expect(page.getByRole('heading', { name: '系统日志' })).toBeVisible();
  await expect(page.locator('table tbody tr').first()).toBeVisible();

  await page.getByRole('link', { name: '消息' }).click();
  await expect(page.getByRole('heading', { name: '消息' })).toBeVisible();

  await page.getByRole('link', { name: '个人账户' }).first().click();
  await expect(page.getByRole('heading', { name: '个人账户' })).toBeVisible();
  await expect(page.getByRole('link', { name: '系统设置' })).toHaveCount(0);
  await page.getByRole('link', { name: /敏感词管理/ }).click();
  await expect(page.getByRole('heading', { name: '敏感词' })).toBeVisible();
  const word = `测试词${Date.now()}`;
  await page.getByPlaceholder('敏感词').fill(word);
  await page.getByPlaceholder('分类').fill('自动化');
  await page.getByRole('button', { name: '添加' }).click();
  const row = page.locator('tr', { hasText: word });
  await expect(row).toBeVisible({ timeout: 15000 });
  await row.getByRole('button', { name: '删除' }).click();
  await expect(row).toHaveCount(0, { timeout: 15000 });

  await logout(page);
  await login(page, 'superadmin', 'Super@123');
  await expect(page).toHaveURL(/\/admin\/home/);
  await expect(page.getByRole('link', { name: '系统设置' })).toHaveCount(0);
  await page.getByRole('link', { name: '个人账户' }).first().click();
  await expect(page.getByRole('link', { name: /敏感词管理/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /系统设置/ })).toBeVisible();
  await page.getByRole('link', { name: /系统设置/ }).click();
  await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();
  await expect(page.locator('.field-label', { hasText: 'API Key' })).toBeVisible();
  const settingsText = await page.locator('body').innerText();
  expect(settingsText).not.toMatch(/sk-(?!•)[a-zA-Z0-9]{16,}/);
  if (/API Key（/.test(settingsText)) expect(settingsText).toContain('••••');
  await page.screenshot({ path: path.join(SHOTS, '07-admin-settings.png'), fullPage: true });

  expect(pageErrors, '页面未捕获异常').toEqual([]);
});

test('面试问题上限：达到上限后锁定输入并提示结束', async ({ page, request }) => {
  const base = process.env.E2E_BASE_URL;
  const jsonHeaders = { 'Content-Type': 'application/json' };

  const superLogin = await request.post(`${base}/api/auth/login`, {
    data: { username: 'superadmin', password: 'Super@123' },
  });
  const superToken = (await superLogin.json()).token;
  const settings = {
    appName: '面见 AI',
    maxFileMb: 10,
    provider: 'mock',
    baseUrl: '',
    model: 'gpt-4o-mini',
    timeoutMs: 30000,
    streamIdleTimeoutMs: 5000,
    mockFailRate: 0,
    maxQuestions: 1,
  };
  const saveSettings = async (payload) => {
    const res = await request.put(`${base}/api/admin/settings`, {
      headers: { ...jsonHeaders, Authorization: `Bearer ${superToken}` },
      data: payload,
    });
    expect(res.ok()).toBeTruthy();
  };

  await saveSettings(settings);
  try {
    const studentLogin = await request.post(`${base}/api/auth/login`, {
      data: { username: 'student2', password: 'Student@123' },
    });
    const studentToken = (await studentLogin.json()).token;
    const resumeRes = await request.post(`${base}/api/resumes/manual`, {
      headers: { ...jsonHeaders, Authorization: `Bearer ${studentToken}` },
      data: { resumeText: LONG_TEXT, targetRole: '前端开发工程师', fileName: `上限测试-${Date.now()}.pdf` },
    });
    expect(resumeRes.ok()).toBeTruthy();
    const resumeId = (await resumeRes.json()).item.id;
    const interviewRes = await request.post(`${base}/api/interviews`, {
      headers: { ...jsonHeaders, Authorization: `Bearer ${studentToken}` },
      data: { resumeId, mode: 'tech' },
    });
    expect(interviewRes.ok()).toBeTruthy();
    const interviewId = (await interviewRes.json()).item.id;

    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await login(page, 'student2', 'Student@123');
    await page.goto(`/app/interview/${interviewId}`);
    await expect(page.locator('.composer-input')).toBeEnabled({ timeout: 30000 });
    await page.locator('.composer-input').fill('我在实习中负责简历模块，使用 React 和 Express。');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.locator('.chat-text.is-user')).toHaveCount(1, { timeout: 30000 });
    await expect(page.locator('.chat-text.is-ai')).toHaveCount(1, { timeout: 30000 });
    await expect(page.getByText('已达到本场面试问题上限（1 轮）')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.composer-input')).toHaveCount(0);
    await page.locator('.chat-finished').getByRole('button', { name: '结束并生成报告' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '结束并生成报告' }).click();
    await page.waitForURL(/\/app\/report\/\d+/, { timeout: 60000 });

    expect(pageErrors, '页面未捕获异常').toEqual([]);
  } finally {
    await saveSettings({ ...settings, maxQuestions: 10 });
  }
});

test('权限跳转与注册', async ({ page }) => {
  await login(page, 'student1', 'Student@123');
  await page.goto('/admin/home');
  await expect(page).toHaveURL(/\/app\/home/);

  await logout(page);
  await login(page, 'operator', 'Operator@123');
  await page.goto('/app/resumes');
  await expect(page).toHaveURL(/\/admin\/home/);

  await logout(page);
  await page.goto('/login');
  await page.getByRole('button', { name: '注册' }).click();
  const form = page.locator('form.login-form');
  const username = `e2e_${Date.now()}`;
  await form.getByLabel('用户名').fill(username);
  await form.getByLabel('姓名').fill('自动化测试');
  await form.getByLabel('密码').fill('Test@12345');
  await form.locator('button[type=submit]').click();
  await expect(page).toHaveURL(/\/app\/home/, { timeout: 20000 });
  await expect(page.getByText('自动化测试').first()).toBeVisible();
});
