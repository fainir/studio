/**
 * A website's light and dark palettes (TokensDoc `colorSchemeMode` and `darkOverrides`). The light palette is the
 * site's tokens as they always were; the dark one is the same tokens with the dark palette's own colours laid over
 * them, links followed within it. This module reads the mode, builds the dark palette's tokens, and makes a dark
 * palette from a light one the first time an author turns it on.
 */
import { COLOR_SCHEME_MODES, type ColorSchemeMode, type DarkColorValue, type TokenDef, type TokensDoc } from './types';
import { evaluatePairs, type ContrastPair } from './contrast';
import { oklabToRgb, parseColor, rgbToOklab, toHex6 } from './color';
import { validateStyleValue } from './styles';

/** The palette an editor shows or edits: the site's own (light), or the dark one beside it. */
export type PaletteScheme = 'light' | 'dark';

/** The site's mode, as one the editor knows: anything else is a single palette. */
export function colorSchemeMode(tokens: Pick<TokensDoc, 'colorSchemeMode'> | undefined): ColorSchemeMode {
  const mode = tokens?.colorSchemeMode;
  return mode && (COLOR_SCHEME_MODES as readonly string[]).includes(mode) ? mode : 'single';
}

/** Whether visitors can see the dark palette. */
export const hasDarkPalette = (tokens: Pick<TokensDoc, 'colorSchemeMode'> | undefined): boolean => colorSchemeMode(tokens) !== 'single';

const refOf = (v: unknown): string | null =>
  v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { token?: unknown }).token === 'string' && Object.keys(v).length === 1
    ? (v as { token: string }).token
    : null;

/**
 * A stored dark colour the palette can use: a colour editing accepts, or a link. Anything else (a hand edit) is left
 * out everywhere alike (the stylesheet, Site styles, the contrast check, the engine), and the colour shows its light
 * value.
 */
export function darkValue(v: unknown): DarkColorValue | null {
  const ref = refOf(v);
  if (ref) return { token: ref };
  return typeof v === 'string' && v.trim() && !validateStyleValue('color', v) ? v : null;
}

/**
 * The tokens as the dark palette has them: each colour with a dark value of its own takes it, and every other token
 * is as in `tokens` (the light palette). Only colour tokens can have a dark value.
 */
export function withDarkPalette(tokens: TokenDef[], dark: TokensDoc['darkOverrides']): TokenDef[] {
  if (!dark || typeof dark !== 'object') return tokens;
  return tokens.map((t) => {
    if (t.group !== 'color' || !Object.hasOwn(dark, t.id)) return t;
    const v = darkValue(dark[t.id]);
    return v === null ? t : { ...t, value: v };
  });
}

/**
 * How light each of the common colour roles is in a dark palette made from a light one (OKLab lightness), chosen so
 * every pair a theme sets against each other stays readable: dark grounds, light text, and a lightened brand with
 * dark text on it. A dark section stays dark, a step off the page.
 */
const DARK_ROLE_LIGHTNESS: Record<string, number> = {
  'color.background': 0.17,
  'color.surface': 0.21,
  'color.surface-alt': 0.25,
  'color.text': 0.94,
  'color.muted': 0.79,
  'color.brand': 0.78,
  'color.brand-strong': 0.85,
  'color.on-brand': 0.15,
  'color.accent': 0.8,
  'color.inverse': 0.19,
  'color.on-inverse': 0.94,
  'color.border': 0.42,
  'color.focus': 0.8,
  'color.error': 0.78,
  'color.error-on-inverse': 0.78
};

/**
 * The same roles in a light palette made from a dark one (#5771), as a light theme sets them (Foundation's own):
 * light grounds, dark text, a deep brand with light text on it, and a dark section that stays dark.
 */
const LIGHT_ROLE_LIGHTNESS: Record<string, number> = {
  'color.background': 0.985,
  'color.surface': 1,
  'color.surface-alt': 0.955,
  'color.text': 0.22,
  'color.muted': 0.48,
  'color.brand': 0.43,
  'color.brand-strong': 0.35,
  'color.on-brand': 1,
  'color.accent': 0.7,
  'color.inverse': 0.23,
  'color.on-inverse': 0.95,
  'color.border': 0.9,
  'color.focus': 0.55,
  'color.error': 0.5,
  'color.error-on-inverse': 0.78
};

