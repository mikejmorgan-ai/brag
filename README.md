# Brag by AI Venture Holdings

A free walkthrough video generator for SaaS founders.

Brag's goal: give it your app's address, demo access and an approved storyboard, and it clicks through the app, records it, narrates and renders the video. **Automatic recording is being built.** Today you record your own screen with cues (a temporary fallback) and Brag adds the voice and finishes the video. See [product direction](docs/product.md).

## Run it locally

Needs Node 22+, pnpm 10, Docker and FFmpeg.

```bash
pnpm install
pnpm exec playwright install chromium   # from packages/browser, first time only
pnpm db:start        # local Supabase
pnpm db:reset        # apply migrations
pnpm env:local       # writes ignored env files for the local stack
pnpm dev             # http://localhost:3000
```

Workers, each in its own terminal: `node --env-file=.env --import tsx workers/<ai|browser|media>/src/main.ts`.

To look at the interface without a database, leave Supabase unset and run `BRAG_SAMPLE_MODE=1 pnpm dev`. It is labeled, read-only and unavailable in production.

## Check it

```bash
pnpm typecheck && pnpm lint && pnpm build
pnpm test            # unit, database and browser tests (local stack required)
pnpm test:e2e        # production build in a real browser
```

## Where things are

`apps/web` app · `packages/contracts` shared schemas · `packages/security` network and action policy · `packages/browser` locked-down sessions · `packages/jobs` queue runner · `workers/*` · `supabase/migrations` · `fixtures/demo-app` test-only app

Read [architecture](docs/architecture.md), [contracts and ownership](docs/contracts.md), [quality rubric](docs/quality-rubric.md), [upstream reuse](docs/upstream-reuse.md) and [status](STATUS.md). Variable names are in `.env.example`; there are no values in the repo.
