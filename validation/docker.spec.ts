import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { dockerWorkload } from '../utils/docker-workload.js';

test('Docker dwell defaults to a full hour plus startup and setup headroom', () => {
  expect(dockerWorkload()).toEqual({ mode: 'session', minutes: 60, startMinutes: 5, lifetimeMinutes: 90 });
  expect(dockerWorkload('session', '90').lifetimeMinutes).toBe(120);
  expect(() => dockerWorkload('session', '0')).toThrow('--duration');
  expect(() => dockerWorkload('other')).toThrow('--mode');
});

test('Docker quick launcher defaults to ten real session workloads', () => {
  const output = execFileSync('bash', ['run-docker.sh', '--dry-run'], { encoding: 'utf8' });
  const config = JSON.parse(output.slice(output.indexOf('{')));
  expect(config.count).toBe(10);
  expect(config.mode).toBe('session');
  expect(config.minutes).toBe(60);
  expect(config.lifetimeMinutes).toBe(90);
});

import { dockerProcess } from '../utils/docker-process.js';
import type { Sandboxes } from '@docker/sandboxes';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('throttled process creation reuses its request ID and polling does not relaunch work', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'docker-process-'));
  const keys: string[] = [];
  let reads = 0;
  const limited = () => Object.assign(new Error('throttled'), { name: 'RateLimitError' });
  const process = {
    readOutput: async () => {
      if (++reads === 1) throw limited();
      return { chunks: [{ data: Buffer.from('playback progress') }], exited: { exitCode: 0 } };
    },
    signal: async () => undefined
  };
  const sandbox = { processes: { start: async (_input: unknown, options: { idempotencyKey: string }) => {
    keys.push(options.idempotencyKey);
    if (keys.length === 1) throw limited();
    return process;
  } } } as unknown as Awaited<ReturnType<Sandboxes['kits']['launchAndWait']>>;
  try {
    await dockerProcess(sandbox, 'echo test', {
      timeoutMs: 30_000, signal: new AbortController().signal, number: 1, logPath: join(folder, 'output.log')
    });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(reads).toBe(2);
    expect(await readFile(join(folder, 'output.log'), 'utf8')).toBe('playback progress');
  } finally { await rm(folder, { recursive: true, force: true }); }
});
