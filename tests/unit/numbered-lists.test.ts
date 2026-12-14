/**
 * The number a numbered list begins at (#5978): read from a page or a post, kept through the stored text, the text form,
 * the settings and proposals that rebuild it, and written by the website, the feed and the Markdown export. A list whose
 * numbers text cannot hold is said in the import's review.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState, RichText } from '@shared/types';
import { blocksFromDom } from '@shared/richtext-tree';
import {
  cleanBlocks,
  isRichBlock,
  mergeLists,
  parseRichText,
  richTextToMarkdown,
  withoutArticleForms,
  type RichListBlock
} from '@shared/richtext';
import { emptyReport, htmlToRichText } from '@shared/html-reader';
import { ListNumbers } from '@shared/list-starts';
import { markdownToHtml } from '@shared/markdown-html';
import { RICH_TEXT_SCHEMA } from '@shared/editorial/content';
import { diffBlocks, itemNumbers } from '@shared/editorial/diff';
import { listNumbers, normalizeBlocks } from '@shared/editorial/runs';
import { fromEditorialRichText, toEditorialRichText } from '@engine/editorial-values';
import { normalizeRichText } from '@engine/values';
import { createStarterState } from '@catalogue/starters';
import { articleHtml } from '@generator/article-html';
import { richTextMarkdown, type MarkdownContext } from '@generator/markdown';
import { contentfulRichText, storyblokRichText } from '../../src/main/sources/richtext';
import { reportNotes } from '../../src/main/posts-import/notes';
import { draftTextForm, draftTextOf } from '@shared/sanity-drafts';

const read = (html: string) => {
  const report = emptyReport();
  const text = htmlToRichText(html, { image: (i) => i.src, link: () => null }, report);
  return { text, report };
};
/** Each numbered item as the page shows it ("3. Build"), by depth, and every other block by its kind. */
const shown = (blocks: RichText): string[] => {
  const numbers = new ListNumbers();
  return blocks.flatMap((b) => {
    if (!('items' in b)) {
      numbers.reset();
      return [b.type];
    }
    const first = numbers.add(b);
    return b.items.map((it, i) =>
      `${'  '.repeat(b.depth ?? 0)}${b.type === 'ol' ? `${first + i}.` : '-'} ${it.map((s) => s.text).join('')}`.trimEnd()
    );
  });
};
const ol = (words: string[], more: Partial<RichListBlock> = {}): RichListBlock => ({
  type: 'ol',
  items: words.map((text) => (text ? [{ text }] : [])),
  ...more
});
const textForm = (b: RichText) => richTextToMarkdown(b, {});
const fromText = (t: string | string[]) => parseRichText(t, { markdown: true, articles: true });

