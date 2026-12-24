import type { Brand } from "./types.ts";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hex = (c: number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i]! - v) * t)); };
/** The same color, some degrees around the wheel. */
export function shiftHue(color: string, degrees: number): string {
  const [r, g, b] = rgb(color).map((v) => v / 255) as [number, number, number], max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d === 0) return color;
  const h = (((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + degrees) % 360 + 360) % 360;
  return hex([5, 3, 1].map((n) => { const k = (n + h / 60) % 6; return (max - d * Math.max(0, Math.min(k, 4 - k, 1))) * 255; }));
}
export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const INK = "#0b0d10", PAPER = "#ffffff";
export const readableOn = (bg: string) => (contrast(INK, bg) >= contrast(PAPER, bg) ? INK : PAPER);
/** Keeps the brand hue but moves it away from the background until shapes can be told apart. */
export function visibleOn(color: string, bg: string, min: number): string {
  const toward = readableOn(bg);
  for (let t = 0; t <= 1; t += 0.1) { const c = mix(color, toward, t); if (contrast(c, bg) >= min) return c; }
  return toward;
}

export interface Theme { background: string; text: string; muted: string; accent: string; onAccent: string; light: boolean }
export const NEUTRAL = { primaryColor: "#4c7dff", backgroundColor: "#0f1216", textColor: "#f4f6fa" };
export function themeFor(brand: Brand | null): Theme {
  const b = brand ?? NEUTRAL;
  const text = contrast(b.textColor, b.backgroundColor) >= 4.5 ? b.textColor : readableOn(b.backgroundColor);
  const accent = visibleOn(b.primaryColor, b.backgroundColor, 3);
  return { background: b.backgroundColor, text, muted: visibleOn(mix(text, b.backgroundColor, 0.35), b.backgroundColor, 4.5), accent, onAccent: readableOn(accent), light: luminance(b.backgroundColor) > 0.4 };
}
