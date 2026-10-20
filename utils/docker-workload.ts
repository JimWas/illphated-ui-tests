import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Sandboxes } from '@docker/sandboxes';
import { dockerProcess, dockerRetry } from './docker-process.js';

type Sandbox = Awaited<ReturnType<Sandboxes['kits']['launchAndWait']>>;
export function dockerWorkload(mode = 'session', duration = '60', startup = '5') {
  if (!['session', 'validation', 'shell'].includes(mode)) throw new Error('--mode must be session, validation, or shell');
  const minutes = Number(duration);
  const startMinutes = Number(startup);
  if (!Number.isInteger(minutes) || minutes < 20 || minutes > 240) throw new Error('--duration must be 20–240 minutes');
  if (!Number.isInteger(startMinutes) || startMinutes < 1 || startMinutes > 60) throw new Error('--startup must be 1–60 minutes');
  return { mode, minutes, startMinutes, lifetimeMinutes: mode === 'session' ? minutes + startMinutes + 25 : 30 };
}

export async function runDockerWorkload(sandbox: Sandbox, settings: ReturnType<typeof dockerWorkload>, directory: string, number: number, signal: AbortSignal) {
  const work = '/tmp/illphated-ui-tests';
  let workloadFailed = false;
  const run = async (script: string, timeoutMs: number, env: Record<string, string> = {}, abort = signal) => {
    await dockerProcess(sandbox, script, {
      timeoutMs, signal: abort, env, number, logPath: `${directory}/sandbox-${number}-output.log`
    });
  };
  try {
    console.log(`[${number}] Uploading project`);
    const source = execFileSync('git', ['archive', '--format=tar', 'HEAD']);
    await dockerRetry(() => sandbox.files.write('/tmp/source.tar', source), signal);
    console.log(`[${number}] Installing project and Chromium`);
    await run(`set -eu
mkdir -p ${work}
echo 'Installing project and Chromium; playback has not started yet' > ${work}/session.log
exec > >(tee -a ${work}/setup.log) 2>&1
tar -xf /tmp/source.tar -C ${work}
cd ${work}
npm ci --no-audit --no-fund
npx playwright install --with-deps chromium
npm run typecheck`, 15 * 60_000);
    const command = settings.mode === 'validation'
      ? 'npx playwright test --config validation/playwright.config.ts --workers=1 --reporter=list,html'
      : 'npx playwright test tests/session.spec.ts --project=desktop --workers=1 --retries=0 --reporter=list,html';
    console.log(`[${number}] Starting ${settings.mode}; requested dwell=${settings.minutes} minutes after healthy playback`);
    const heartbeat = setInterval(() => console.log(`[${number}] ${settings.mode} still running; waiting for remote test completion`), 30_000);
    try {
      await run(`set -o pipefail\ncd ${work}\n${command} 2>&1 | tee session.log`, (settings.minutes + settings.startMinutes + 5) * 60_000, {
        CI: 'true', SESSION_ENABLED: 'true', BASE_URL: 'https://www.twitch.tv/strykerusa',
        SESSION_DURATION_MINUTES: String(settings.minutes), SESSION_START_TIMEOUT_MINUTES: String(settings.startMinutes),
        SESSION_CHECK_MEDIA: 'true', PLAYWRIGHT_HTML_OPEN: 'never'
      });
    } finally { clearInterval(heartbeat); }
  } catch (error) {
    workloadFailed = true;
    await writeFile(`${directory}/sandbox-${number}-workload-error.txt`, String(error));
    throw error;
  } finally {
    // Collect reports before deleting the sandbox, even when playback fails.
    try {
      await run(`mkdir -p /tmp/docker-artifacts\nif [ -d ${work} ]; then\ncd ${work}\nfor item in playwright-report test-results artifacts session.log setup.log; do\n if [ -e "$item" ]; then cp -a "$item" /tmp/docker-artifacts/; fi\ndone\nfi\ntar -cf /tmp/docker-reports.tar -C /tmp/docker-artifacts .`, 60_000, {}, new AbortController().signal);
      const download = await dockerRetry(() => sandbox.files.download('/tmp/docker-reports.tar', { timeoutMs: 120_000 }));
      try { await pipeline(Readable.from(download), createWriteStream(`${directory}/sandbox-${number}-reports.tar`)); }
      finally { await download.close(); }
    } catch (error) {
      await writeFile(`${directory}/sandbox-${number}-report-error.txt`, String(error));
      if (!workloadFailed) throw new Error(`Report collection failed: ${String(error)}`);
    }
  }
}
