import { test, expect } from '@playwright/test';
import { monitorPage } from '../utils/browser.js';
import { capturePage } from '../utils/screenshots.js';
import { createMediaMonitor } from '../utils/media-monitor.js';
import {
  isStillOnBaseUrl,
  resolveBaseUrl,
  resolveCheckIntervalMs,
  resolveSessionDurationMs,
  resolveSessionTimeoutMs,
  sleep
} from '../utils/session.js';

/**
 * Long-lived session: open BASE_URL and remain there for 20–240 minutes while
 * periodically verifying the tab has not navigated away and collecting errors.
 *
 * Only runs when SESSION_ENABLED=true so the default suite stays fast.
 *   BASE_URL=https://example.com SESSION_DURATION_MINUTES=30 npm run test:session
 */
const sessionEnabled = process.env.SESSION_ENABLED === 'true';
// Resolve before describe so Playwright's suite timeout is not stuck at 60s.
const sessionSuiteTimeoutMs = sessionEnabled ? resolveSessionTimeoutMs() : 60_000;

test.describe('session dwell', () => {
  test.skip(!sessionEnabled, 'Set SESSION_ENABLED=true (or use npm run test:session)');
  // Apply at suite level so the global 60s config cannot abort the dwell mid-session.
  if (sessionEnabled) {
    test.describe.configure({ timeout: sessionSuiteTimeoutMs, mode: 'serial' });
  }

  test('stay on BASE_URL for the session duration', async ({ page }, testInfo) => {
    // Only one long session is needed; desktop is enough.
    test.skip(testInfo.project.name !== 'desktop', 'Session dwell runs once on desktop');

    const baseUrl = resolveBaseUrl();
    const durationMs = resolveSessionDurationMs();
    const checkIntervalMs = resolveCheckIntervalMs();
    // Buffer for navigation, final checks, and screenshot (belt-and-suspenders with suite timeout).
    test.setTimeout(resolveSessionTimeoutMs());

    const problems = monitorPage(page);

    console.log(
      `Session dwell: ${baseUrl} for ${Math.round(durationMs / 60_000)} min ` +
        `(check every ${Math.round(checkIntervalMs / 1000)}s)`
    );

    const mediaMonitor = createMediaMonitor(page, testInfo);
    try {
      const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      expect(response, 'Navigation returned no response').not.toBeNull();
      expect(response!.status(), 'HTTP status').toBeLessThan(400);
      await page.waitForLoadState('load').catch(() => undefined);
      const mediaEnabled = process.env.SESSION_CHECK_MEDIA !== 'false';
      if (mediaEnabled) {
        await mediaMonitor.check(true);
      }

      // Waiting for a channel to start must not consume the requested dwell.
      const startedAt = Date.now();
      const endsAt = startedAt + durationMs;
      console.log(`Playback ready; dwell clock started for ${durationMs / 60_000} minutes`);
      let checks = 0;
      while (Date.now() < endsAt) {
        checks += 1;
        const liveUrl = page.url();
        expect(
          isStillOnBaseUrl(liveUrl, baseUrl),
          `Left BASE_URL during session (live=${liveUrl}, base=${baseUrl})`
        ).toBe(true);

        // Soft re-assert load state without failing on long-lived SPAs.
        const title = (await page.title().catch(() => '')).trim();
        expect(title, `Empty document title at check #${checks}`).not.toBe('');
        if (mediaEnabled) {
          await mediaMonitor.check();
        }
        console.log(`Session check #${checks} passed; elapsed=${((Date.now() - startedAt) / 60_000).toFixed(1)}m; remaining=${Math.max(0, (endsAt - Date.now()) / 60_000).toFixed(1)}m; url=${page.url()}`);

        if (problems.pageErrors.length) {
          expect(problems.pageErrors, 'Uncaught exceptions during session').toEqual([]);
        }

        const remaining = endsAt - Date.now();
        if (remaining <= 0) break;
        await sleep(Math.min(checkIntervalMs, remaining));
      }

      const elapsedMin = ((Date.now() - startedAt) / 60_000).toFixed(1);
      console.log(`Session complete after ${elapsedMin} min and ${checks} checks on ${page.url()}`);

      expect(isStillOnBaseUrl(page.url(), baseUrl), 'Final URL still on BASE_URL').toBe(true);
      await capturePage(page, baseUrl, testInfo);

      // Console noise is common on third-party sites (Twitch, ads); fail only on hard crashes
      // and hard network failures already tracked via pageerrors. Surface console for the report.
      testInfo.annotations.push({
        type: 'session',
        description: `dwell=${elapsedMin}m checks=${checks} consoleErrors=${problems.consoleErrors.length} failedRequests=${problems.failedRequests.length}`
      });
    } finally {
      await mediaMonitor.attachHistory();
    }
  });
});
