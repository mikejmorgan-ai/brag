# Product direction

Brag is a free walkthrough video generator for SaaS founders, from AI Venture Holdings, at brag.aiventureholdings.com. A finished video can also be submitted for funding review, so every company is seen in the same format.

## Requirement

Product address, authorized demo access and an approved use case and storyboard go in. Brag navigates and clicks through the app, records the workflow, narrates it and renders the finished video. A customer having to record their own screen is not the intended core experience.

## What works today

1. **Address.** The founder enters their app's address and what the video should show.
   The founder can also copy Brag's prompt into their own AI and paste or upload the answer, which fills the form, offers a brand kit and saves its script as a first draft. A beta voice box turns spoken wishes into text ("surprise me" is allowed).
Before Brag writes a script it takes a quick look at the app's public pages, with fixed rules and no AI: errors, broken links, filler text and starter templates. If something looks unfinished it says so and waits for the founder's go-ahead. It never blocks, and it doesn't judge design or anything behind a sign-in.

2. **Outline and script.** Brag reads the public pages and drafts scenes: steps to perform, narration to be spoken, what viewers see. Everything is editable. Apps behind a login, or no AI provider, means writing it by hand from a clear starting outline.
3. **Footage.** Today only the temporary fallback below exists. Brag does not yet drive or record an app.
4. **Voice and finish.** Brag generates narration, fits it to the footage, adds framing, captions and brand, and renders 1920 × 1080.
5. **Export and share.** Download, or submit for funding review with explicit consent.

While it is new, automatic recording is open to invited accounts only.

## Temporary fallback

The founder records their own screen with cues, or uploads footage, one scene at a time. It stays available afterwards as an option. It never counts as meeting the requirement above.

## Being built

One approved workflow, executed and recorded by Brag (`mode: "automated"`, `rehearse_scene`, `capture_scene`): demo sign-in, navigate, click and fill, expected-result checks, and clear blocked states. Brag never bypasses a sign-in wall, CAPTCHA or MFA.

## Later

AI drafting of the actions, longer multi-workflow videos, masking.

## Rules that follow from this

- The founder's voice is never in the video: narration is generated. The vision box keeps only the words, not the audio.
- Guided footage is the founder's own. Brag verifies the file, not the app's behavior, and says so.
- Zooms on guided footage come from focus areas the founder sets or accepts. Nothing pretends to know where they clicked.
- AI Venture Holdings sees a video only after it's submitted, only that video, and only until it's withdrawn. The page never implies funding is likely.
- Free means limited: `DAILY_LIMITS`, enforced in the database.
- Brag only performs actions the user approved, and only changes data through controls the user authorized by name.
