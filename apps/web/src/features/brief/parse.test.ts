import { describe, expect, it } from "vitest";
import { parseBrief } from "./parse";
import { COMPANY_PROMPT } from "./prompt";

const answer = `## 1. PITCH
**One line**
Harbor keeps contacts in one place.
---
## 2. PROJECT
**Project name**
Harbor walkthrough
**Your app's web address**
https://app.harbor.example
**Who is it for?** (about 30 chars)
Owners of small firms
- What should the video show? (under 1000 characters): Open contacts, click Add, save
**What should viewers understand or do?**
That adding a contact takes seconds.
**Features to emphasize**
\`\`\`
Fast add
Search
\`\`\`
**Features or pages to leave out**
- Billing
**Call to action**: "Try Harbor today"
**Target length**
45 seconds
**Tone**
Friendly
**Pronunciation**
Harbor = HAR-ber
## 3. BRAND KIT
**Brand kit name**
Harbor
- Accent: **#1658cd** (links)
- Background color: #FAFAF7
- Text color: #1B2B6B
- Contrast check: text #000000 on white
**Opening line** (20 chars)
Every contact, one place.
**Closing line**
UNKNOWN
**Logo**
https://harbor.example/logo.png
## 4. SCRIPT AND RECORDING GUIDE
### Scene 1: The problem
- **What this scene shows:** The home page.
- **Start at:** https://app.harbor.example/ (signed out)
- **Steps to follow:**
  1. Show the top of the page.
  2. Scroll down.
- **Narration:** "Contacts get lost."
- **On-screen labels:** "One place", "Free"
### Scene 2
Title: The result
Narration: There it is.
## 6. CHECK BEFORE RECORDING
- Scene 9: not a scene`;

describe("parseBrief", () => {
  const r = parseBrief(answer);
  it("reads the project", () => {
    expect(r).toMatchObject({ name: "Harbor walkthrough", applicationUrl: "https://app.harbor.example", audience: "Owners of small firms", primaryWorkflow: "Open contacts, click Add, save",
      objective: "That adding a contact takes seconds.", featuresEmphasize: ["Fast add", "Search"], featuresExclude: ["Billing"], callToAction: "Try Harbor today",
      durationSeconds: 45, tone: "friendly", pronunciations: [{ from: "Harbor", to: "HAR-ber" }] });
  });
  it("reads the brand kit and reports unknowns", () => {
    expect(r.brand).toEqual({ name: "Harbor", primaryColor: "#1658CD", backgroundColor: "#FAFAF7", textColor: "#1B2B6B", openingLine: "Every contact, one place.", closingLine: "", logoUrl: "https://harbor.example/logo.png" });
    expect(r.unknown).toContain("Closing line");
  });
  it("reads the scenes", () => {
    expect(r.scenes).toEqual([
      { title: "The problem", goal: "The home page.", startUrl: "https://app.harbor.example/", steps: ["Show the top of the page.", "Scroll down."], narration: "Contacts get lost.", labels: ["One place", "Free"] },
      { title: "The result", goal: "The result", startUrl: "", steps: ["Rest on this page"], narration: "There it is.", labels: [] },
    ]);
  });
  it("leaves everything empty for unrelated text, and for the unanswered prompt's colors and scenes", () => {
    expect(parseBrief("hello")).toMatchObject({ name: "", brand: null, scenes: [], unknown: [] });
    expect(parseBrief(COMPANY_PROMPT)).toMatchObject({ brand: null, scenes: [] });
  });
});
