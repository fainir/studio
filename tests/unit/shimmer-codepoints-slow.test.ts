/**
 * Every Unicode code point through Shimmer's tokenizer (#5773), against the reference's raw IDs for `x{code point}x`.
 * scripts/help-search/shimmer-reference.py records an FNV-1a digest of each block of 256 code points, so the fixture
 * stays small. A block that differs is named, so the code points can be found with the reference script. Slow: it
 * tokenizes 1.1 million texts.
 */
import { describe, expect, it } from 'vitest';
import { readShimmerTokenizer } from '../../src/shared/help-search/shimmer/tokenizer';
import codepoints from './fixtures/shimmer/codepoints.json';
import { tokenizerText } from './helpers/shimmer-reference';

/** FNV-1a over each ID's four little-endian bytes, with 0xFFFFFFFF after each code point's IDs. */
function digest(lists: number[][]): string {
  let h = 0x811c9dc5;
  for (const ids of lists) {
    for (const value of [...ids, 0xffffffff]) {
      for (const shift of [0, 8, 16, 24]) {
        h ^= (value >>> shift) & 0xff;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
  }
  return h.toString(16).padStart(8, '0');
}

describe('the Shimmer tokenizer on every code point', () => {
  it('gives the reference IDs in every block', () => {
    const tokenizer = readShimmerTokenizer(tokenizerText());
    expect(codepoints.blockSize).toBe(256);
    // A digest for every block of 256 code points but the eight of UTF-16 surrogates, which no text holds.
    expect(codepoints.digests).toHaveLength(0x1100);
    codepoints.digests.forEach((d, block) => expect(d !== '', `block ${block}`).toBe(block < 0xd8 || block > 0xdf));
    const differing: string[] = [];
    codepoints.digests.forEach((expected, block) => {
      if (!expected) return;
      const lists: number[][] = [];
      for (let cp = block * 256; cp < (block + 1) * 256; cp++) lists.push(tokenizer.encodeRaw(`x${String.fromCodePoint(cp)}x`));
      if (digest(lists) !== expected) differing.push(`U+${(block * 256).toString(16).toUpperCase().padStart(4, '0')}`);
    });
    expect(differing).toEqual([]);
  }, 120_000);
});
