import { estimateNarrationSeconds, type SceneSpec } from "@brag/contracts";

/** How many thumbnails a storyboard aims for. Longer scripts show one per scene; very short ones show what there is. */
export const PANEL_TARGET = 12;

export type Sketch = "open" | "click" | "type" | "view" | "close";
export interface Panel {
  scene: number; title: string; sketch: Sketch;
  /** What the voice says over this picture. Empty when the scene is silent. */
  says: string;
  /** What happens on screen while it's said. */
  action: string;
  label: string;
  seconds: number;
  startUrl: string;
}

export const sentences = (text: string) => text.split(/(?<=[.!?]["”']?)\s+/).map((s) => s.trim()).filter(Boolean);

/** Splits a list into `n` runs of nearly equal length, keeping order. */
function runs<T>(list: T[], n: number): T[][] {
  return Array.from({ length: n }, (_, i) => list.slice(Math.round((i * list.length) / n), Math.round(((i + 1) * list.length) / n)));
}

const sketchFor = (step: string): Sketch => /\b(type|enter|fill|search|write|paste)\b/i.test(step) ? "type" : /\b(click|press|choose|select|tap|add|save|open|go to)\b/i.test(step) ? "click" : "view";

/**
 * Cuts the script into thumbnails. Nothing is generated: every word and picture comes from the saved scenes,
 * so it costs nothing and can be redrawn after each change.
 */
export function storyboardPanels(scenes: readonly SceneSpec[], target = PANEL_TARGET): Panel[] {
  const said = scenes.map((s) => sentences(s.narration));
  const cuts = scenes.map(() => 1);
  // Give the next thumbnail to whichever scene has the most to say per picture.
  for (let total = scenes.length; total < target; total++) {
    let best = -1, most = 1;
    said.forEach((list, i) => { const per = list.length / cuts[i]!; if (cuts[i]! < list.length && per > most) { best = i; most = per; } });
    if (best < 0) break;
    cuts[best]!++;
  }
  return scenes.flatMap((s, i) => {
    const n = cuts[i]!, words = runs(said[i]!, n), steps = s.steps.length ? runs(s.steps, n) : [];
    return Array.from({ length: n }, (_, j): Panel => {
      const says = words[j]?.join(" ") ?? "", action = steps[j]?.join(". ") || s.steps[Math.min(j, s.steps.length - 1)] || s.goal;
      return {
        scene: i + 1, title: s.title, says, action, startUrl: s.start.url,
        sketch: i === 0 && j === 0 ? "open" : i === scenes.length - 1 && j === n - 1 ? "close" : sketchFor(action),
        label: s.onScreenText[j] ?? s.onScreenText[0] ?? "",
        seconds: says ? Math.max(1, Math.round(estimateNarrationSeconds(says))) : Math.max(1, Math.round(s.estimatedSeconds / n)),
      };
    });
  });
}
