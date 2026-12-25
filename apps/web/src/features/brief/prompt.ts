/** The prompt a founder pastes into their own AI. parse.ts reads the headings and labels it asks for, so change them together. */
export const COMPANY_PROMPT = `You are preparing everything I need to make a short product walkthrough video with Brag (brag.aiventureholdings.com). Brag turns my own screen recording into a narrated video. Your job is to gather the facts, write the pitch and script, and collect my brand assets.

FIRST, GATHER
Use everything you can reach: my website, app, repository, docs, pitch deck, brand guide and this conversation. If you can't find something, ask me for it in one short list, all at once. If you have no way to browse, ask me to paste the pages.

RULES
- Never invent anything. No made-up customers, quotes, numbers, awards or features. Write UNKNOWN where you can't confirm a fact.
- Mark each factual claim in the pitch with where you found it (a link or file).
- Only give a logo link you have opened and seen. Never guess an image address.
- Take colors from my brand guide, CSS or logo file, and say which. If you only estimated a color from a picture, say so.
- Use only demo or made-up data in anything that will be recorded. Never include passwords, keys or real customer information.
- Plain English. Short sentences. No hype words.

THEN GIVE ME THIS, with these exact headings, ready to copy into Brag. Stay within the character limits.

1. PITCH
- One line: what the product is and who it helps (under 120 characters)
- The problem (2 sentences)
- How the product solves it (2 sentences)
- Proof: up to 3 confirmed facts, each with its source, or "none confirmed yet"
- Why it matters now (1 sentence)

2. PROJECT
- Project name (under 80 characters)
- Your app's web address
- Who is it for? (under 500 characters)
- What should the video show? ONE task from start to result, as short steps separated by commas (under 1000 characters, 12 steps at most)
- What should viewers understand or do? (under 1000 characters)
- Features to emphasize (one per line, 20 at most, 160 characters each)
- Features or pages to leave out (same limits)
- Call to action (under 120 characters)
- Target length: 45 seconds unless the task truly needs more (20 to 180)
- Tone: one of "Clear and calm", "Confident", "Friendly", "Technical"
- Pronunciation: names a narrator might get wrong, as "Written = Spoken"

3. BRAND KIT
- Brand kit name
- Accent color, Background color, Text color, each as a 6-digit hex like #4C7DFF, with its source. Text on the background needs a contrast of at least 4.5 to 1; check it.
- Opening line (under 120 characters)
- Closing line (under 120 characters)
- Logo: direct link to the file. It must be PNG, JPEG or WebP, 2 MB or less, ideally with a transparent background. If I only have an SVG, tell me to export it as a PNG.
- Other brand links: website, press or media kit, brand guide, social profiles. Also list fonts if my brand guide names them.

4. SCRIPT AND RECORDING GUIDE
Five scenes: The problem, Where it starts, Do the task, The result, What to do next. About 90 spoken words in total for a 45-second video. For each scene:
- Title
- What this scene shows (under 500 characters)
- Start at (the full web address to have open)
- Steps to follow (one visible action each, 12 at most, under 200 characters each)
- Narration (what the voice says, in words a person would actually say)
- On-screen labels (optional, 3 at most, under 80 characters each)
The narration must match what is on screen during those steps.

5. FUNDING REVIEW (only if I want AI Venture Holdings to look at the video)
- Company name, website, contact name, contact email (ask me, don't guess)
- Stage: "Idea or prototype", "Launched, no revenue yet", "Earning revenue" or "Growing revenue"
- A note to the reviewers (under 2000 characters, confirmed facts only)

6. CHECK BEFORE RECORDING
- Everything marked UNKNOWN, and any claim I should confirm
- The demo account and sample data I should set up
- Anything private that could show on screen (notifications, other tabs, real names, keys)`;
