# AI worker

Suggests ideas, drafts scripts and rewrites single scenes. It claims `plan_concepts`, `draft_storyboard` and `regenerate_scene` jobs. Brag works without it: founders can start from an outline written by rules.

## Environment

| Name | Needed | What it is |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Yes | Server access. Workers only |
| `BRAG_LLM_PROVIDER` | Yes | `anthropic`, `gemini`, `xai` or `deepseek` |
| `BRAG_LLM_MODEL` | Yes | The model to use. There is no default; the worker confirms it in the provider's model list |
| `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY` or `DEEPSEEK_API_KEY` | One | The key for the chosen provider |

Without a key the worker reports `missing_llm_credentials`; without a model, `model_not_configured`. If the provider can't be reached, the last known answer stands.

Run it from the repository root: `node --env-file=.env --import tsx workers/ai/src/main.ts`

## How an answer becomes a script

1. Page content goes to the model only in `input`, inside a block with a random name, with `<` escaped. The rules in `src/prompts.ts` never include it.
2. The model answers with short codes for pages and facts. Keys, addresses and evidence IDs come from Brag, so a model can't make one up.
3. `src/script/checks.ts` checks the result. The web app uses the same file while editing and at approval. A failed answer is asked for once more with the problems listed, then the job fails and nothing is saved.
4. A step counts as seen only when it uses a name Brag read in the app. Every other step is marked for the founder to confirm.

`src/providers/fixture.ts` is for tests. No setting selects it and it throws in production.
