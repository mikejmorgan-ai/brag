# Private preview

| Part | Where | How it updates |
|---|---|---|
| Database, files, sign-in | Supabase | migrations in `supabase/migrations` |
| Site (`apps/web`) | Vercel, public at brag.aiventureholdings.com | pushes to `main` |
| `ai`, `browser`, `media` workers | one Cloudflare container (`standard-2`) | the **deploy workers** GitHub Action |

Repository secrets the action needs: `CLOUDFLARE_API_TOKEN` (the "Edit Cloudflare Workers" template plus
Containers edit), `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`.
Optional repository variables: `SUPABASE_URL`, `BRAG_LLM_PROVIDER`, `BRAG_LLM_MODEL`, `BRAG_TTS_MODEL`.

Anyone can sign up. Accounts not listed in `private.invites` get two videos.

Sign-in settings in Supabase: Site URL `https://brag.aiventureholdings.com`, redirect URL `.../auth/callback`, and the
"Magic Link" and "Confirm signup" email links set to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`.
Email to people outside the Supabase team needs custom SMTP. Google sign-in needs the Google provider plus
`NEXT_PUBLIC_GOOGLE_AUTH=1` on the site.