describe('importing a numbered list', () => {
  it('keeps where one continued after a picture begins, and says nothing of one that begins at 1', () => {
    const { text, report } = read(
      '<ol><li>Wedge</li><li>Throw</li></ol><figure><img src="kiln"></figure><ol start="3"><li>Build</li><li>Fire</li><li>Paint</li></ol>'
    );
    expect(text).toEqual([
      ol(['Wedge', 'Throw']),
      { type: 'image', assetId: 'kiln', alt: '' },
      ol(['Build', 'Fire', 'Paint'], { start: 3 })
    ]);
    expect(reportNotes(report)).toEqual([]);
  });

  it('counts each item as the page does: its own value, an empty one, one of a picture alone, and one of several paragraphs', () => {
    expect(shown(read('<ol><li>a</li><li value="7">b</li><li>c</li></ol>').text)).toEqual(['1. a', '7. b', '8. c']);
    expect(shown(read('<ol start="3"><li><img src="x"></li><li>Build</li><li></li><li>Paint</li></ol>').text)).toEqual([
      '4. Build',
      'image',
      '6. Paint'
    ]);
    expect(shown(read('<ol start="3"><li><p>Build</p><p>Let it dry</p></li><li><p>Fire</p></li></ol>').text)).toEqual([
      '3. Build\nLet it dry',
      '4. Fire'
    ]);
    expect(shown(read('<ol><li>Roll<img src="x">slowly</li><li>Cut</li></ol>').text)).toEqual(['1. Roll\nslowly', '2. Cut', 'image']);
  });

  it('keeps the numbers of lists inside items, and of the items after them', () => {
    const { text } = read(
      '<ol start="3"><li>Build<ol start="8"><li>x</li></ol><ol><li>y</li></ol></li><li>Fire</li></ol><ol><li>Paint</li></ol>'
    );
    expect(shown(text)).toEqual(['3. Build', '  8. x', '  1. y', '4. Fire', '1. Paint']);
    // A list that only goes on from the one before it is that list.
    expect(read('<ol><li>a</li></ol><ol start="2"><li>b</li></ol>').text).toEqual([ol(['a', 'b'])]);
  });

  it('goes on counting past a picture in a list inside an item, and past every list an item holds', () => {
    expect(shown(read('<ol start="3"><li>A<ul><li>X<img src="x"></li></ul></li><li>B</li></ol>').text)).toEqual([
      '3. A',
      '  - X',
      'image',
      '4. B'
    ]);
    expect(
      shown(read('<ol start="3"><li>A<ul><li>X<img src="x"></li></ul><ul><li>Y</li></ul>tail</li><li>B</li><li>C</li></ol>').text)
    ).toEqual(['3. A\ntail', '  - X', 'image', '- Y', '4. B', '5. C']);
    expect(shown(read('<ol start="3"><li>A</li><li><ul><li>X</li></ul><ol><li>Y</li></ol>tail</li><li>B</li></ol>').text)).toEqual([
      '3. A',
      '4. tail',
      '  - X',
      '  1. Y',
      '5. B'
    ]);
  });

  it('flags numbers text cannot hold, and takes a start that is no number for none, as a page does', () => {
    const lost = 'A numbered list lost its own numbers';
    for (const html of [
      '<ol reversed><li>a</li><li>b</li></ol>',
      '<ol type="a"><li>a</li></ol>',
      '<ol style="list-style-type: upper-roman"><li>a</li></ol>',
      '<ol start="-1"><li>a</li></ol>',
      '<ol start="999999999"><li></li><li>b</li></ol>',
      '<ol start="3"><li><img src="x"></li></ol>',
      '<ol><li type="A">a</li></ol>',
      '<ol type="i"><li>a</li></ol>',
      '<table><tr><td><ol start="3"><li>a</li></ol></td></tr></table>'
    ])
      expect(reportNotes(read(html).report).join(' '), html).toContain(lost);
    for (const html of [
      '<ol start="three"><li>a</li></ol>',
      '<ol type="1" start="1"><li>a</li></ol>',
      '<ol reversed start="4"><li>a</li></ol>',
      '<ol type="a"></ol>'
    ])
      expect(reportNotes(read(html).report), html).toEqual([]);
    expect(shown(read('<ol reversed><li>a</li><li>b</li></ol>').text)).toEqual(['1. a', '2. b']);
    expect(shown(read('<ol reversed start="4"><li>a</li></ol>').text)).toEqual(['4. a']);
    expect(shown(read('<ol start="0"><li>a</li></ol>').text)).toEqual(['0. a']);
  });

  it('reads the number a Markdown list begins at, and a second list where the mark after its numbers changes', () => {
    const md = (t: string) => shown(read(markdownToHtml(t)).text);
    expect(md('3. Build\n4. Fire')).toEqual(['3. Build', '4. Fire']);
    expect(md('1. a\n1. b')).toEqual(['1. a', '2. b']);
    expect(md('1. a\n2. b\n\n1) c')).toEqual(['1. a', '2. b', '1. c']);
    expect(md('  3. a\n  5) b')).toEqual(['3. a', '5. b']);
    expect(md('  3. a\n\n  5) b')).toEqual(['3. a', '5. b']);
  });
});

