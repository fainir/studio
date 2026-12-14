import { describe, expect, it } from 'vitest';
import {
  absentTypes,
  absentTypesAdvice,
  absentTypesOnly,
  absentTypesSaid,
  featuredLeftNote,
  isFeaturedLeftNote,
  isPicturesNotFoundNote,
  picturesNotFoundNote
} from '@shared/post-import-notes';

// The review lists the pictures left out once, by file, and leaves these notes off each post's row (#5953): it must know
// them by the same words the plan writes, and no other note.
describe('post import picture notes', () => {
  it('recognises the notes the plan writes, for one picture or several, wherever they were looked for', () => {
    for (const note of [
      picturesNotFoundNote(1, 'the chosen folder'),
      picturesNotFoundNote(3, 'the backup'),
      picturesNotFoundNote(12, 'the export’s folder')
    ])
      expect(isPicturesNotFoundNote(note)).toBe(true);
    expect(picturesNotFoundNote(1, 'the chosen folder')).toBe('A picture it shows was not found in the chosen folder, so it was left out.');
    expect(picturesNotFoundNote(2, 'the backup')).toBe('2 pictures it shows were not found in the backup, so they were left out.');
    expect(isFeaturedLeftNote(featuredLeftNote('https://old.example/a.jpg', 'it is not in the chosen folder'))).toBe(true);
  });

  it('knows no other note as one of them', () => {
    for (const note of [
      'Removed a script.',
      'Left out 1 of a gallery’s 2 pictures: the export does not include it. Export All content to bring pictures’ details along.',
      'Its featured picture was left out: the export does not include it. Export All content to bring pictures’ details along.',
      'A picture of its Page Builder sections was left out: it was not found in the chosen folder.',
      'Its featured picture’s description was shortened to 125 characters.'
    ]) {
      expect(isPicturesNotFoundNote(note)).toBe(false);
      expect(isFeaturedLeftNote(note)).toBe(false);
    }
  });
});

describe('the WordPress menus’ links to post types the export has none of (#6203)', () => {
  it('groups the links by type, in the order they come, and counts none when every type is there', () => {
    expect(absentTypes([undefined, undefined])).toEqual([]);
    expect(absentTypes(['letting_team', undefined, 'rental', 'letting_team'])).toEqual([
      { type: 'letting_team', links: 2 },
      { type: 'rental', links: 1 }
    ]);
  });

  it('names the one type and how many links went to it, never how many items it had', () => {
    expect(absentTypesSaid([{ type: 'letting_team', links: 3 }])).toBe(
      '3 menu links go to “letting_team” items, and this export has none of that type, so they are left out.'
    );
    expect(absentTypesSaid([{ type: 'page', links: 1 }])).toBe(
      'A menu link goes to a “page” item, and this export has none of that type, so it is left out.'
    );
    expect(absentTypesSaid(absentTypes(['a', 'b']))).toBe(
      'Menu links to items of 2 post types are left out: this export has none of them.'
    );
  });

  it('says how to export a custom type, and asks only for All content when WordPress’s own types are missing', () => {
    const custom = absentTypesAdvice(absentTypes(['letting_team', 'page', 'rental']));
    expect(custom).toContain('Can Export');
    expect(custom).toContain('allow “letting_team” and “rental” to be exported, then export All content again');
    expect(custom).toContain('backup');
    expect(custom).not.toContain('“page”');
    for (const own of [absentTypesAdvice(absentTypes(['page'])), absentTypesAdvice(absentTypes(['post', 'page']))])
      expect(own).toBe('An export of only some of the content leaves them out: export All content to bring them.');
  });

  it('says what an export with nothing else to import is missing', () => {
    expect(absentTypesOnly(absentTypes(['letting_team']))).toMatch(
      /^Its menus link to “letting_team” items, and it has none of that type\. WordPress leaves a post type out/
    );
  });
});
