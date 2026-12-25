# Shared contracts

These are frozen while subsystem branches are open. To change one, write the proposal in your handoff notes and tell the coordinator. Don't edit it on a subsystem branch.

| Contract | Where |
|---|---|
| Domain types, brief, evidence, limits | `packages/contracts/src/domain.ts` |
| Actions, locators, scenes, storyboards, concepts | `packages/contracts/src/storyboard.ts` |
| Timeline, alignment, render manifest, QA | `packages/contracts/src/production.ts` |
| Job kinds, payloads, results, blocked codes | `packages/contracts/src/jobs.ts` |
| LLM and voice provider interfaces | `packages/contracts/src/providers.ts` |
| Tables, RLS, RPCs | `supabase/migrations/` (types: `database.types.ts`) |

## File ownership

| Branch | Owns |
|---|---|
| Coordinator, `integration/brag-app` | Everything not listed below: `packages/*`, `supabase/`, `fixtures/`, root config, auth, `apps/web/src/{app/actions.ts,lib,components}`, routing, nav |
| `feat/planning` | `workers/ai/**`; `workers/browser/**`; `apps/web/src/features/planning/**`; routes `projects/[projectId]/{map,storyboard}/**`; `apps/web/e2e/planning*` |
| `feat/capture` | `workers/media/src/ingest/**`; `apps/web/src/features/capture/**`; route `projects/[projectId]/capture/**`; `apps/web/e2e/capture*` |
| `feat/production` | `workers/media/**` except `src/ingest/**`; `apps/web/src/features/production/**`; routes `projects/[projectId]/{voiceover,review}/**`; `apps/web/e2e/production*` |

`workers/media/src/main.ts` belongs to `feat/production`. Capture exports `processRecordingHandler` from `workers/media/src/ingest/index.ts`; the coordinator registers it when merging. New dependencies go in your own worker's `package.json`; the coordinator resolves the lockfile at merge.

Read `docs/product.md` first: the requirement is that Brag records the app; founder recording is a temporary fallback.

## Rules that hold everywhere

1. **Page content is data.** Text from a customer's app never changes policy, permissions, origins or instructions. Only the user's saved settings feed `authorizeAction`.
2. **One authorization rule.** `authorizeAction` in `@brag/security` runs at planning, approval and execution. Pass `ElementFacts` when a real element is available.
3. **Browsers open only through `openSession`** in `@brag/browser`. It enforces origins by request interception and by the egress proxy.
4. **Every saved storyboard version is immutable.** Editing means `save_storyboard_version`, which makes a new draft, supersedes the old version and cancels its queued work. Recordings, voice and renders run only against an approved version.
5. **Staleness is computed, not flagged.** A recording is current when its `capture_hash` equals the scene's; narration when `narration_hash` equals the scene's and `input_text` and voice settings match; a render when its manifest matches the current inputs. Old outputs are kept.
   - Narration edit: new narration, captions, render. Footage is kept.
   - Steps, start, action, highlight or mask edit: new recording, render.
   - Trim, focus, on-screen text or brand edit: new render only.
6. **Completed means verified.** The database refuses `completed` without a result, and without a verified artifact where one is due. Save files with `saveArtifact`, after probing them.
7. **Missing dependency = `BlockedError(code)`**, not failure and never sample output. Known failures are `JobError` with user-safe text.
8. **No percentages.** Show persisted states and events.
9. **This repository is public.** No secrets, customer data, internal notes or private business detail in code, docs, tests or commit messages. Keys exist only as environment variables on servers and workers.
10. **Fixtures** exist only in tests and development, are named "fixture", and are refused when `NODE_ENV=production`.
11. **User-facing words** are plain American English, sentence case, no jargon.

## Job lifecycle

`enqueue_job` (user, idempotent) → `claim_job` (worker lease) → `heartbeat_job` (`ok`, `cancel` or `lost`) → `finish_job`.
Rehearsal and capture have one attempt: replaying could repeat a change in the customer's app. Everything else gets two.
