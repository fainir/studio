/**
 * Entries a sync wrote without a picture that would not load (#6238): read from the entries themselves, whose stamp says
 * so until a sync brings the picture or the source no longer shows one, so a synced collection's list marks every one
 * of them and its note names them after the sync's notification has gone, after an undo and after a reopening.
 */
import { describe, expect, it } from 'vitest';
import type { Collection, EntryDoc } from '@shared/types';
import { entriesWithoutPicturesText, INCOMPLETE_SYNC, MISSING_PICTURE, syncedWithoutPicture } from '@shared/sources';
import { postRows } from '../../src/renderer/src/lib/posts';

const HASH = `sha256:${'a'.repeat(64)}`;
const entry = (id: string, title: string, contentHash: string, sourceId = 'ghost'): EntryDoc =>
  ({
    id,
    title,
    slug: id,
    draft: false,
    publishedAt: '2026-12-01',
    body: [],
    source: { sourceId, externalId: id, syncedAt: '2026-12-14T09:00:00.000Z', contentHash }
  }) as unknown as EntryDoc;
const collection = (entries: EntryDoc[], sourceId: string | null = 'ghost'): Collection =>
  ({
    settings: { id: 'stories', name: 'Stories', ...(sourceId ? { sourceId } : {}) },
    entries: Object.fromEntries(entries.map((e) => [e.id, e])),
    order: entries.map((e) => e.id)
  }) as unknown as Collection;

describe('entries synced without a picture', () => {
  const cafe = entry('en_cafe', 'The cafe at No. 17', `${INCOMPLETE_SYNC}0123456789abcdef:${HASH}`);
  const plain = entry('en_plain', 'No cover here', HASH);

  it('are the entries stamped so by the collection’s own source, never a story that has no picture', () => {
    const c = collection([cafe, plain]);
    expect(syncedWithoutPicture(c, cafe)).toBe(true);
    expect(syncedWithoutPicture(c, plain)).toBe(false);
    // Detached, the entries are local ones: nothing syncs them again, so none is marked.
    expect(syncedWithoutPicture(collection([cafe], null), cafe)).toBe(false);
    // Stamped by a source the collection is no longer synced from.
    expect(syncedWithoutPicture(collection([cafe], 'notion'), cafe)).toBe(false);
    // Only a stamp that starts so: a record's hash that holds the word elsewhere is no stamp.
    expect(syncedWithoutPicture(c, entry('en_odd', 'Odd', `sha256:${INCOMPLETE_SYNC}${'b'.repeat(52)}`))).toBe(false);
    // A local entry, with no source at all.
    expect(syncedWithoutPicture(c, { source: undefined })).toBe(false);
  });

  it('are marked in the list, every one of them, and named in words with the mark the list shows', () => {
    const bakery = entry('en_bakery', 'The bakery', `${INCOMPLETE_SYNC}fedcba9876543210:${HASH}`);
    const rows = postRows(collection([cafe, plain, bakery]), '', 'title');
    expect(rows.filter((r) => r.missingPicture).map((r) => r.id)).toEqual(['en_bakery', 'en_cafe']);
    expect(rows.find((r) => r.id === 'en_plain')).not.toHaveProperty('missingPicture');
    expect(MISSING_PICTURE).toBe('Missing picture');
    expect(entriesWithoutPicturesText({ records: 1, titles: ['The cafe at No. 17'] })).toBe(
      '“The cafe at No. 17” was synced without a picture that could not be brought in, and is marked “Missing picture” in the list. Each sync tries again while the source still has its record: if it is still left out, check it loads at the source and is a JPEG, PNG, WebP, GIF or AVIF image.'
    );
    expect(entriesWithoutPicturesText({ records: 4, titles: ['A', 'B', 'C'] })).toMatch(
      /^“A”, “B”, “C” and 1 more were synced without pictures that could not be brought in, and are marked “Missing picture” in the list\. Each sync tries again while the source still has their records: if they are still left out, check they load/
    );
  });
});
