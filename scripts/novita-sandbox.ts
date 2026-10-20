import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { Novita } from 'novita-sandbox';
import { ensureBrowserTemplate } from '../utils/novita-template.js';
import { novitaConfig, validateNovitaQuota } from '../utils/novita-config.js';

const output = resolve(process.env.NOVITA_OUTPUT_DIR ?? 'novita-results');
const idFile = join(output, 'sandbox.json');
if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: {
  mode: { type: 'string' }, duration: { type: 'string' }, startup: { type: 'string' },
  'page-only': { type: 'boolean' },
  'dry-run': { type: 'boolean' }, cleanup: { type: 'boolean' }, help: { type: 'boolean' }
} });
if (values['page-only']) process.env.SESSION_CHECK_MEDIA = 'false';
if (values.mode) process.env.NOVITA_MODE = values.mode;
if (values.duration) process.env.SESSION_DURATION_MINUTES = values.duration;
if (values.startup) process.env.SESSION_START_TIMEOUT_MINUTES = values.startup;
if (values.help) {
  console.log('npm run test:novita -- [--mode validation|session] [--duration 60] [--startup 5] [--dry-run] [--cleanup]');
  console.log('Runs one remote Novita sandbox; credentials load from local .env. Default: synthetic validation.');
  process.exit(0);
}
if (values['dry-run']) {
  console.log(JSON.stringify(novitaConfig(), null, 2));
  process.exit(0);
}
if (!process.env.NOVITA_API_KEY) throw new Error('Set NOVITA_API_KEY in the local .env file. See docs/novita.md.');
const novita = new Novita({ requestTimeoutMs: 60_000 });
if (values.cleanup) {
  const { sandboxId } = JSON.parse(await readFile(idFile, 'utf8')) as { sandboxId: string };
  await novita.sandbox.kill(sandboxId);
  console.log(`Terminated sandbox ${sandboxId}`);
} else {
  const config = novitaConfig();
  const quota = await novita.sandbox.getQuota();
  console.log(`Novita maximum session: ${quota.limit.maxLengthHours}h; required lifetime: ${config.lifetimeMinutes}m`);
  validateNovitaQuota(config, 1, quota);
  await mkdir(output, { recursive: true });
  const temporary = await mkdtemp(join(tmpdir(), 'novita-source-'));
  const template = process.env.NOVITA_TEMPLATE_ID ?? await ensureBrowserTemplate(novita);
  const sandbox = await novita.sandbox.create(template, {
    timeoutMs: config.lifetimeMinutes * 60_000,
    secure: true,
    allowInternetAccess: true,
    lifecycle: { onTimeout: 'kill' },
    metadata: { project: 'illphated-ui-tests', run: process.env.GITHUB_RUN_ID ?? 'manual', mode: config.mode }
  });
  let killed = false;
  const kill = async () => {
    if (killed) return;
    await sandbox.kill();
    killed = true;
    console.log(`Terminated sandbox ${sandbox.sandboxId}`);
  };
  const onSignal = () => { void kill().finally(() => process.exit(130)); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  const work = '/tmp/illphated-ui-tests';
  const logFile = join(output, 'sandbox.log');
  let logs = '';
  const log = (data: string) => { logs += data; process.stdout.write(data); };
  try {
    await writeFile(idFile, JSON.stringify({ sandboxId: sandbox.sandboxId, config }, null, 2));
    console.log(`Sandbox: ${sandbox.sandboxId}`);
    // Memory is allocated in the template at build time, never hotplugged.
    const info = await sandbox.getInfo();
    console.log(`Allocated ${info.cpuCount} vCPU and ${info.memoryMB} MiB RAM (no live resize)`);
    await writeFile(join(output, 'resources.json'), JSON.stringify({ cpuCount: info.cpuCount, memoryMB: info.memoryMB }, null, 2));
    if (info.cpuCount > 2 || info.memoryMB > 4096) throw new Error('Sandbox exceeds the runner resource ceiling (2 vCPU, 4 GiB).');
    const archive = join(temporary, 'source.tar');
    execFileSync('git', ['archive', '--format=tar', '-o', archive, 'HEAD']);
    const source = await readFile(archive);
    await sandbox.files.write('/tmp/source.tar', source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer);
    const run = (command: string, timeoutMs: number, envs: Record<string, string> = {}) => sandbox.commands.run(command, {
      user: 'root', timeoutMs, envs, onStdout: log, onStderr: log
    });
    await run(`set -eu
mkdir -p ${work}
tar -xf /tmp/source.tar -C ${work}
cd ${work}
if ! command -v npm >/dev/null 2>&1; then
  apt-get update
  apt-get install -y nodejs npm
fi
npm install --prefix /tmp/node-runtime node@22 --no-audit --no-fund
export PATH="/tmp/node-runtime/node_modules/node/bin:$PATH"
node --version
npm ci --no-audit --no-fund
npx playwright install --with-deps chromium
npm run typecheck`, 10 * 60_000);
    try {
      const command = config.mode === 'validation'
        ? 'npx playwright test --config validation/playwright.config.ts --workers=1 --reporter=list,html'
        : 'npx playwright test tests/session.spec.ts --project=desktop --workers=1 --retries=0 --reporter=list,html';
      await run(`export PATH="/tmp/node-runtime/node_modules/node/bin:$PATH"\ncd ${work}\n${command}`, (config.mode === 'validation' ? 5 : config.duration + config.startup + 5) * 60_000, {
        CI: 'true', SESSION_ENABLED: 'true', BASE_URL: config.baseUrl,
        SESSION_DURATION_MINUTES: String(config.duration), SESSION_START_TIMEOUT_MINUTES: String(config.startup),
        SESSION_CHECK_MEDIA: String(config.checkMedia),
        PLAYWRIGHT_HTML_OPEN: 'never'
      });
    } finally {
      // Retrieve evidence before killing the sandbox, including failed playback runs.
      await run(`cd ${work}\nmkdir -p playwright-report test-results artifacts\ntar -czf /tmp/novita-report.tar.gz playwright-report test-results artifacts`, 60_000);
      const report = await sandbox.files.read('/tmp/novita-report.tar.gz', { format: 'stream', requestTimeoutMs: 120_000 });
      await pipeline(Readable.fromWeb(report as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(join(output, 'novita-report.tar.gz')));
    }
  } finally {
    try { await writeFile(logFile, logs); } finally {
      try { await kill(); } finally {
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        await rm(temporary, { recursive: true, force: true });
      }
    }
  }
}
