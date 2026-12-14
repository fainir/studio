/**
 * Terms of a synced collection (#6183): a sync files its read-only entries only under terms the collection has, so new
 * ones are added here, while a term synced entries are filed under, or whose archive a synced entry's text links to,
 * keeps its name and stays, since renaming or deleting it would rewrite those entries.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { syncedTermHolds } from '@engine/terms';
import { termsEmptyNote } from '@shared/content';
import { run } from './fixtures/seo-site';

function site(sourceId: string | null = 'ghost'): ProjectState {
  const s = run(
    createStarterState('business', 'Hearth Magazine', false),
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Community', termId: 'community' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Kept', termId: 'kept' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Spare', termId: 'spare' },
    { type: 'entry.create', collectionId: 'posts', entryId: 'en_one', title: 'One', publishedAt: '2026-05-01', draft: false }
  );
  const posts = s.collections.posts;
  const one = posts.entries.en_one;
  one.terms = { tags: ['community'] };
  one.body = [
    { type: 'p', spans: [{ text: 'kept', link: { type: 'collection', target: 'posts', term: { taxonomy: 'tags', id: 'kept' } } }] }
  ] as unknown as typeof one.body;
  if (sourceId) {
    posts.settings.sourceId = sourceId;
    one.source = { sourceId, externalId: '1', syncedAt: '2026-12-01T00:00:00.000Z', contentHash: 'h' };
  }
  return s;
}

describe('a synced collection’s terms (#6183)', () => {
  it('holds the terms its synced entries are filed under or link to, and nothing else', () => {
    expect([...syncedTermHolds(site(), 'posts', 'tags')]).toEqual([
      ['community', 'filed'],
      ['kept', 'linked']
    ]);
    expect(syncedTermHolds(site(), 'posts', 'categories').size).toBe(0);
    expect(syncedTermHolds(site(null), 'posts', 'tags').size).toBe(0);
    expect(syncedTermHolds(site(), 'missing', 'tags').size).toBe(0);
  });

  it('holds a term a synced entry of another collection links to', () => {
    const s = site(null);
    const posts = s.collections.posts;
    const one = posts.entries.en_one;
    s.collections.news = {
      settings: { ...posts.settings, id: 'news', name: 'News', route: '/news/', sourceId: 'feed', taxonomies: {} },
      entries: {
        en_one: {
          ...structuredClone(one),
          terms: {},
          source: { sourceId: 'feed', externalId: '1', syncedAt: '2026-12-01T00:00:00.000Z', contentHash: 'h' }
        }
      }
    } as unknown as ProjectState['collections'][string];
    expect([...syncedTermHolds(s, 'posts', 'tags')]).toEqual([['kept', 'linked']]);
  });

  it('names a term both filed and linked as filed, and holds nothing for links that unsynced text or a layout holds', () => {
    const both = site();
    both.collections.posts.entries.en_one.terms = { tags: ['kept'] };
    expect([...syncedTermHolds(both, 'posts', 'tags')]).toEqual([['kept', 'filed']]);

    // Local text in an unsynced collection linking to a synced collection's term changes nothing synced.
    const local = site();
    const posts = local.collections.posts;
    local.collections.notes = {
      settings: { ...posts.settings, id: 'notes', name: 'Notes', route: '/notes/', sourceId: undefined, taxonomies: {} },
      entries: {
        en_note01: {
          ...structuredClone(posts.entries.en_one),
          id: 'en_note01',
          terms: {},
          source: undefined,
          body: [
            {
              type: 'p',
              spans: [{ text: 'spare', link: { type: 'collection', target: 'posts', term: { taxonomy: 'tags', id: 'spare' } } }]
            }
          ]
        }
      }
    } as unknown as ProjectState['collections'][string];
    expect(syncedTermHolds(local, 'posts', 'tags').has('spare')).toBe(false);
  });

  it('adds a term to a synced collection, leaving its entries as they are, and refuses to rename or delete a held one', () => {
    const before = site();
    const added = applyOperations(before, [
      { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Restoration' }
    ]);
    expect(added.state.collections.posts.settings.taxonomies?.tags?.terms.restoration).toEqual({ label: 'Restoration' });
    expect(added.state.collections.posts.entries).toEqual(before.collections.posts.entries);
    for (const termId of ['community', 'kept'])
      expect(() =>
        applyOperations(before, [{ type: 'collection.renameTerm', collectionId: 'posts', taxonomyId: 'tags', termId, label: 'Other' }])
      ).toThrow(/synced from an external source/);
    expect(() =>
      applyOperations(before, [{ type: 'collection.removeTerm', collectionId: 'posts', taxonomyId: 'tags', termId: 'kept' }])
    ).toThrow(/synced from an external source/);
    // The engine lets a grouping's values go from synced entries (#2246), but the source still names the term, so its
    // next sync would fail on it: the terms manager holds it (syncedTermHolds) rather than offering that.
    expect(() =>
      applyOperations(before, [{ type: 'collection.removeTerm', collectionId: 'posts', taxonomyId: 'tags', termId: 'spare' }])
    ).not.toThrow();
  });

  it('says an empty grouping of a synced collection takes the terms its source names', () => {
    const s = site();
    expect(termsEmptyNote(s.collections.posts, { id: 'categories', label: 'Categories' })).toBe(
      'No categories yet. Add the ones its source names above, then sync again to file its posts under them.'
    );
  });
});
