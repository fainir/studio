import { describe, expect, it } from 'vitest';
import type { PostImportPreviewPost } from '@shared/api';
import { detailsSwitchLabel, heldDraftsSentence, namesTerms } from '../../src/renderer/src/lib/post-import-summary';

describe('the post import review’s held drafts', () => {
  it('says nothing when none are held', () => {
    expect([heldDraftsSentence(0, 0, false), heldDraftsSentence(2, 0, false), heldDraftsSentence(2, 0, true)]).toEqual(['', '', '']);
  });

  it('counts the posts held on import, apart from the source’s own drafts', () => {
    expect(heldDraftsSentence(1, 1, false)).toBe('SiteOrigin Studio kept one post as a draft.');
    expect(heldDraftsSentence(3, 1, false)).toBe('SiteOrigin Studio kept one post as a draft.');
    expect(heldDraftsSentence(3, 2, false)).toBe('SiteOrigin Studio kept 2 posts as drafts.');
    expect(heldDraftsSentence(3, 3, false)).toBe('SiteOrigin Studio kept 3 posts as drafts.');
  });

  it('says which WordPress drafts were published on the old site', () => {
    expect(heldDraftsSentence(1, 1, true)).toBe('The draft was published on the old site.');
    expect(heldDraftsSentence(3, 3, true)).toBe('All 3 drafts were published on the old site.');
    expect(heldDraftsSentence(3, 1, true)).toBe('One of the drafts was published on the old site.');
    expect(heldDraftsSentence(3, 2, true)).toBe('2 of the drafts were published on the old site.');
  });
});

describe('the post import review’s post lines', () => {
  const line = (more: Partial<PostImportPreviewPost>) => ({ categories: [], tags: [], ...more }) as unknown as PostImportPreviewPost;

  it('counts the terms of a WordPress site’s own taxonomies as details to show (#6153)', () => {
    const plain = line({});
    const suburb = line({ groupings: [{ label: 'Neighbourhood', terms: ['Muizenberg'] }] });
    expect([plain, suburb, line({ groupings: [{ label: 'Neighbourhood', terms: [] }] }), line({ tags: ['news'] })].map(namesTerms)).toEqual(
      [false, true, false, true]
    );
    expect(detailsSwitchLabel([plain, line({ categories: ['News'] })])).toBe('Show old addresses, pictures, categories and tags');
    expect(detailsSwitchLabel([plain, suburb])).toBe('Show old addresses, pictures, categories, tags and other groupings');
  });
});
