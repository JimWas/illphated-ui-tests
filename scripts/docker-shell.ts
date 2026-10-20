import { mkdir, writeFile } from 'node:fs/promises';
import { Sandboxes, oauth, fileOAuthCredentialStore } from '@docker/sandboxes';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { dockerWorkload, runDockerWorkload } from '../utils/docker-workload.js';

const { values } = parseArgs({ options: { count: { type: 'string', default: '10' }, mode: { type: 'string', default: 'session' }, duration: { type: 'string', default: '60' }, startup: { type: 'string', default: '5' }, 'dry-run': { type: 'boolean' } } });
const count = Number(values.count);
if (!Number.isInteger(count) || count < 1 || count > 10) throw new Error('--count must be an integer from 1 to 10');
const settings = dockerWorkload(values.mode, values.duration, values.startup);
if (values['dry-run']) {
  console.log(JSON.stringify({ count, kit: 'shell', resources: 'small', ...settings, deleteAfterCheck: true }, null, 2));
  process.exit(0);
}
const root = resolve('docker-results');
const directory = resolve(root, `shell-${new Date().toISOString().replace(/[:.]/g, '-')}`);
await mkdir(directory, { recursive: true, mode: 0o700 });
const client = new Sandboxes({ auth: oauth({
  store: fileOAuthCredentialStore({ path: resolve(root, 'oauth.json') }),
  onVerification: ({ verificationUriComplete, verificationUri, userCode }) => {
    console.log(`Sign in to Docker: ${verificationUriComplete ?? verificationUri}`);
    console.log(`Verification code: ${userCode}`);
  }
}) });
type Sandbox = Awaited<ReturnType<typeof client.kits.launchAndWait>>;
const sandboxes: { number: number; sandbox: Sandbox }[] = [];
const failures: string[] = [];
const deleted = new Set<string>();
const cleanupOne = async (number: number, sandbox: Sandbox) => {
  if (deleted.has(sandbox.name)) return;
  const latest = await rateLimited(() => sandbox.refresh());
  const deleting = await rateLimited(() => latest.delete({ force: true }));
  await deleting?.waitUntilDeleted();
  deleted.add(sandbox.name);
  console.log(`[${number}] Deleted ${sandbox.name}`);
};
async function rateLimited<T>(operation: () => Promise<T>, creation = false): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try { return await operation(); } catch (error) {
      const detail = error as { name?: string; outcome?: string };
      // Never repeat an ambiguous creation, which could leave an unrecorded sandbox.
      if (detail.name !== 'RateLimitError' || attempt >= 3 || (creation && detail.outcome !== 'rejected')) throw error;
      console.log(`Docker rate limit; waiting ${(attempt + 1) * 5}s before retry.`);
      await new Promise((done) => setTimeout(done, (attempt + 1) * 5_000));
    }
  }
}
let stopping = false;
const workAbort = new AbortController();
const stop = () => { stopping = true; workAbort.abort(); console.log('Stop requested; finishing in-flight creation and deleting all created sandboxes.'); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  // Authenticate once before parallel requests so there is only one device login.
  await client.list();
  console.log(`Creating ${count} concurrent Docker Shell sandboxes. Results: ${directory}`);
  const launch = async (number: number) => {
    try {
      const sandbox = await rateLimited(() => client.kits.launchAndWait('shell', {
        resources: 'small', lifecycle: { timeoutMs: settings.lifetimeMinutes * 60_000, onTimeout: 'delete' }
      }, { timeoutMs: 10 * 60_000 }), true);
      sandboxes.push({ number, sandbox });
      await writeFile(resolve(directory, `sandbox-${number}.json`), JSON.stringify({ name: sandbox.name }, null, 2));
      console.log(`[${number}] Created ${sandbox.name}`);
    } catch (error) { failures.push(`[${number}] Creation failed: ${String(error)}`); }
  };
  // Pace provisioning to avoid Docker API bursts. Keep every earlier sandbox
  // alive so all requested sandboxes are running together before checks begin.
  let next = 1;
  await Promise.all(Array.from({ length: 1 }, async () => {
    while (!stopping && next <= count) {
      await launch(next++);
      if (next <= count) await new Promise((done) => setTimeout(done, 1_000));
    }
  }));
  console.log(`${sandboxes.length}/${count} sandboxes are running concurrently.`);
  if (!stopping) await Promise.all(sandboxes.map(async ({ number, sandbox }) => {
    try {
      if (settings.mode !== 'shell') {
        // Stagger API setup while keeping all ten remote browsers concurrent.
        await new Promise((done) => setTimeout(done, (number - 1) * 5_000));
        if (stopping) return;
        await runDockerWorkload(sandbox, settings, directory, number, workAbort.signal);
        return;
      }
      const result = await rateLimited(() => sandbox.processes.run({ args: ['sh', '-lc', 'set -e; echo "Docker Shell sandbox is working"; uname -s; node --version; free -m'] }, { timeoutMs: 60_000 }));
      console.log(`[${number}] ${result.stdout.trim()}`);
      await writeFile(resolve(directory, `shell-check-${number}.txt`), result.stdout);
      if (result.exitCode !== 0) throw new Error(`Command exited ${result.exitCode}`);
    } catch (error) {
      const failure = `[${number}] ${settings.mode} failed: ${String(error)}`;
      failures.push(failure);
      console.error(failure);
      await writeFile(resolve(directory, `sandbox-${number}-failure.txt`), failure);
    } finally {
      try { await cleanupOne(number, sandbox); }
      catch (error) { console.error(`[${number}] Immediate cleanup failed; will retry: ${String(error)}`); }
    }
  }));
} finally {
  try {
    await Promise.all(sandboxes.map(async ({ number, sandbox }) => {
      try {
        await cleanupOne(number, sandbox);
      } catch (error) { failures.push(`[${number}] Cleanup failed for ${sandbox.name}: ${String(error)}`); }
    }));
    await writeFile(resolve(directory, 'summary.json'), JSON.stringify({ requested: count, created: sandboxes.length, stopped: stopping, failures }, null, 2));
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await client.close();
  }
}
for (const failure of failures) console.error(failure);
if (failures.length || stopping) process.exitCode = stopping ? 130 : 1;
console.log(`Finished. ${failures.length} failures. Results: ${directory}`);
