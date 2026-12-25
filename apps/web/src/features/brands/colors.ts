/**
 * Reads a site's own colors out of its stylesheets: the design tokens most sites declare as
 * CSS variables (--primary, --background, --foreground and the like). Stylesheets are data.
 */
export interface Swatch { hex: string; role: string }
export interface SiteColors {
  accent: string | null; background: string | null; text: string | null;
  /** True only when the accent is one the site names as its primary or brand color. */
  certain: boolean;
  /** Every color offered, each as the site declares it. */
  candidates: Swatch[];
  fonts: string[];
}

const byte = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");
const toHex = (r: number, g: number, b: number) => `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase();
const amount = (v: string, full: number) => (v.endsWith("%") ? (parseFloat(v) / 100) * full : parseFloat(v));

function fromHsl(h: number, s: number, l: number): string {
  const f = (n: number) => { const k = (n + h / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return toHex(f(0), f(8), f(4));
}
function fromOklch(L: number, C: number, H: number): string {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  return toHex(gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
}

/** One CSS color as #RRGGBB. Takes hex, rgb, hsl, oklch and the bare "220 14% 4%" form. */
export function cssColor(value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s*!important$/, "");
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1];
  if (hex) return `#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`.toUpperCase();
  const call = /^(rgb|hsl|oklch)a?\(([^()]*)\)$/.exec(v);
  const parts = (call?.[2] ?? v).split("/")[0]!.split(/[\s,]+/).filter(Boolean);
  if (parts.length < 3 || !parts.slice(0, 3).every((p) => /^-?(\d+|\d*\.\d+)(%|deg)?$/.test(p))) return null;
  const [x, y, z] = parts as [string, string, string];
  if (call?.[1] === "rgb") return toHex(amount(x, 255), amount(y, 255), amount(z, 255));
  if (call?.[1] === "oklch") return fromOklch(amount(x, 1), amount(y, 0.4), parseFloat(z));
  // hsl(), or the bare triplet, which needs both percent signs to be told apart from other numbers.
  return y.endsWith("%") && z.endsWith("%") ? fromHsl(((parseFloat(x) % 360) + 360) % 360, parseFloat(y) / 100, parseFloat(z) / 100) : null;
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export function contrast(a: string, b: string): number {
  const lum = (h: string) => { const [r, g, bl] = channels(h).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!; };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}
/** Grays, near-blacks and near-whites are page colors, not a brand's accent. */
const colorful = (hex: string) => Math.max(...channels(hex)) - Math.min(...channels(hex)) >= 0.2;

