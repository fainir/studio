/**
 * The Shimmer reference fixtures (#5773), written by scripts/help-search/shimmer-reference.py from Model2Vec 0.13.0
 * and model2vec-rs 0.6.1, and the tolerance the adapter is held to.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import reference from '../fixtures/shimmer/reference.json';

export { reference };

export const ASSETS = join(__dirname, '../../../resources/help-search/shimmer');
export const tokenizerText = (): string => readFileSync(join(ASSETS, 'tokenizer.json'), 'utf8');

/** A fixture case's text: its `text`, or its `recipe`'s text repeated, then its tail. */
export function textOf(c: { text?: string; recipe?: { text: string; times: number; then: string } }): string {
  return c.text ?? c.recipe!.text.repeat(c.recipe!.times) + c.recipe!.then;
}

/**
 * Relative tolerances. The adapter computes each vector value in float32 in the reference's order, so the only
 * difference left is `pow`: JavaScript's double-precision `Math.pow` rounded to float32 against the platform's `powf`,
 * which may differ by one float32 unit (about 1.2e-7 relative) per call, and a value goes through two. Scores add
 * those products in double precision where SciPy adds them in float32, which over a query of many tokens adds a few
 * more units. Measured: 1.3e-7 for document values, 4e-8 for query values and 5.5e-8 for scores.
 */
export const VECTOR_TOLERANCE = 2e-6;
export const SCORE_TOLERANCE = 1e-5;

/** Exactly the same IDs, and each value within `relative` of the reference's (plus 1e-8 absolute). */
export function expectVector(
  actual: { ids: number[]; values: number[] },
  expected: { indices: number[]; values: number[] },
  label: string
): void {
  expect(actual.ids, label).toEqual(expected.indices);
  expect(actual.values, label).toHaveLength(expected.values.length);
  actual.values.forEach((value, i) => expectClose(value, expected.values[i], VECTOR_TOLERANCE, `${label} token ${actual.ids[i]}`));
}

export function expectClose(actual: number, expected: number, relative: number, label: string): void {
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThanOrEqual(1e-8 + relative * Math.abs(expected));
}
