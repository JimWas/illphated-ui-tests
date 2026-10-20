export function novitaConfig(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.NOVITA_MODE ?? 'validation';
  if (mode !== 'validation' && mode !== 'session') throw new Error('NOVITA_MODE must be validation or session');
  const minutes = (name: string, fallback: number, max: number) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} must be an integer from 1 to ${max}`);
    return value;
  };
  const duration = minutes('SESSION_DURATION_MINUTES', 60, 240);
  if (mode === 'session' && duration < 20) throw new Error('Session dwell must be at least 20 minutes');
  const startup = minutes('SESSION_START_TIMEOUT_MINUTES', 5, 60);
  const lifetimeMinutes = mode === 'validation' ? 20 : duration + startup + 15;
  const target = new URL(env.BASE_URL ?? 'https://www.twitch.tv/strykerusa');
  if (!['https:', 'http:'].includes(target.protocol)) throw new Error('BASE_URL must use HTTP or HTTPS');
  return { mode, duration, startup, lifetimeMinutes, baseUrl: target.href, checkMedia: env.SESSION_CHECK_MEDIA !== 'false' };
}

export function validateNovitaQuota(config: ReturnType<typeof novitaConfig>, count: number, quota: {
  limit: { maxLengthHours: number; concurrentInstances: number; concurrentVcpu: number; concurrentRamMb: number; maxRamMb: number; maxVcpu: number };
  usage: { concurrentInstances: number; concurrentVcpu: number; concurrentRamMb: number };
}) {
  if (config.lifetimeMinutes > quota.limit.maxLengthHours * 60) {
    throw new Error(`Need ${config.lifetimeMinutes} minutes per sandbox, but account quota allows ${quota.limit.maxLengthHours * 60}. No sandboxes launched.`);
  }
  const available = {
    instances: quota.limit.concurrentInstances - quota.usage.concurrentInstances,
    cpu: quota.limit.concurrentVcpu - quota.usage.concurrentVcpu,
    memory: quota.limit.concurrentRamMb - quota.usage.concurrentRamMb
  };
  if (available.instances < count || available.cpu < count * 2 || available.memory < count * 4096 || quota.limit.maxRamMb < 4096 || quota.limit.maxVcpu < 2) {
    throw new Error(`Need quota for ${count} sandboxes, up to ${count * 2} vCPU and ${count * 4} GiB RAM. Available: ${available.instances} sandboxes, ${available.cpu} vCPU, ${available.memory / 1024} GiB RAM. No sandboxes launched.`);
  }
}
