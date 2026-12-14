import { describe, expect, it } from 'vitest';
import { lostFiles, lostFilesAdvice } from '../../src/shared/post-import-files';

const row = (post: string, ref: string, picture: string, unaddable?: 'type') => ({
  post,
  ref,
  picture,
  problem: 'it is a .vtt file, which is not a kind of file the library takes',
  file: true as const,
  ...(unaddable ? { unaddable } : {})
});

describe('the files a posts import leaves out (#6194)', () => {
  it('is one file however many pages link to it, told apart by which file it is rather than its name', () => {
    const rows = [
      row('Archive files', '/wp-content/uploads/a/captions.vtt', 'path:uploads/a/captions.vtt', 'type'),
      row('The signal room', 'https://old.example/wp-content/uploads/a/captions.vtt', 'path:uploads/a/captions.vtt', 'type'),
      row('The signal room', '/wp-content/uploads/b/captions.vtt', 'path:uploads/b/captions.vtt', 'type'),
      { post: 'Bread', ref: 'loaf.jpg', problem: 'it is not in the chosen folder' }
    ];
    expect(lostFiles(rows).map((f) => [f.name, f.posts, f.unaddable])).toEqual([
      ['captions.vtt', ['Archive files', 'The signal room'], 'type'],
      ['captions.vtt', ['The signal room'], 'type']
    ]);
  });

  it('keeps two pages of one title as two uses, and one page linking twice as one', () => {
    const at = (item: string, ref: string) => ({ ...row('Archive', ref, 'path:a.vtt', 'type'), item });
    expect(lostFiles([at('pg_1', 'a.vtt'), at('pg_1', './a.vtt'), at('pg_2', 'a.vtt')])).toMatchObject([
      { posts: ['Archive', 'Archive'], ref: 'a.vtt', reason: 'it is a .vtt file, which is not a kind of file the library takes' }
    ]);
  });

  it('sends only a file Assets takes to Assets', () => {
    expect(lostFilesAdvice(1, 0)).toContain('to Assets');
    expect(lostFilesAdvice(0, 1)).toMatch(/^Assets can’t take this file.*host it somewhere else/);
    expect(lostFilesAdvice(0, 1)).not.toContain('to Assets');
    expect(lostFilesAdvice(0, 2)).toMatch(/^Assets can’t take these files.*host them somewhere else/);
    expect(lostFilesAdvice(2, 1)).toMatch(/to Assets.*the one marked “Not for Assets”/);
  });
});