describe('a numbered list in stored text', () => {
  it('holds a start only where its place does not say it', () => {
    expect(cleanBlocks([ol(['a'], { start: 1 })])).toEqual([ol(['a'])]);
    expect(mergeLists(cleanBlocks([ol(['a', 'b']), ol(['c'], { start: 3 })]))).toEqual([ol(['a', 'b', 'c'])]);
    const again = [ol(['a', 'b']), ol(['c'], { start: 1 })];
    expect(mergeLists(cleanBlocks(again))).toEqual(again);
    const resumed = [ol(['a'], { start: 3 }), ol(['x'], { depth: 1 }), ol(['b'], { start: 4 })];
    expect(cleanBlocks(resumed)).toEqual([resumed[0], resumed[1], ol(['b'])]);
    // Where the items it began with hold nothing, the ones that go on from it begin there.
    expect(shown(cleanBlocks([ol([''], { start: 3 }), ol([''], { depth: 1 }), ol(['b'])]))).toEqual(['3. b']);
    expect(shown(cleanBlocks([ol([''], { start: 3 }), { type: 'p', spans: [{ text: 'x' }] }, ol(['b'])]))).toEqual(['p', '1. b']);
  });

  it('is damaged with a start no numbered list has', () => {
    for (const bad of [{ start: -1 }, { start: 1.5 }, { start: '3' }, { start: 1e9 }, { type: 'ul', start: 3 }])
      expect(isRichBlock({ ...ol(['a']), ...bad })).toBe(false);
    expect(isRichBlock(ol(['a'], { start: 0 }))).toBe(true);
  });

  it('keeps it through the engine, a field outside an article, and a proposal', () => {
    const state = createStarterState('business', 'Test Studio', false);
    const text = [{ type: 'p' as const, spans: [{ text: 'Then' }] }, ol(['Build', 'Fire'], { start: 3 })];
    expect(normalizeRichText(text, state, 'text')).toEqual(text);
    expect(withoutArticleForms(text)).toEqual(text);
    // What parted two lists goes, and their numbers stay apart.
    const parted = [ol(['A'], { start: 3 }), { type: 'hr' as const }, ol(['B'])];
    expect(withoutArticleForms(parted)).toEqual([parted[0], ol(['B'], { start: 1 })]);
    expect(normalizeRichText(['1. A', '1) B'], state, 'text')).toEqual([ol(['A']), ol(['B'], { start: 1 })]);
    expect(normalizeRichText(['1. A', '1. B'], state, 'text')).toEqual([ol(['A', 'B'])]);
    const proposed = toEditorialRichText(text);
    expect(RICH_TEXT_SCHEMA.parse(proposed)).toEqual(proposed);
    expect(fromEditorialRichText(proposed, () => null)).toEqual(text);
    expect(RICH_TEXT_SCHEMA.safeParse([{ type: 'ul', items: [[]], start: 3 }]).success).toBe(false);
    expect(normalizeBlocks(toEditorialRichText([ol(['a']), ol(['b'], { start: 5 })]))).toHaveLength(2);
    const [, change] = diffBlocks(proposed, toEditorialRichText([text[0], ol(['Build', 'Fire'])]), (image) => JSON.stringify(image));
    expect(change).toMatchObject({ op: 'change', notes: [{ kind: 'start', now: null }] });
  });

  it('is shown by a proposal’s lists, each a block of its own, as it counts on from the one it resumes', () => {
    const blocks = toEditorialRichText([ol(['A'], { start: 3 }), ol(['x'], { depth: 1 }), ol(['B']), ol(['C'], { start: 1 })]);
    expect([...listNumbers(blocks).values()]).toEqual([3, 1, 4, 1]);
    const apart = toEditorialRichText([ol(['A'], { start: 3 }), { type: 'p', spans: [{ text: 'x' }] }, ol(['B'])]);
    expect([...listNumbers(apart).values()]).toEqual([3, 1]);
    // An item taken out has the number it had, and leaves the others theirs.
    const before = toEditorialRichText([ol(['A', 'B', 'C'], { start: 3 })]);
    const [change] = diffBlocks(before, toEditorialRichText([ol(['A', 'C'], { start: 3 })]), (image) => JSON.stringify(image));
    const items = change.op === 'change' ? change.items! : [];
    expect(items.map((i) => i.op)).toEqual(['same', 'del', 'same']);
    expect(itemNumbers(items, 3, 3)).toEqual([3, 4, 4]);
  });

  it('reads back from an edited page with the number its list says', () => {
    const li = (t: string) => ({ tag: 'li', children: [t] });
    const { blocks } = blocksFromDom(
      [
        { tag: 'ol', start: 3, children: [li('Build')] },
        { tag: 'p', children: ['x'] },
        { tag: 'ol', children: [li('a')] }
      ],
      {}
    );
    expect(blocks).toEqual([ol(['Build'], { start: 3 }), { type: 'p', spans: [{ text: 'x' }] }, ol(['a'])]);
  });
});

