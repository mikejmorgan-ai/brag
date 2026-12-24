# Browser worker

Reads the public pages of a founder's app so the outline can use its real words. It looks; it never signs in, types, submits or changes anything.

It claims `explore` jobs only. Automated rehearsal and capture are parked.

## Environment

| Name | Needed | What it is |
|---|---|---|
| `SUPABASE_URL` | Yes | Project URL |
| `SUPABASE_SECRET_KEY` | Yes | Server key. Workers only, never the web app |
| `BRAG_CHROMIUM_SANDBOX` | No | `off` only where the host can't provide user namespaces. Leave unset in production |
| `BRAG_FIXTURE_ORIGIN` | No | Local fixture app for tests. Ignored when `NODE_ENV=production` |

## Run

```bash
node --env-file=.env --import tsx workers/browser/src/main.ts      # from the repository root
docker build -f workers/browser/Dockerfile -t brag-browser .
docker run --rm --init --ipc=host --security-opt seccomp=seccomp_profile.json --env-file worker.env brag-browser
```

The container runs as `pwuser` with Chromium's sandbox on, which needs user namespaces. Docker's default seccomp profile blocks them, so use [Playwright's profile](https://playwright.dev/docs/docker) or a host that allows them. If Chromium can't start, the worker reports `browser_unavailable` and the app says so.

## What limits it

- Only https pages on the address the founder saved, checked again when the job starts. Private and reserved addresses are refused, including after redirects and DNS changes.
- Page, click and time limits from the job. Canceling closes the browser.
- Only GET requests leave the browser. It presses a button only when `authorizeAction` allows it in `explore` mode; anything that may change data is listed, not pressed.
- What a page says is saved as data. Findings are `observed`; suggested workflows are `inferred`; nothing here is ever `tested`.
