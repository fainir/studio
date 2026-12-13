import { describe, expect, it } from 'vitest';
import type { PerfRecord } from '../../src/shared/perf';
import { Trace } from '../../scripts/perf/results';
import { chainFor, themesScenario, type FixtureFacts } from '../../scripts/perf/scenarios';

const scenario = themesScenario(10_000);
const records = [
  ['scenario.start', {}],
  ['themes.open', { ms: 204, cards: 20 }],
  ['themes.rest', { images: 12 }],
  ['themes.jump', { ms: 54, cards: 16 }],
  ['themes.search', { ms: 16, cards: 1 }],
  ['themes.clear', { ms: 33, cards: 24 }],
  ['scenario.end', {}]
] as const;
const trace = records.map(([name, attrs], seq): PerfRecord => ({
  name,
  seq,
  t: seq * 300,
  proc: 'main',
  pid: 1,
  kind: 'mark',
  attrs: { scenario: scenario.name, ...attrs },
  c: { 'catalogue.images': 4 + seq * 5 }
}));
const measure = (rows: PerfRecord[]) => scenario.measure(new Trace(rows), {} as FixtureFacts);

describe('Browse themes benchmarks', () => {
  it('runs each catalogue in a launch of its own', () => {
    for (const size of [66, 1000, 10_000]) {
      const chain = chainFor([`themes${size}`]);
      expect(chain.map((s) => s.name)).toEqual(['launch', `themes${size}`]);
      expect(chain[1].themeCount).toBe(size);
    }
    expect(() => chainFor(['themes66', 'themes10000'])).toThrow(/on its own/);
  });

  it('reads input to pictured frame times and counts both the cards and the images asked for since launch', () => {
    const got = measure([{ ...trace[1], attrs: { scenario: 'themes66', cards: 66, ms: 123 } }, ...trace]);
    expect(got.missing).toEqual([]);
    expect(got.metrics).toEqual({
      'themes.open': { value: 204, unit: 'ms' },
      'themes.open.cards': { value: 20, unit: 'count' },
      'themes.open.images': { value: 12, unit: 'count' },
      'themes.open.requests': { value: 14, unit: 'count' },
      'themes.jump': { value: 54, unit: 'ms' },
      'themes.jump.cards': { value: 16, unit: 'count' },
      'themes.search': { value: 16, unit: 'ms' },
      'themes.clear': { value: 33, unit: 'ms' },
      'themes.clear.cards': { value: 24, unit: 'count' },
      'themes.mainStallMax': { value: 0, unit: 'ms' }
    });
  });

  it('fails on a missing step, reading or request counter', () => {
    for (const row of trace) expect(measure(trace.filter((r) => r !== row)).missing).toContain(row.name);
    expect(measure(trace.map((r) => ({ ...r, c: {} }))).missing).toContain('catalogue.images');
    expect(measure(trace.map((r) => ({ ...r, attrs: { ...r.attrs, ms: null } }))).missing).toContain('themes.search.ms');
  });
});
