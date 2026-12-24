# Private preview

| Part | Where | How it updates |
|---|---|---|
| Database, files, sign-in | Supabase | migrations in `supabase/migrations` |
| Site (`apps/web`) | Vercel, every address behind Vercel login | pushes to `main` |
| `ai`, `browser`, `media` workers | one Cloudflare container (`standard-2`) | the **deploy workers** GitHub Action |

Repository secrets the action needs: `CLOUDFLARE_API_TOKEN` (the "Edit Cloudflare Workers" template plus
Containers edit), `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`.
Optional repository variables: `SUPABASE_URL`, `BRAG_LLM_PROVIDER`, `BRAG_LLM_MODEL`, `BRAG_TTS_MODEL`.

Sign-up is limited to invited emails by a trigger in the hosted database (`private.invites`).