/** Drops the "if the visitor prefers dark" blocks, which would otherwise override a light page. */
function withoutDarkMedia(css: string): string {
  let out = "", from = 0;
  for (const m of css.matchAll(/@media[^{}]*prefers-color-scheme\s*:\s*dark[^{}]*\{/gi)) {
    if (m.index < from) continue;
    let depth = 1, i = m.index + m[0].length;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    out += css.slice(from, m.index);
    from = i;
  }
  return out + css.slice(from);
}

const PRIMARY = ["primary", "color-primary", "brand", "color-brand", "brand-primary", "primary-color", "brand-color"];
const OTHER_ACCENTS = ["accent", "color-accent", "accent-color", "secondary", "color-secondary"];
const BACKGROUNDS = ["background", "color-background", "background-color", "bg", "color-bg", "bg-color"];
const TEXTS = ["foreground", "color-foreground", "text", "color-text", "text-color", "fg"];
const SURFACES = ["card", "color-card", "surface", "color-surface"];
const MUTED = ["muted-foreground", "color-muted-foreground", "text-muted"];
const NOT_A_FONT = /^(inherit|initial|unset|revert|serif|sans-serif|monospace|cursive|fantasy|system-ui|-apple-system|blinkmacsystemfont|ui-[a-z-]+|emoji|math|var\(.*|segoe ui.*|apple color emoji|noto color emoji|helvetica neue|helvetica|arial|roboto mono|menlo|monaco|consolas|liberation mono|courier new|sfmono-regular)$/i;

/** Colors on buttons and links, where a brand color shows. Page fills are left out on purpose. */
function onControls(css: string, read: (v: string) => string | null): string[] {
  const count = new Map<string, number>();
  for (const rule of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (!/(^|[\s,>])(a|button)\b|\.(btn|button|cta)\b|\[role=["']?button/i.test(rule[1]!)) continue;
    for (const d of rule[2]!.matchAll(/(?:^|;)\s*(?:background(?:-color)?|color|border-color)\s*:\s*([^;]+)/gi)) {
      const c = read(d[1]!.trim());
      if (c && colorful(c)) count.set(c, (count.get(c) ?? 0) + 1);
    }
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

function fontsIn(css: string, vars: Map<string, string>): string[] {
  const declared = [vars.get("--font-sans"), vars.get("--font-heading"), vars.get("--font-display"), ...[...css.matchAll(/(?<![\w-])font-family\s*:\s*([^;}]+)/gi)].map((m) => m[1])];
  const names = declared.flatMap((v) => { const n = v?.split(",")[0]?.trim().replace(/^["']|["']$/g, ""); return n && n.length <= 40 && !NOT_A_FONT.test(n) ? [n] : []; });
  return [...new Set(names)].slice(0, 3);
}

export function siteColors(html: string, stylesheets: string[]): SiteColors {
  const root = /<html\b[^>]*>/i.exec(html)?.[0] ?? "";
  const dark = /class\s*=\s*["'][^"']*\bdark\b|data-(theme|mode)\s*=\s*["']dark["']/i.test(root);
  const inline = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]!);
  const css = withoutDarkMedia([...stylesheets, ...inline].join("\n").slice(0, 3_000_000).replace(/\/\*[\s\S]*?\*\//g, ""));

  const base = new Map<string, string>(), themed = new Map<string, string>();
  for (const rule of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selectors = rule[1]!.split(",").map((s) => s.trim().toLowerCase());
    const into = dark && selectors.some((s) => /^(:root|html)?(\.dark|\[data-(theme|mode)=["']?dark["']?\])$/.test(s)) ? themed
      : selectors.some((s) => s === ":root" || s === "html" || s === "body" || s === ":host") ? base : null;
    if (!into) continue;
    for (const d of rule[2]!.split(";")) {
      const at = d.indexOf(":");
      if (at > 0) into.set(d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim());
    }
  }
  const vars = new Map([...base, ...themed]);
  const read = (value: string | undefined, depth = 0): string | null => {
    if (!value || depth > 3) return null;
    const ref = /^(?:(?:hsl|rgb|oklch)a?\(\s*)?var\(\s*(--[\w-]+)[^()]*\)/i.exec(value);
    if (!ref) return cssColor(value);
    const target = vars.get(ref[1]!.toLowerCase());
    const fn = /^(hsl|rgb|oklch)/i.exec(value)?.[1];
    // hsl(var(--x)) wraps a bare triplet; a full color in --x stands on its own.
    return read(target, depth + 1) ?? (fn && target ? cssColor(`${fn}(${target})`) : null);
  };
  const first = (names: string[], keep: (hex: string) => boolean = () => true) => {
    for (const n of names) { const c = read(vars.get(`--${n}`)); if (c && keep(c)) return c; }
    return null;
  };

  const background = first(BACKGROUNDS) ?? read(vars.get("background-color"));
  const text = first(TEXTS) ?? read(vars.get("color"));
  // A page pair is only useful if the text can be read on it.
  const pair = background && text && contrast(background, text) >= 4.5;
  const primary = first(PRIMARY, colorful), buttons = onControls(css, (v) => read(v));
  const accent = primary ?? buttons[0] ?? first(OTHER_ACCENTS, colorful);
  // Other colorful values the site declares, for the person to choose from.
  const declared = [...vars.keys()].filter((k) => k.startsWith("--") && !/^--(tw|chart|destructive|error|warn|success|info|sidebar|toast)/.test(k))
    .flatMap((k) => { const c = read(vars.get(k)); return c && colorful(c) ? [c] : []; });
  const offered: [string | null, string][] = [[accent, "Accent"], [background, "Background"], [first(SURFACES), "Surface"], [text, "Text"], [first(MUTED), "Muted text"],
    ...[...buttons, first(OTHER_ACCENTS, colorful), ...declared].map((c): [string | null, string] => [c, "Also used"])];
  const seen = new Set<string>();
  const candidates = offered.flatMap(([hex, role]) => (hex && !seen.has(hex) && seen.add(hex) ? [{ hex, role }] : [])).slice(0, 8);
  return { accent, background: pair ? background : null, text: pair ? text : null, certain: !!primary, candidates, fonts: fontsIn(css, vars) };
}
