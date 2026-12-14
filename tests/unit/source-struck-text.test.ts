/**
 * A connected source's struck-through words (#6241): an entry's text has no strikethrough, so a withdrawn price synced
 * as ordinary text reads as current beside its replacement. A sync writes it in words instead, and says which records
 * had any, so the author can check each.
 */
import { describe, expect, it } from 'vitest';
import { htmlRichText, type LinkRead } from '../../src/main/sources/richtext';
import { richTextOf } from '../../src/main/sources/mapping';
import { isStruckText } from '../../src/main/sources/protocol';
import { struckTextOf } from '../../src/main/sources/sync';
import { struckTextText } from '@shared/sources';
import { htmlToRichText, emptyReport } from '@shared/html-reader';
import { richTextToPlain } from '@shared/richtext';
import type { NormalizedRecord } from '../../src/main/sources/protocol';

const plain = (html: string, read: LinkRead = { dropped: 0 }) => richTextToPlain(htmlRichText(html, read)).trim();

describe('struck-through words in a source’s HTML (#6241)', () => {
  it('writes a deletion and what replaced it as the replacement and what it was', () => {
    const read: LinkRead = { dropped: 0 };
    expect(plain('<p>This trip has a <del>£50</del> <ins>£30</ins> reduced fee.</p>', read)).toBe(
      'This trip has a £30 (was £50) reduced fee.'
    );
    expect(read.struck).toBe(1);
    // The common `<s>` form, and the old `<strike>`, read the same with an insertion after them.
    expect(plain('<p>Now <s>£50</s><ins>£30</ins>.</p>')).toBe('Now £30 (was £50).');
    expect(plain('<p>Now <strike>£50</strike>\n <ins>£30</ins>.</p>')).toBe('Now £30 (was £50).');
  });

  it('says a struck passage with no replacement is struck through, never as current', () => {
    const read: LinkRead = { dropped: 0 };
    expect(plain('<p>Tickets <s>£50</s> £30.</p>', read)).toBe('Tickets (struck through: £50) £30.');
    expect(plain('<p>Speakers: Ann, <del>Bob</del>, Cy.</p>', read)).toBe('Speakers: Ann, (struck through: Bob), Cy.');
    expect(read.struck).toBe(2);
    // An insertion with nothing struck before it is ordinary text, as before.
    expect(plain('<p>Now <ins>£30</ins>.</p>')).toBe('Now £30.');
    // Words between them part the two: the deletion is said on its own.
    expect(plain('<p><del>£50</del> then <ins>£30</ins></p>')).toBe('(struck through: £50) then £30');
  });

  it('keeps the marks and links inside a struck passage, and says one struck within another once', () => {
    const blocks = htmlRichText('<p>Fee <del><strong>£50</strong></del> <ins><a href="https://example.com/fees">£30</a></ins></p>');
    expect(blocks).toEqual([
      {
        type: 'p',
        spans: [
          { text: 'Fee ' },
          { text: '£30', link: { type: 'url', target: 'https://example.com/fees' } },
          { text: ' (was ' },
          { text: '£50', strong: true },
          { text: ')' }
        ]
      }
    ]);
    expect(plain('<p><del>was <s>£50</s> each</del></p>')).toBe('(struck through: was £50 each)');
  });

  it('leaves code as it was, and says each line of a struck passage of whole blocks struck', () => {
    expect(plain('<pre><code>a <del>b</del> c</code></pre>')).toBe('a b c');
    // A deletion around paragraphs keeps them paragraphs, each said struck with its brackets around its own words.
    const read: LinkRead = { dropped: 0 };
    expect(plain('<del><p>Tickets cost £50.</p></del><p>Tickets cost £30.</p>', read)).toBe(
      '(struck through: Tickets cost £50.)\n\nTickets cost £30.'
    );
    // Counted once, as the one passage it was.
    expect(read.struck).toBe(1);
    const list = htmlRichText('<del><ol><li>Monday</li><li>Tuesday <em>late</em></li></ol><img src="https://example.com/a.jpg"></del>');
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      type: 'ol',
      items: [[{ text: '(struck through: Monday)' }], [{ text: '(struck through: Tuesday ' }, { text: 'late', em: true }, { text: ')' }]]
    });
    expect(list[1]).toEqual({ type: 'image', assetId: '$image:https://example.com/a.jpg', alt: '' });
    // Lines a break parts are each said on their own, so the brackets never take in the next line.
    expect(plain('<p>Fee: <del>£50<br>per person</del> £30</p>')).toBe('Fee: (struck through: £50)\n(struck through: per person) £30');
    expect(plain('<p>Fee: <del>£50</del><ins>£30<br></ins>Booking required.</p>')).toBe('Fee: (struck through: £50)£30\nBooking required.');
    // Words beside a block are a line of their own, said whole whatever the block begins with.
    expect(plain('<del>Old opening hours<p>Monday</p></del>')).toBe('(struck through: Old opening hours)\n\n(struck through: Monday)');
    // An empty struck element is nothing to say.
    const none: LinkRead = { dropped: 0 };
    expect(plain('<p>A<s> </s>B</p>', none)).toBe('A B');
    expect(none.struck).toBeUndefined();
  });

  it('keeps a word or number whole when a correction is inside it, as it reads now', () => {
    const read: LinkRead = { dropped: 0 };
    expect(plain('<p>Enter <del>AB</del><ins>CD</ins>123.</p>', read)).toBe('Enter CD123.');
    expect(plain('<p>Now £<del>50</del><ins>30</ins>.00 each.</p>')).toBe('Now £30.00 each.');
    expect(plain('<p>Version 1<del>0</del><ins>1</ins>.</p>')).toBe('Version 11.');
    // Counted all the same, so the sync names the record.
    expect(read.struck).toBe(1);
    // A struck passage with no replacement is always said, inside a word or beside another element.
    expect(plain('<p>The colo<s>u</s>r.</p>')).toBe('The colo(struck through: u)r.');
    expect(plain('<p><strong>Fee</strong><del>£50</del></p>')).toBe('Fee(struck through: £50)');
    expect(plain('<p><del>Monday</del><s>Tuesday</s></p>')).toBe('(struck through: Monday)(struck through: Tuesday)');
    expect(plain('<p>Fee <del>£50</del><ins>30<br></ins>now</p>')).toBe('Fee (struck through: £50)30\nnow');
    // A pair beside another element, not its words, is said in full.
    expect(plain('<p><strong>Fee</strong><del>£50</del><ins>£30</ins></p>')).toBe('Fee£30 (was £50)');
  });

  it('never makes a caption longer than a picture’s may be', () => {
    const long = 'x'.repeat(296);
    const read: LinkRead = { dropped: 0 };
    const [image] = htmlRichText(`<figure><img src="https://example.com/a.jpg"><figcaption>${long} <s>£50</s></figcaption></figure>`, read);
    expect(image).toMatchObject({ type: 'image', caption: `${long} £50` });
    expect(read.struck).toBe(1);
  });

  it('says a struck passage in a picture’s caption in words too', () => {
    const blocks = htmlRichText('<figure><img src="https://example.com/a.jpg"><figcaption>Fee <s>£50</s> £30</figcaption></figure>');
    expect(blocks).toEqual([
      { type: 'image', assetId: '$image:https://example.com/a.jpg', alt: '', caption: 'Fee (struck through: £50) £30' }
    ]);
  });

  it('reads Markdown’s ~~ the same, through a mapping', () => {
    const read: LinkRead = { dropped: 0 };
    const text = richTextOf('A correction: ~~12%~~ 21%.', 'markdown', read);
    expect(richTextToPlain(text ?? []).trim()).toBe('A correction: (struck through: 12%) 21%.');
    expect(read.struck).toBe(1);
  });

  it('keeps a post import’s struck text as ordinary words, counted for its review', () => {
    const report = emptyReport();
    const blocks = htmlToRichText('<p><del>£50</del> <ins>£30</ins></p>', { image: () => null, link: () => null }, report);
    expect(richTextToPlain(blocks).trim()).toBe('£50 £30');
    expect(report.struck).toBe(1);
  });
});

