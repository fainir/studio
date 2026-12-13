/**
 * Hot, the order every surface that offers designs shares (#5675, catalogue/design-hot.ts and design-priority.ts): a
 * theme's rating lifted for a few weeks after it launched, the featured designs still leading, worked out at an injected
 * clock. And Top picks, by rating alone.
 */
import { describe, expect, it } from 'vitest';
import { HOT_DAYS, HOT_LIFT, hotLift, hotScore } from '@catalogue/design-hot';
import { compareDesigns, designRanks, sortByPriority, type DesignOrderOptions } from '@catalogue/design-priority';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-13T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

type Row = { theme: string; kit: string };
const rows = (...pairs: string[]): Row[] => pairs.map((p) => ({ theme: p.split('/')[0], kit: p.split('/')[1] }));
const names = (list: readonly Row[]) => list.map((r) => `${r.theme}/${r.kit}`);
type Ranked = { id: string; rating?: number; firstPublishedAt?: string };
const order = (themes: Ranked[], list: Row[], options: DesignOrderOptions = {}, featured: Row[] = []) =>
  names(sortByPriority(list, designRanks({ themes, featured }), (r) => r, { now: NOW, ...options }));

describe('how hot a theme is (#5675)', () => {
  it('lifts a theme most on the day it launches, easing to nothing over the window and staying there', () => {
    expect(hotLift(NOW, NOW)).toBe(HOT_LIFT);
    const lifts = [0, 1, 7, 14, 21, 27].map((d) => hotLift(NOW - d * DAY, NOW));
    for (let i = 1; i < lifts.length; i++) expect(lifts[i]).toBeLessThan(lifts[i - 1]);
    expect(lifts.at(-1)).toBeGreaterThan(0);
    expect(hotLift(NOW - HOT_DAYS * DAY, NOW)).toBe(0);
    expect(hotLift(NOW - 400 * DAY, NOW)).toBe(0);
    // No launch date, or a clock that isn't one, takes no lift.
    expect(hotLift(undefined, NOW)).toBe(0);
    expect(hotLift(Number.NaN, NOW)).toBe(0);
    expect(hotScore(8.5, undefined, NOW)).toBe(8.5);
    expect(hotScore(8.5, NOW, NOW)).toBe(8.5 + HOT_LIFT);
  });

  it('counts a launch date ahead of the clock as launching now, never a lift that grows', () => {
    for (const ahead of [1, 60_000, DAY, 30 * DAY, 1000 * DAY]) expect(hotLift(NOW + ahead, NOW)).toBe(HOT_LIFT);
    expect(hotScore(8, NOW + 365 * DAY, NOW)).toBe(hotScore(8, NOW, NOW));
  });
});

