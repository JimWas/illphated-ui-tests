import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Novita } from 'novita-sandbox';
import { ensureBrowserTemplate } from '../utils/novita-template.js';
import { novitaConfig, validateNovitaQuota } from '../utils/novita-config.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: {
  count: { type: 'string', default: '20' }, mode: { type: 'string', default: 'validation' },
  duration: { type: 'string', default: '60' }, startup: { type: 'string', default: '5' },
  'page-only': { type: 'boolean' },
  'dry-run': { type: 'boolean' }, cleanup: { type: 'string' }, help: { type: 'boolean' }
} });
if (values.help) {
  console.log('npm run test:novita:fleet -- [--count 20] [--mode validation|session] [--duration 60] [--startup 5] [--dry-run]');
  console.log('Terminate a recorded fleet: npm run test:novita:fleet -- --cleanup novita-results/fleet-...');
  process.exit(0);
}
const count = Number(values.count);
if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('--count must be an integer from 1 to 20');
const config = novitaConfig({ ...process.env, NOVITA_MODE: values.mode,
  SESSION_DURATION_MINUTES: values.duration, SESSION_START_TIMEOUT_MINUTES: values.startup,
  SESSION_CHECK_MEDIA: values['page-only'] ? 'false' : process.env.SESSION_CHECK_MEDIA });
if (values['dry-run']) {
  console.log(JSON.stringify({ count, ...config, maxVcpu: count * 2, maxMemoryGiB: count * 4 }, null, 2));
  process.exit(0);
}
if (!process.env.NOVITA_API_KEY) throw new Error('Set NOVITA_API_KEY in your local .env file; see docs/novita.md.');
const novita = new Novita({ requestTimeoutMs: 60_000 });
if (values.cleanup) {
  const directory = resolve(values.cleanup);
  const entries = await readdir(directory, { withFileTypes: true });
  const results = await Promise.allSettled(entries.filter((entry) => entry.isDirectory() && entry.name.startsWith('sandbox-')).map(async (entry) => {
    const { sandboxId } = JSON.parse(await readFile(join(directory, entry.name, 'sandbox.json'), 'utf8')) as { sandboxId: string };
    await novita.sandbox.kill(sandboxId);
    console.log(`Terminated ${sandboxId}`);
  }));
  if (results.some((result) => result.status === 'rejected')) {
    console.error('Some cleanup calls failed; check the Novita console for remaining sandboxes.');
    process.exitCode = 1;
  }
} else {
  const quota = await novita.sandbox.getQuota();
  validateNovitaQuota(config, count, quota);
  const template = await ensureBrowserTemplate(novita);
  const directory = resolve('novita-results', `fleet-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'fleet.json'), JSON.stringify({ count, config }, null, 2));
  console.log(`Launching ${count} remote Novita sandboxes. Reports: ${directory}`);
  const children = new Set<ChildProcess>();
  let stopping = false;
  const stop = () => {
    stopping = true;
    console.log('Stopping fleet; each launcher will terminate its remote sandbox.');
    for (const child of children) child.kill('SIGTERM');
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const results = await Promise.all(Array.from({ length: count }, (_, index) => new Promise<{ sandbox: number; exitCode: number }>((done) => {
      const number = index + 1;
      const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/novita-sandbox.ts', '--mode', config.mode,
        '--duration', String(config.duration), '--startup', String(config.startup)], {
        env: { ...process.env, BASE_URL: config.baseUrl, SESSION_CHECK_MEDIA: String(config.checkMedia), NOVITA_TEMPLATE_ID: template, NOVITA_OUTPUT_DIR: join(directory, `sandbox-${number}`) },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      children.add(child);
      child.stdout?.on('data', (data) => process.stdout.write(`[sandbox ${number}] ${String(data)}`));
      child.stderr?.on('data', (data) => process.stderr.write(`[sandbox ${number}] ${String(data)}`));
      child.once('error', (error) => console.error(`Sandbox ${number} launcher: ${error.message}`));
      child.once('close', (code) => {
        children.delete(child);
        done({ sandbox: number, exitCode: code ?? 1 });
      });
    })));
    await writeFile(join(directory, 'summary.json'), JSON.stringify(results, null, 2));
    const failures = results.filter((result) => result.exitCode !== 0).length;
    console.log(`Fleet finished: ${count - failures} passed, ${failures} failed. Reports: ${directory}`);
    if (failures || stopping) process.exitCode = stopping ? 130 : 1;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}