/**
 * The most colourful a made colour gets (OKLCH chroma): in the dark, enough to keep the brand's hue, never a neon on
 * black; in the light, as colourful as a light theme's brand and error colours are.
 */
const MAX_CHROMA = { dark: 0.1, light: 0.16 } as const;

/** A colour token's CSS in `tokens`, links followed; null for a dangling or circular link. */
export function resolvedCss(tokens: readonly TokenDef[], id: string): string | null {
  const byId = new Map(tokens.map((t) => [t.id, t]));
  const seen = new Set<string>();
  for (let cur: string | null = id; cur;) {
    if (seen.has(cur)) return null;
    seen.add(cur);
    const v: unknown = byId.get(cur)?.value;
    const ref = refOf(v);
    if (!ref) return typeof v === 'string' && v.trim() ? v.trim() : null;
    cur = ref;
  }
  return null;
}

/** A colour's hue (radians) and chroma, or none for a colour that cannot be read. */
function hueOf(css: string | null): { h: number; c: number } | null {
  const rgb = css ? parseColor(css) : null;
  if (!rgb) return null;
  const [, a, b] = rgbToOklab(rgb);
  return { h: Math.atan2(b, a), c: Math.hypot(a, b) };
}

/** The colour at lightness `L` with the hue and (capped) chroma of `from`: a neutral grey when `from` is unknown. */
function madeColor(L: number, from: { h: number; c: number } | null, chroma: number): string {
  const c = from ? Math.min(from.c, chroma) : 0;
  const [r, g, b] = oklabToRgb(L, c * Math.cos(from?.h ?? 0), c * Math.sin(from?.h ?? 0));
  return toHex6({ r, g, b, a: 1 });
}

/** A theme colour of no known role: mirrored in lightness, so a light ground turns dark and dark ink turns light. */
const mirrored = (L: number) => Math.min(0.96, Math.max(0.12, 1.1 - L));

/**
 * A palette of the other kind made from `from`: each common colour role at the target's lightness, keeping the hue of
 * the colour it has now (the theme's, when the site's own cannot be read). Any other colour of the theme is mirrored
 * in lightness. In a dark palette, a colour that follows another keeps following it, where that still reads well; a
 * light palette is made of colours of its own, since a link kept from a dark design can leave the page dark or follow
 * a colour that cannot be checked. Colours of the site's own keep their value. The result is checked against the
 * theme's contrast pairs: when a kept link or a strong hue spoils one, the palette is made again without links, then
 * without hue; what still fails shows in Site styles. Pure
 * and deterministic, so the same palette always makes the same counterpart.
 */
