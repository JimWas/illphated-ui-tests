import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import type { Sandboxes } from '@docker/sandboxes';

type Sandbox = Awaited<ReturnType<Sandboxes['kits']['launchAndWait']>>;

/** Retry throttled operations; process creation must retain its idempotency key. */
export async function dockerRetry<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    try { return await operation(); } catch (error) {
      if ((error as { name?: string }).name !== 'RateLimitError' || attempt >= 5) throw error;
      const delay = 3_000 * (attempt + 1);
      console.log(`Docker API throttled; retrying in ${delay / 1000}s`);
      await new Promise((done) => setTimeout(done, delay));
    }
  }
}

/** Retain one remote process across polling failures, rather than rerunning the workload. */
export async function dockerProcess(sandbox: Sandbox, script: string, options: {
  timeoutMs: number; env?: Record<string, string>; signal: AbortSignal; logPath: string; number: number;
}) {
  const idempotencyKey = randomUUID();
  const process = await dockerRetry(() => sandbox.processes.start({
    user: 'root', args: ['bash', '-lc', script], env: options.env ?? {}
  }, { idempotencyKey, timeoutMs: 60_000, signal: options.signal }), options.signal);
  const deadline = Date.now() + options.timeoutMs;
  let cursor: string | number = 0;
  try {
    while (Date.now() < deadline) {
      options.signal.throwIfAborted();
      const output = await dockerRetry(() => process.readOutput({ resumeFrom: cursor, maxBytes: 65_536 }, {
        timeoutMs: 30_000, signal: options.signal
      }), options.signal);
      for (const chunk of output.chunks ?? []) {
        const text = Buffer.from(chunk.data ?? []).toString('utf8');
        await appendFile(options.logPath, text);
        if (text.trim()) console.log(`[${options.number}] ${text.trimEnd()}`);
      }
      cursor = output.nextResumeFrom ?? cursor;
      if (output.exited) {
        if ((output.exited.exitCode ?? 0) !== 0) throw new Error(`Remote command exited ${output.exited.exitCode}; see ${options.logPath}`);
        return;
      }
      await new Promise((done) => setTimeout(done, 5_000 + Math.random() * 1_000));
    }
    throw new Error(`Remote command timed out after ${options.timeoutMs / 60_000} minutes`);
  } catch (error) {
    // Signaling doesn't recreate the process. Sandbox deletion is the final fallback.
    try { await process.signal('term', { timeoutMs: 10_000 }); } catch { /* Cleanup also deletes sandbox. */ }
    throw error;
  }
}
