// Runs browser E2E tests against a throwaway local server + temp data directory.
// Never targets production, server/data, or server/uploads.
const { execSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT, 'server');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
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
  console.log('[e2e] building client with same-origin API...');
  const buildEnv = { ...process.env };
  delete buildEnv.VITE_API_BASE_URL;
  execSync('npm --prefix client run build', {
    cwd: ROOT,
    stdio: 'inherit',
    env: buildEnv,
    shell: true,
  });

  const port = await getFreePort();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mianjian-e2e-'));
  const dataDir = path.join(tmpRoot, 'data');
  const uploadDir = path.join(tmpRoot, 'uploads');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadDir, { recursive: true });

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

  try {
    await waitForHealth(base, child, () => serverOutput);
    const pwCli = path.join(
      path.dirname(require.resolve('@playwright/test/package.json')),
      'cli.js',
    );
    const result = spawnSync(
      process.execPath,
      [pwCli, 'test', '--config', path.join(__dirname, 'playwright.config.cjs')],
      {
        cwd: ROOT,
        stdio: 'inherit',
        env: { ...process.env, E2E_BASE_URL: base },
      },
    );
    if (result.status !== 0) {
      console.error('--- server output (tail) ---\n' + serverOutput.slice(-2000));
      process.exitCode = result.status ?? 1;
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