function derivePalette(
  target: PaletteScheme,
  from: readonly TokenDef[],
  themeDefaults: readonly TokenDef[],
  pairs: readonly ContrastPair[]
): Record<string, DarkColorValue> {
  const roles = target === 'dark' ? DARK_ROLE_LIGHTNESS : LIGHT_ROLE_LIGHTNESS;
  const themeIds = new Set(themeDefaults.filter((t) => t.group === 'color').map((t) => t.id));
  const colors = from.filter((t) => t.group === 'color' && themeIds.has(t.id));
  const byId = new Map(colors.map((t) => [t.id, t]));
  /**
   * The lightness a theme colour gets: its role's, or its own (the theme's, when the site's cannot be read) mirrored.
   * None for one that cannot be read, or a translucent one (a scrim, an overlay), which keeps its value.
   */
  const lightness = (id: string): number | undefined => {
    if (Object.hasOwn(roles, id)) return roles[id];
    const rgb = parseColor(resolvedCss(from, id) ?? '') ?? parseColor(resolvedCss(themeDefaults, id) ?? '');
    return rgb && rgb.a >= 1 ? mirrored(rgbToOklab(rgb)[0]) : undefined;
  };
  const attempt = (keepLinks: boolean, chroma: number): Record<string, DarkColorValue> => {
    const out: Record<string, DarkColorValue> = {};
    for (const t of colors) {
      const L = lightness(t.id);
      if (L === undefined) {
        // A colour whose theme value follows the text around it (a secondary button's, #4184), given one of the site's
        // own that cannot be mirrored (a translucent one): in the palette made it follows the text there again, rather
        // than keep a colour made for the other palette's grounds.
        const theme = themeDefaults.find((d) => d.id === t.id)?.value;
        const own = resolvedCss(from, t.id) ?? '';
        if (typeof theme === 'string' && /\bcurrentcolor\b/i.test(theme) && !/\bcurrentcolor\b/i.test(own)) out[t.id] = theme;
        continue;
      }
      const ref = refOf(t.value);
      if (keepLinks && ref && themeIds.has(ref)) continue;
      out[t.id] = madeColor(L, hueOf(resolvedCss(from, t.id)) ?? hueOf(resolvedCss(themeDefaults, t.id)), chroma);
    }
    // A light palette keeps no links, but a colour of no known role that followed another (a badge's ink following a
    // dark section's) still matches it: it takes the colour made for the one at the end of its links, as a plain
    // colour. A common role keeps its own lightness, so the page never follows a dark section's colour.
    if (!keepLinks && target === 'light')
      for (const t of colors) {
        if (Object.hasOwn(roles, t.id) || !refOf(t.value)) continue;
        const seen = new Set<string>([t.id]);
        let at: string | null = refOf(t.value);
        while (at && themeIds.has(at) && !seen.has(at) && !Object.hasOwn(roles, at) && refOf(byId.get(at)?.value)) {
          seen.add(at);
          at = refOf(byId.get(at)?.value);
        }
        if (at && themeIds.has(at) && Object.hasOwn(out, at)) out[t.id] = out[at];
      }
    return out;
  };
  // The made colours laid over `from`, as the dark palette's are over the light one.
  const readable = (made: Record<string, DarkColorValue>) =>
    !evaluatePairs(withDarkPalette([...from], made), pairs).some((r) => r.status === 'fail');
  const chroma = MAX_CHROMA[target];
  const tries = [...(target === 'dark' ? [attempt(true, chroma)] : []), attempt(false, chroma), attempt(false, 0)];
  return tries.find(readable) ?? tries[tries.length - 1];
}

/** A dark palette made from the light one (see derivePalette): dark grounds, light text, the brand's hue kept. */
export function deriveDarkPalette(
  light: readonly TokenDef[],
  themeDefaults: readonly TokenDef[],
  pairs: readonly ContrastPair[] = []
): Record<string, DarkColorValue> {
  return derivePalette('dark', light, themeDefaults, pairs);
}

/**
 * A light palette made from a dark one (#5771), for a site whose own colours are already dark: light grounds, dark
 * text, the brand's hue kept. The same theme colours as deriveDarkPalette, so the two palettes cover the same ones.
 */
export function deriveLightPalette(
  dark: readonly TokenDef[],
  themeDefaults: readonly TokenDef[],
  pairs: readonly ContrastPair[] = []
): Record<string, DarkColorValue> {
  return derivePalette('light', dark, themeDefaults, pairs);
}

/** How light a palette's page background is (OKLab), links followed; none for one that is not a plain opaque colour. */
export function backgroundLightness(tokens: readonly TokenDef[]): number | null {
  const rgb = parseColor(resolvedCss(tokens, 'color.background') ?? '');
  return rgb && rgb.a >= 1 ? rgbToOklab(rgb)[0] : null;
}

/**
 * Whether a palette reads as dark: its page background is darker than mid grey (OKLab lightness under 0.5). A site
 * whose own colours do is offered a light palette made from them, its own kept as the dark one.
 */
export function paletteReadsDark(tokens: readonly TokenDef[]): boolean {
  const L = backgroundLightness(tokens);
  return L !== null && L < 0.5;
}
