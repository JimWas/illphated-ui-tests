# Run the tests in Novita from your computer

The local launcher uploads this branch's committed source to one remote Novita sandbox, installs Node.js 22 and Chromium, runs the existing tests, downloads the results, and kills the sandbox. GitHub Actions is not involved. Leave the launcher running and your computer awake/connected until the report download finishes. A remote maximum lifetime also kills the sandbox if the launcher disappears.

## Setup

1. Install Node.js 22 or newer and run `npm ci` in this project.
2. Create an API key at https://novita.ai/settings/key-management.
3. Create a file named `.env` in the project folder containing `NOVITA_API_KEY=your-key` (replace `your-key`). This file is ignored by Git; do not put the key in chat or source code. Existing environment variables take precedence over `.env`.

## First run: verify the sandbox

```sh
npm run test:novita
```

The default `validation` mode runs the controlled video/audio, player-state, and timing tests. It does not open Twitch. The sandbox has a 20-minute maximum lifetime including setup; the tests normally finish much sooner. Results are downloaded before automatic termination.

## Twitch dwell

```sh
npm run test:novita -- --mode session --duration 60 --startup 5
```

This runs the existing desktop session test: wait up to five minutes for healthy video/audio, then remain on the channel for a full 60-minute dwell. Use `--duration 90` for longer sessions. Duration must be 20–240 minutes; startup can be 1–60 minutes. Twitch rate limits, player restrictions, and persistent playback failures can still fail the session. The launcher makes one attempt, with no automatic paid retries or recurring loop.

Novita's documented free tier allows one-hour sandbox sessions; the paid tier allows three hours. Promotional credits do not necessarily change your tier. The launcher checks your live quota before creating anything. A session needs `duration + startup + 15` minutes of total lifetime for setup, teardown, and download, so a 60-minute dwell with five-minute startup requires an 80-minute quota. If your tier is limited to one hour, use a 20-minute dwell first or upgrade your tier through Novita. The runner never silently shortens the dwell to fit.

Preview settings without credentials, sandbox creation, or charges:

```sh
npm run test:novita -- --mode session --duration 60 --dry-run
```

## Reports and stopping

Open `novita-results/novita-report.tar.gz` using your computer's archive utility. Inside are `playwright-report/index.html`, test results, screenshots, and failure traces/videos. `novita-results/sandbox.log` retains remote command output; `sandbox.json` records the sandbox ID and settings; `resources.json` records its CPU/RAM allocation. All are ignored by Git.

Press Ctrl+C to terminate the remote sandbox early. A forced stop may prevent report download. If the launcher was forcibly closed, stop the recorded sandbox with:

```sh
npm run test:novita -- --cleanup
```

The sandbox is killed rather than paused to avoid leaving stored sessions. The launcher prepares a reusable template with 2 vCPU and 4 GiB allocated at build time, avoiding live memory hotplug. Template preparation happens once before fleet launch and can incur Novita build/storage charges. The launcher logs actual allocation and refuses to proceed above 2 vCPU/4 GiB. Validation runs use one worker to reduce memory pressure. At Novita's published rates, 2 vCPU and 4 GiB cost about $0.117 per running hour, or about $0.156 if an 80-minute session uses its entire lifetime. Actual credit eligibility, prices, and charges are controlled by Novita; this is not a balance-enforced spending limit. Only one launcher should run from a checkout at a time because output and cleanup files are shared.

Sources: [SDK quickstart](https://docs.novita.ai/guides/sandbox-your-first-agent-sandbox), [quota limits](https://docs.novita.ai/guides/sandbox-quota-limit), [pricing](https://docs.novita.ai/guides/sandbox-pricing), [timeout behavior](https://docs.novita.ai/guides/sandbox-timeout-handle).

## Twenty sandboxes supervised by your MacBook

```sh
npm run test:novita:fleet -- --count 20 --mode validation
npm run test:novita:fleet -- --count 20 --mode session --duration 60 --startup 5
```

Your MacBook runs the lightweight launchers. Twenty separate Novita sandboxes run Chromium and the tests remotely. The first command validates all environments; the second monitors the channel in twenty parallel sessions. Use `--count 1` for an initial trial. Keep your Mac awake with the launcher running. To prevent macOS idle sleep for a run:

```sh
caffeinate -i npm run test:novita:fleet -- --count 20 --mode session --duration 60 --startup 5
```

Before launching, the controller requires quota for all requested sandboxes, up to two vCPU and 4 GiB each. Twenty sandboxes therefore require room for 20 instances, 40 vCPU, and 80 GiB, plus an 80-minute lifetime for the example above. If any quota is insufficient, it stops before launching any sandbox. Other concurrent activity in your account can still consume quota after this check. The promotional free tier's five-instance limit cannot accommodate twenty at once.

At the same published CPU/RAM rates, twenty sandboxes at the resource ceiling cost approximately $2.33 per hour, or $3.11 if every sandbox uses its full 80-minute lifetime. The launcher does not check your remaining credits or their expiration. It does not automatically spend the full $100 or repeat failed sessions.

Each fleet gets its own `novita-results/fleet-TIMESTAMP/` folder, with one subfolder and report archive per sandbox plus `summary.json`. One failed sandbox does not stop the others. Ctrl+C requests termination of every active sandbox. If your Mac or launcher stops unexpectedly, use the recorded folder:

```sh
npm run test:novita:fleet -- --cleanup novita-results/fleet-TIMESTAMP
```

Use the actual folder name from the launch output. The remote hard lifetime remains a fallback if cleanup cannot reach Novita. Cleanup stops those sandboxes; it does not retrieve unfinished reports.

## Docker Agentic Platform

Run `./run-novita-docker.sh` for one 40-minute page-health session at https://agentic-platform.docker.com/. It checks navigation status, the URL, title, and uncaught page errors, and saves the session screenshot and reports. It does not require video or audio. Authentication redirects or access restrictions can fail the test; it does not sign in or exercise application workflows.

Both launchers share the account's sandbox quota. To run both targets concurrently within a five-sandbox quota, use separate terminals:

```sh
./run-novita.sh --count 4
./run-novita-docker.sh
```

Each fleet saves reports in a separate timestamped folder. Preview the Docker configuration without launching with `./run-novita-docker.sh --dry-run`.
