import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { novitaConfig, validateNovitaQuota } from '../utils/novita-config.js';

const quota = {
  limit: { maxLengthHours: 3, concurrentInstances: 100, concurrentVcpu: 200, concurrentRamMb: 409600, maxRamMb: 8192, maxVcpu: 8 },
  usage: { concurrentInstances: 0, concurrentVcpu: 0, concurrentRamMb: 0 }
};

test('Novita settings include setup and reporting headroom and reject bad inputs', () => {
  expect(novitaConfig({}).mode).toBe('validation');
  expect(novitaConfig({}).lifetimeMinutes).toBe(20);
  expect(novitaConfig({ NOVITA_MODE: 'session' }).lifetimeMinutes).toBe(80);
  expect(() => novitaConfig({ NOVITA_MODE: 'session', SESSION_DURATION_MINUTES: '10' })).toThrow('at least 20');
  expect(() => novitaConfig({ NOVITA_MODE: 'other' })).toThrow('NOVITA_MODE');
  expect(() => novitaConfig({ BASE_URL: 'file:///tmp/test' })).toThrow('HTTP');
});

test('fleet preflight rejects insufficient lifetime, concurrency, and aggregate resources', () => {
  const config = novitaConfig({ NOVITA_MODE: 'session' });
  expect(() => validateNovitaQuota(config, 20, quota)).not.toThrow();
  expect(() => validateNovitaQuota(config, 20, { ...quota, limit: { ...quota.limit, maxLengthHours: 1 } })).toThrow('80 minutes');
  expect(() => validateNovitaQuota(config, 20, { ...quota, limit: { ...quota.limit, concurrentInstances: 5 } })).toThrow('No sandboxes launched');
  expect(() => validateNovitaQuota(config, 20, { ...quota, usage: { ...quota.usage, concurrentVcpu: 170 } })).toThrow('40 vCPU');
  expect(() => validateNovitaQuota(config, 20, { ...quota, limit: { ...quota.limit, concurrentRamMb: 4096 } })).toThrow('80 GiB');
});

test('local fleet dry-run previews twenty sandboxes without API credentials', () => {
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/novita-fleet.ts', '--count', '20', '--mode', 'session', '--duration', '90', '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, NOVITA_API_KEY: '' }
  });
  const result = JSON.parse(output);
  expect(result.count).toBe(20);
  expect(result.lifetimeMinutes).toBe(110);
  expect(result.maxVcpu).toBe(40);
});

import type { Novita } from 'novita-sandbox';
import { ensureBrowserTemplate, browserTemplate } from '../utils/novita-template.js';

test('browser template allocates memory before sandbox creation and reuses existing builds', async () => {
  let builds = 0;
  let options: unknown;
  const definition = { setStartCmd: () => definition };
  const client = { template: {
    exists: async () => false,
    new: () => ({ fromImage: () => definition }),
    build: async (_definition: unknown, _name: string, settings: unknown) => {
      builds += 1;
      options = settings;
      return { templateId: 'browser-template-id' };
    }
  } } as unknown as Novita;
  expect(await ensureBrowserTemplate(client)).toBe('browser-template-id');
  expect(options).toMatchObject({ cpuCount: 2, memoryMB: 4096 });
  client.template.exists = async () => true;
  expect(await ensureBrowserTemplate(client)).toBe(browserTemplate);
  expect(builds).toBe(1);
});

test('Docker launcher selects its target and disables Twitch media checks', () => {
  const output = execFileSync('bash', ['run-novita-docker.sh', '--dry-run'], { encoding: 'utf8' });
  const result = JSON.parse(output.slice(output.indexOf('{')));
  expect(result.baseUrl).toBe('https://agentic-platform.docker.com/');
  expect(result.checkMedia).toBe(false);
  expect(result.count).toBe(1);
  expect(result.duration).toBe(40);
  expect(novitaConfig({}).checkMedia).toBe(true);
});
