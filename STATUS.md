# Status

**2026-12-23** The whole flow works against a local stack: address, script, guided recording, checks, rendering, downloads, funding submission and reviewer queue.

| Part | State |
|---|---|
| Outline & Script by hand | Working |
| AI ideas and drafts | Built, tested with canned answers. Needs a provider key and model |
| Reading a public app | Working on the test app. Not yet tried on a public site |
| Recording with cues, uploads, file checks | Working in Chromium. Chrome's own share picker, Safari and Firefox untested |
| Voiceover | Built to ElevenLabs' documentation, tested with mocked replies. Needs a key and model |
| Video rendering | Working, with and without a test voice. Lengths near 180 seconds untested |
| Funding submissions | Working. No email is sent yet |

Not deployed. That needs a hosted Supabase project, a Vercel project, a container host for three workers, provider keys and a DNS record. The first reviewer is added as a row in `reviewers`.

## Known follow-ups
- Move the pure modules the web app imports from `workers/ai/src/script` and `workers/media/src` into packages.
- Run the script checks in the database as well as in the approval action.
- Publish the voice list without a click; offer another take of the same narration.
- Email reviewers when something is submitted.
- Score a narrated video against `docs/quality-rubric.md`, watched with sound.
