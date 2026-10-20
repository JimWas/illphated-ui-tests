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
