/**
 * A stop that follows a site colour, as written: the colour itself (`var(--so-…)`), or the colour at an opacity
 * (`color-mix(in srgb, var(--so-…) 45%, transparent)`), so a see-through stop keeps following it (#5952).
 */
const MIXED_LINK = /^color-mix\(\s*in\s+srgb\s*,\s*(var\(--[\w-]+\))\s+(\d+(?:\.\d+)?)%\s*,\s*transparent\s*\)$/i;
export function linkOf(color: string): { ref: string; pct: number } | null {
  const text = color.trim();
  if (/^var\(--[\w-]+\)$/.test(text)) return { ref: text, pct: 100 };
  const m = MIXED_LINK.exec(text);
  return m ? { ref: m[1], pct: Number(m[2]) } : null;
}
/** A site colour at an opacity, as a stop writes it: the colour alone when it is opaque. */
export function linkAt(ref: string, alpha: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 10;
  return pct >= 100 ? ref : `color-mix(in srgb, ${ref} ${pct}%, transparent)`;
}
/**
 * The weight a site colour chosen for a stop is mixed at, so the stop shows as see-through as it did: its opacity over
 * the colour's own (a colour that is itself see-through needs less taking away), and never more than the whole colour.
 * A stop that is wholly clear (`transparent`, say) takes the colour whole, since kept at 0% choosing it would change
 * nothing; so does a stop or a colour whose opacity can't be read.
 */
export function chosenAlpha(stopAlpha: number | undefined, colorAlpha = 1): number {
  if (stopAlpha === undefined || !(stopAlpha > 0) || !(colorAlpha > 0)) return 1;
  return Math.min(1, stopAlpha / colorAlpha);
}
