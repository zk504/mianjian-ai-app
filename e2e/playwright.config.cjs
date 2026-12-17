const { defineConfig } = require('@playwright/test');
const path = require('path');

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:4010';
// Windows ships Edge, so no browser download is required there.
// On other systems run `npx playwright install chromium`, or set PW_CHANNEL.
const channel = process.env.PW_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);

module.exports = defineConfig({
  testDir: path.join(__dirname, 'tests'),
  outputDir: path.join(__dirname, 'test-results'),
  timeout: 120000,
  expect: { timeout: 15000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL,
    ...(channel ? { channel } : {}),
    headless: true,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    acceptDownloads: true,
  },
});
