import type { Novita } from 'novita-sandbox';

export const browserTemplate = 'illphated-browser-2cpu-4gb-v2';

/** Allocate browser memory at build time; avoid unsupported live hotplug. */
export async function ensureBrowserTemplate(novita: Novita): Promise<string> {
  if (await novita.template.exists(browserTemplate)) return browserTemplate;
  console.log(`Preparing reusable Novita template ${browserTemplate} (2 vCPU, 4 GiB)`);
  const template = novita.template.new().fromImage('mcr.microsoft.com/playwright:v1.61.1-noble').setStartCmd('sleep infinity', 'true');
  const build = await novita.template.build(template, browserTemplate, {
    cpuCount: 2, memoryMB: 4096, requestTimeoutMs: 10 * 60_000,
    onBuildLogs: (entry) => console.log(String(entry))
  });
  return build.templateId;
}
