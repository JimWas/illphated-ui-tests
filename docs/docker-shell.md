# Docker Agentic Platform Shell check

From this project folder, run:

```sh
./run-docker.sh
```

This creates ten Docker cloud Shell sandboxes, keeps all ten running together, checks Linux/Node.js/memory in each, and deletes them afterward. It is a short infrastructure check, not a Twitch playback or dwell test. Creation is paced to avoid Docker API bursts; rejected rate-limited calls have bounded retries. Your Docker account still needs room for ten sandboxes.

The launcher uses the official Docker SDK and your Docker Agentic Platform subscription. The first run may prompt for Docker sign-in. Local credentials and timestamped results are stored in the gitignored `docker-results/` folder. Each sandbox has a one-hour delete timer as a fallback. Normal completion deletes the sandboxes immediately after checks.

To preview without creating resources:

```sh
./run-docker.sh --dry-run
```

To run fewer:

```sh
./run-docker.sh --count 2
```

Press Ctrl+C once to request cleanup. The launcher waits for in-flight creation to finish before deleting every sandbox it has recorded. If forcibly killed or disconnected, check the Docker console for remaining sandboxes; consult the recorded sandbox names in the results folder. They remain subject to the delete timer.