describe('the Hot order (#5675)', () => {
  const established = { id: 'established', rating: 9, firstPublishedAt: daysAgo(400) };
  const all = rows('established/one', 'fresh/one', 'fresh/two');

  it('puts a theme launched today and rated a little below the top one above it', () => {
    const fresh = { id: 'fresh', rating: 8.75, firstPublishedAt: daysAgo(0) };
    expect(order([established, fresh], all)).toEqual(['fresh/one', 'fresh/two', 'established/one']);
    // A theme's kits keep their own order, whichever way the themes come.
    expect(order([fresh, established], rows('fresh/two', 'established/one', 'fresh/one'))).toEqual([
      'fresh/two',
      'fresh/one',
      'established/one'
    ]);
  });

  it('still lifts it above the top one two weeks on, a quarter of the lift left', () => {
    expect(hotLift(NOW - 14 * DAY, NOW)).toBe(HOT_LIFT / 4);
    const fresh = { id: 'fresh', rating: 8.75, firstPublishedAt: daysAgo(14) };
    expect(order([established, fresh], all)).toEqual(['fresh/one', 'fresh/two', 'established/one']);
  });

  it('puts the same pair back in rating order weeks later', () => {
    for (const days of [21, HOT_DAYS, 60]) {
      const fresh = { id: 'fresh', rating: 8.75, firstPublishedAt: daysAgo(days) };
      expect(order([fresh, established], all), `${days} days on`).toEqual(['established/one', 'fresh/one', 'fresh/two']);
    }
    // Once the lift has gone, two close ratings are apart again, exactly.
    const close = [
      { id: 'a', rating: 8.91, firstPublishedAt: daysAgo(HOT_DAYS) },
      { id: 'b', rating: 8.92, firstPublishedAt: daysAgo(500) }
    ];
    expect(order(close, rows('a/k', 'b/k'))).toEqual(['b/k', 'a/k']);
  });

  it('keeps a theme launched long ago and rated highly above a mediocre one launched last month, or today', () => {
    for (const days of [0, 10, 30]) {
      const mediocre = { id: 'fresh', rating: 6.5, firstPublishedAt: daysAgo(days) };
      expect(order([mediocre, established], all), `${days} days on`).toEqual(['established/one', 'fresh/one', 'fresh/two']);
    }
  });

  it('keeps the featured designs first, in their curated order, whatever their themes’ heat', () => {
    const themes = [
      { id: 'low', rating: 1, firstPublishedAt: daysAgo(500) },
      { id: 'fresh', rating: 8.75, firstPublishedAt: daysAgo(0) },
      established
    ];
    const featured = rows('low/two', 'established/one');
    const list = rows('established/one', 'fresh/one', 'low/one', 'low/two');
    expect(order(themes, list, {}, featured)).toEqual(['low/two', 'established/one', 'fresh/one', 'low/one']);
    // Among designs a search finds as closely as each other, the featured order steps aside for the heat.
    expect(order(themes, list, { featured: false }, featured)).toEqual(['fresh/one', 'established/one', 'low/one', 'low/two']);
  });

  it('keeps an unrated or undated theme on offer: an undated one by its rating, an unrated one after the rated', () => {
    const themes = [
      { id: 'new-unrated', firstPublishedAt: daysAgo(0) },
      { id: 'undated', rating: 8.8 },
      { id: 'fresh', rating: 8, firstPublishedAt: daysAgo(1) },
      { id: 'zero', rating: 0 },
      { id: 'unrated' }
    ];
    const list = rows('unrated/k', 'own/k', 'zero/k', 'fresh/k', 'undated/k', 'new-unrated/k');
    // A theme the catalogue doesn't list (installed from a file) comes last, still offered.
    expect(order(themes, list)).toEqual(['fresh/k', 'undated/k', 'zero/k', 'new-unrated/k', 'unrated/k', 'own/k']);
  });

  it('keeps the index order between equal heat, and is one order, never a cycle', () => {
    const themes = [
      { id: 'a', rating: 8, firstPublishedAt: daysAgo(400) },
      { id: 'u' },
      { id: 'b', rating: 8, firstPublishedAt: daysAgo(400) },
      { id: 'c', rating: 8.4, firstPublishedAt: daysAgo(500) }
    ];
    expect(order(themes, rows('b/k', 'u/k', 'a/k', 'c/k'))).toEqual(['c/k', 'a/k', 'b/k', 'u/k']);
    const ranks = designRanks({ themes, featured: [] });
    const list = rows('a/k', 'u/k', 'b/k', 'c/k');
    for (const x of list)
      for (const y of list)
        expect(Math.sign(compareDesigns(ranks, x, y, { now: NOW }))).toBe(-Math.sign(compareDesigns(ranks, y, x, { now: NOW })) || 0);
  });

  it('follows the clock it is given', () => {
    const fresh = { id: 'fresh', rating: 8.75, firstPublishedAt: daysAgo(0) };
    expect(order([established, fresh], all, { now: NOW })[0]).toBe('fresh/one');
    expect(order([established, fresh], all, { now: NOW + 40 * DAY })[0]).toBe('established/one');
  });
});

describe('the Top picks order (#5675)', () => {
  it('orders by rating alone: no featured designs leading, no lift for a new theme, the index order on a tie', () => {
    const themes = [
      { id: 'fresh', rating: 8.75, firstPublishedAt: daysAgo(0) },
      { id: 'low', rating: 1 },
      { id: 'top', rating: 9, firstPublishedAt: daysAgo(400) },
      { id: 'tie', rating: 8.75 },
      { id: 'unrated' }
    ];
    const list = rows('unrated/k', 'low/k', 'tie/k', 'fresh/k', 'top/k', 'own/k');
    expect(order(themes, list, { order: 'top' }, rows('low/k'))).toEqual(['top/k', 'fresh/k', 'tie/k', 'low/k', 'unrated/k', 'own/k']);
  });
});
