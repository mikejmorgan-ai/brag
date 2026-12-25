# Status

**2026-12-24** All parts are merged and work together locally: site assessment, outline and script, guided recording, voiceover, captions, rendering, review, export and funding submission. `apps/web/e2e/journey.spec.ts` runs the whole flow from a web address to a finished 1920×1080 video with the real queue, database and workers.

## Checked
- 323 unit, FFmpeg, worker and database tests, and 11 browser tests. Typecheck, lint and production build are clean.
- These use fixtures for the demo app, the AI writer and the voice.

## How a finished video looks and moves
- The recording sits in a rounded window on a slowly moving gradient in the brand's colors. One caption line runs below it, so text never covers the app.
- The media worker measures where nothing new appears in a recording. Those stretches are cut to a beat, and the rest plays at 1.5x to 2x. With narration, spare time goes to the result at the end of the scene.
- Zooms are spring-eased, set off just before the mark, and pull back between marks.
- The music is an original track made in code (`workers/media/src/compose/music.ts`). It drops to 12% under speech.
- The target is 45 seconds. 20 to 180 is allowed.
- Narrators: Hank is the default, with Mark and Alexandra offered next. Other voices in the provider account follow.

## Not checked yet
- Live AI and ElevenLabs calls. The adapters follow the providers' docs and are tested against local mock servers.
- Firefox, Safari, and a real whole-screen share.
- The release bar in `docs/quality-rubric.md`. It needs a render with a real voice, scored by a person.

## Private preview (`deploy/README.md`)
- Hosted database migrated. Anyone can sign up (2 videos per account unless invited); email links and password.
- Site public at https://brag.aiventureholdings.com.
- Workers: the image builds and all three start against a local database. Not yet deployed to Cloudflare, because the repository secrets are not set. No video has been made online yet, and Chromium's sandbox is untested on Cloudflare.
- Not set up yet: custom SMTP (email to new people) and the Google provider.

## Calls to action (branch, not merged)
- Brief asks what viewers should do next (demo, register, free account, paid plan, contact), with optional wording and link. Shown after the result scene and on the end card. A video can't be clicked.
- Release: apply `20261226000200_call_to_action.sql` to the hosted database first (by itself, not `supabase db push`), then merge, then redeploy the workers.

## Known limits
- Assessment reads public pages only. Apps behind a login use a hand-written outline.
- Narration and on-screen text support Latin, Greek and Cyrillic scripts, without emoji.
- One built-in music track. It can be turned off, but not swapped.
- A highlight covers at least a fifth of the frame, so a single table row can't be highlighted alone.
- Files from deleted projects, and uploads abandoned for a week, are erased by the media worker every five minutes. While no media worker is online they stay in private storage.
