# Upstream reuse

`mikejmorgan-ai/brag` is a fork of `latent-spaces/brag` (MIT, © 2026 Shunit Haviv Hakimi), reviewed at `51a7c5a`. Upstream is an agent skill that reads a project's source code and generates a 15–25 second animated launch video with HyperFrames. It has no accounts, storage, real-app recording or evidence. The review was read-only; none of its scripts were run.

| Component | Decision | Why |
|---|---|---|
| Hook → reveal → highlights → payoff structure | Adapt | A good opening rule for longer stories. The planner requires a hook but earns length from the workflow. |
| Reading-time rule (hold each line long enough to read) | Adapt | Becomes a minimum on-screen time in composition. |
| "Specific, not generic" copy rules and banned phrases | Adapt | Planner instructions. |
| Placeholder people, never real customer rows | Adapt | Same as our demo-account and masking policy. |
| Poster chosen as the best frame | Adapt | We choose it from a passed scene and don't replace frame 0. |
| Kenney interface sounds (CC0) | Candidate | Free of attribution. Only if a click sound improves a scored render. |
| Sascha Ende music (CC BY 4.0) | Reject for now | Every customer video would have to carry a credit. |
| 15–25 second limit | Reject | Our first target is 35–45 seconds for a four-step flow, 20–180 allowed. |
| HyperFrames composition and rendering | Reference only | Built for generated motion graphics. Our source is footage with recorded event timing. |
| Kokoro voice | Reference only | Open weights and a possible self-hosted option later. ElevenLabs is the chosen provider. |
| Model detection, plugin manifests, docs site, examples | Reject | Specific to the skill's distribution. |

No upstream code or media is in the product tree. The full upstream tree stays in history at the tag `upstream-base`. If code is copied later, keep the MIT notice with it (`LICENSE.upstream`).
