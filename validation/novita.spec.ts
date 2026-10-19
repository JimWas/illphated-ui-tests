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
