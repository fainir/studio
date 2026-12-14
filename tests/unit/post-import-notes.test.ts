import { describe, expect, it } from 'vitest';
import { featuredLeftNote, isFeaturedLeftNote, isPicturesNotFoundNote, picturesNotFoundNote } from '@shared/post-import-notes';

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
