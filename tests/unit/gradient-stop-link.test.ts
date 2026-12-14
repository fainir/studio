import { describe, expect, it } from 'vitest';
import { chosenAlpha, linkAt, linkOf } from '../../src/renderer/src/lib/stop-link';

// #5952: a stop that follows a site colour keeps following it at any opacity.
describe('gradient stops: a site colour at an opacity', () => {
  it('writes the colour alone when it is opaque, and mixed with transparent otherwise', () => {
    expect(linkAt('var(--so-color-ink)', 1)).toBe('var(--so-color-ink)');
    expect(linkAt('var(--so-color-ink)', 0.45)).toBe('color-mix(in srgb, var(--so-color-ink) 45%, transparent)');
    expect(linkAt('var(--so-color-ink)', 0.1234)).toBe('color-mix(in srgb, var(--so-color-ink) 12.3%, transparent)');
  });

  it('reads either form back as the colour it follows, with its opacity', () => {
    expect(linkOf('var(--so-color-ink)')).toEqual({ ref: 'var(--so-color-ink)', pct: 100 });
    expect(linkOf(' color-mix(in srgb, var(--so-color-ink) 45%, transparent) ')).toEqual({ ref: 'var(--so-color-ink)', pct: 45 });
    expect(linkOf(linkAt('var(--so-color-accent)', 0.5))).toEqual({ ref: 'var(--so-color-accent)', pct: 50 });
  });

  it('reads any other colour as not following one', () => {
    expect(linkOf('#14203080')).toBeNull();
    expect(linkOf('rgb(20 28 48 / 0.45)')).toBeNull();
    expect(linkOf('color-mix(in srgb, var(--so-color-ink) 45%, white)')).toBeNull();
    expect(linkOf('color-mix(in oklch, var(--so-color-ink) 45%, transparent)')).toBeNull();
  });

  it('keeps a see-through stop’s opacity for a site colour chosen for it, and takes the colour whole for a clear stop', () => {
    expect(chosenAlpha(0.45)).toBe(0.45);
    expect(chosenAlpha(1)).toBe(1);
    // A clear stop at 0% would stay clear: choosing a colour for it would change nothing.
    expect(chosenAlpha(0)).toBe(1);
    expect(chosenAlpha(undefined)).toBe(1);
    expect(chosenAlpha(Number.NaN)).toBe(1);
    expect(linkAt('var(--so-color-ink)', chosenAlpha(0))).toBe('var(--so-color-ink)');
  });

  it('mixes a see-through site colour at what the stop shows over what the colour has, so choosing it again keeps it', () => {
    // A colour at 50% chosen for a stop showing at 25%: mixed at half, and shown at 25% again.
    expect(chosenAlpha(0.25, 0.5)).toBe(0.5);
    // Chosen again for the stop it made (25% shown, the colour at 50%), it stays at half rather than halving again.
    expect(chosenAlpha(0.5 * 0.5, 0.5)).toBe(0.5);
    // An opaque stop, or one already as see-through as the colour, takes the colour whole.
    expect(chosenAlpha(1, 0.5)).toBe(1);
    expect(chosenAlpha(0.5, 0.5)).toBe(1);
    // A colour whose opacity can't be read counts as opaque; a wholly clear one is taken whole.
    expect(chosenAlpha(0.4, undefined)).toBe(0.4);
    expect(chosenAlpha(0.4, 0)).toBe(1);
  });
});
