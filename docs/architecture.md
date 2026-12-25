# Architecture

```
Founder's browser ── records own screen ──┐
   │                                      ▼ private "recordings" bucket
Next.js on Vercel ── Supabase (Auth, Postgres + RLS, private Storage)
                                   ▲ leases, events, artifacts
             ┌─────────────────────┼──────────────────────┐
         AI worker           Browser worker          Media worker
   Claude/Gemini/Grok/     reads public pages     checks recordings,
        DeepSeek           through egress proxy   ElevenLabs, FFmpeg
```

- **Web** acts as the signed-in user. It has no elevated key, so RLS decides every read and write.
- **Queue** is Postgres (`for update skip locked` with leases). There is no second system to keep consistent with job state.
- **Workers** are containers that poll outward. They expose no port, so there is no browser-control endpoint to attack. They use the Supabase secret key and re-validate every payload, storyboard and action.
- **Hosting target** for workers is Cloudflare Containers. Not provisioned yet. Any host that runs a container as a normal user with user namespaces works.

## Decisions

| Decision | Reason |
|---|---|
| Renderer: canvas frames piped to FFmpeg, behind an adapter | Exact control over framing and timing from recorded events. Remotion needs a paid license for organizations over three people that automate renders ($0.01 per render, $100 a month minimum, checked December 2026). HyperFrames animates HTML; our source is real footage. |
| FFmpeg runs as a separate process on our servers | Common builds are GPL because of x264. We don't distribute the binary or link to it. H.264 may involve patent licensing for commercial use; get legal advice before selling at volume. |
| Planning providers: Claude, Gemini, Grok, DeepSeek | One adapter interface; the operator picks one by environment variable. |
| ElevenLabs is the only narration voice | The owner rejected robotic synthesizers. Tests use beeps, and nothing falls back to a built-in voice. |
| Only approved provider voices (`APPROVED_VOICES`) can be listed or used | The provider account belongs to the operator and may hold private or cloned voices. The media worker enforces it. |
| Chromium starts with a short list of environment variables | It opens strangers' pages, so it gets no keys. All workers still share one container and user, so this is not full isolation. |
| TypeScript 6.0 | `typescript-eslint` doesn't support 7 yet. |
| Playwright pinned to 1.63.0 | Must match the browser build in the worker image. |
| Founders record their own screen | Works for apps behind a login without Brag ever holding a customer's credentials or session. |
| Assessment reads public https pages only | Same reason. Founders can write the outline themselves. |
