# Docker Agentic Platform playback sessions

From this project folder:

```sh
./run-docker.sh
```

This launches ten remote Docker Shell sandboxes and runs the existing Twitch video/audio session test in each. The kit is Shell, but the workload is Playwright playback monitoring. Each session waits up to five minutes for healthy playback, then starts a full 60-minute dwell. Offline channels, access restrictions, or persistent media failures can end a test early. No promise is made about Twitch viewer counts.

The sandbox's delete timer is 90 minutes: 60-minute dwell plus five-minute startup and 25 minutes for creation, dependency installation, report download, and cleanup. This timer is a maximum lifetime, not the dwell itself. Successful sessions finish after their full dwell; failed tests still save evidence and terminate. Your account needs quota for ten running sandboxes. Your Mac must remain awake and connected to supervise and download results; the launcher uses caffeinate when available.

These commands now also default to ten 60-minute playback sessions:

```sh
npm run test:docker:shell
npm run test:docker:shell -- --count 10 --mode session --duration 60
```

Use one sandbox for a trial, a synthetic browser check, or the old brief shell diagnostic:

```sh
./run-docker.sh --count 1
./run-docker.sh --count 1 --mode validation
./run-docker.sh --count 1 --mode shell
```

Preview without charges using `./run-docker.sh --dry-run`.

Local Docker credentials and results are saved in the gitignored `docker-results/` folder. Each run has timestamped results, per-sandbox logs, report archives, sandbox IDs, and a summary. Playback reports include media failures, measurements, screenshots, and history. The launcher uploads committed project source only; credentials are not included.

Press Ctrl+C once to request cleanup. In-flight creations finish before deletion. Remote work is interrupted and reports are collected when possible. If forcibly killed or disconnected, use the recorded sandbox names to stop remaining sandboxes in Docker's console. The remote delete timer remains a fallback. Ordinary completion deletes all recorded sandboxes.