describe('the sync’s notice of struck text (#6241)', () => {
  it('names the first records, and what their entries say', () => {
    expect(struckTextText({ records: 1, titles: ['Workshop'] })).toBe(
      'The text of “Workshop” has words struck through, which an entry writes out: a replacement reads “new (was old)” and anything else “(struck through: old)”. Check it reads as meant, and change it at the source if not.'
    );
    expect(struckTextText({ records: 5, titles: ['A', 'B', 'C'] })).toContain('“A”, “B”, “C” and 2 more');
    expect(struckTextText({ records: 5, titles: ['A', 'B', 'C'] })).toContain('Check they read as meant, and change them');
  });

  it('names records by title, never a secret', () => {
    const records = [
      { externalId: '1', title: 'Workshop' },
      { externalId: '2', title: 'tok-secret-123' }
    ] as NormalizedRecord[];
    expect(struckTextOf({ records, struckText: { records: 1, first: [0] } }, [])).toEqual({
      struckText: { records: 1, titles: ['Workshop'] }
    });
    expect(struckTextOf({ records, struckText: { records: 2, first: [0, 1] } }, ['tok-secret-123'])).toEqual({
      struckText: { records: 2, titles: [] }
    });
    expect(struckTextOf({ records }, [])).toEqual({});
  });

  it('takes a worker’s report only when it names records the reply has', () => {
    expect(isStruckText({ records: 1, first: [0] }, 2)).toBe(true);
    expect(isStruckText({ records: 4, first: [0, 1, 2] }, 4)).toBe(true);
    expect(isStruckText({ records: 3, first: [0, 1, 2] }, 2)).toBe(false);
    expect(isStruckText({ records: 1, first: [5] }, 2)).toBe(false);
    expect(isStruckText({ records: 0, first: [] }, 2)).toBe(false);
  });
});