describe('a numbered list as text', () => {
  const texts: RichText[] = [
    [ol(['Build', 'Fire'], { start: 3 })],
    [ol(['a', 'b']), ol(['c'], { start: 5 }), ol(['d'], { start: 1 })],
    [ol(['a'], { start: 3 }), ol(['x'], { depth: 1, start: 8 }), ol(['y'], { depth: 1, start: 1 }), ol(['b']), ol(['z'], { start: 9 })],
    [ol(['a']), { type: 'ul', items: [[{ text: 'x' }]], depth: 1 }, ol(['b'])]
  ];
  it('is written with its numbers and read back the same', () => {
    expect(textForm(texts[0])).toBe('3. Build\n4. Fire');
    expect(textForm(texts[1])).toBe('1. a\n2. b\n\n5) c\n\n1. d');
    expect(textForm(texts[3])).toBe('1. a\n\n  - x\n\n2. b');
    for (const t of texts) {
      expect(cleanBlocks(t)).toEqual(t);
      expect(fromText(textForm(t))).toEqual(t);
      expect(fromText(textForm(t).split('\n\n'))).toEqual(t);
    }
  });

  it('begins at its first number whatever the rest have', () => {
    expect(fromText('1. a\n1. b\n5. c')).toEqual([ol(['a', 'b', 'c'])]);
    expect(fromText('4. a\n4. b')).toEqual([ol(['a', 'b'], { start: 4 })]);
    // A plain line of a field shown as a numbered list is one of its items, and a typed number goes on from it.
    expect(parseRichText('a\n1. b', { markdown: true, plainAs: 'ol' })).toEqual([ol(['a', 'b'])]);
  });

  it('is numbered from 1 in a Sanity document, whose text has no other', () => {
    expect(draftTextOf('3. a\n4. b\n\n1) c')).toEqual([ol(['a', 'b', 'c'])]);
    expect(draftTextForm(draftTextOf('3. a'))).toBe('1. a');
  });

  it('is written apart from a list before it when the picture between them has no words to write', () => {
    const ctx = { state: createStarterState('business', 'Test Studio', false), image: () => null } as unknown as MarkdownContext;
    const picture = { type: 'image' as const, assetId: 'x', alt: '' };
    expect(richTextMarkdown(ctx, [ol(['A'], { start: 3 }), picture, ol(['B'], { start: 5 })])).toBe('3. A\n\n5) B');
    expect(richTextMarkdown(ctx, [ol(['A'], { start: 3 }), picture, ol(['B'])])).toBe('3. A\n\n1) B');
  });

  it('comes from the order a Storyblok list has, and Contentful lists side by side stay two', () => {
    const item = (text: string) => ({ type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const list = (order: unknown, ...words: string[]) => ({ type: 'ordered_list', attrs: { order }, content: words.map(item) });
    expect(storyblokRichText({ type: 'doc', content: [list(3, 'a', 'b'), list(1, 'c'), list('x', 'd')] })).toEqual([
      ol(['a', 'b'], { start: 3 }),
      ol(['c'], { start: 1 }),
      ol(['d'], { start: 1 })
    ]);
    const cf = (nodeType: string, content: unknown[]) => ({ nodeType, content, data: {} });
    const text = (value: string) => cf('list-item', [cf('paragraph', [{ nodeType: 'text', value, marks: [], data: {} }])]);
    expect(contentfulRichText(cf('document', [cf('ordered-list', [text('a')]), cf('ordered-list', [text('b')])]))).toEqual([
      ol(['a']),
      ol(['b'], { start: 1 })
    ]);
  });

  it('is written in a feed’s article with its start', () => {
    const state: ProjectState = createStarterState('business', 'Test Studio', false);
    expect(articleHtml(state, texts[2], 'https://x.example', 'https://x.example/a/')).toBe(
      '<ol start="3"><li>a<ol start="8"><li>x</li></ol><ol><li>y</li></ol></li><li>b</li></ol>\n<ol start="9"><li>z</li></ol>'
    );
  });
});
