import { describe, expect, it } from 'vitest';
import { linkAt, linkOf } from '../../src/renderer/src/components/GradientEditor';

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
});
