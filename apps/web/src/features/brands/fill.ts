export interface BrandFields { name: string; openingLine: string; closingLine: string; primaryColor: string; backgroundColor: string; textColor: string }
export const DEFAULT_COLORS = { primaryColor: "#4C7DFF", backgroundColor: "#0F1216", textColor: "#F4F6FA" };
const COLORS = Object.keys(DEFAULT_COLORS) as (keyof typeof DEFAULT_COLORS)[];

/** Puts a website's suggestion into the form. A field is replaced only if it is empty or still holds what the
 *  last suggestion put there, so nothing typed, picked or saved is lost, and nothing from another website stays. */
export function fillFromSite<T extends BrandFields>(now: T, last: Partial<BrandFields>, next: BrandFields, isNew: boolean): T {
  const out = { ...now };
  for (const k of ["name", "openingLine", "closingLine"] as const) if (!now[k] || now[k] === last[k]) out[k] = next[k];
  // The three colors move together, and only a new brand takes them without being asked.
  if (isNew && COLORS.every((k) => now[k] === (last[k] ?? DEFAULT_COLORS[k]))) for (const k of COLORS) out[k] = next[k];
  return out;
}
