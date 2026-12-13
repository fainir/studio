/**
 * The Contentful seed's script (scripts/import-corpus/contentful-richtext.ts, #5597): the reference content as
 * Contentful's Rich Text. The recording (tests/import-corpus/contentful/blog/) holds what Contentful stored for each
 * post the script filled, so the script's output is checked against that, and these keep the shapes it depended on.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { toRichText } from '../../scripts/import-corpus/contentful-richtext';

const CORPUS = 'tests/import-corpus';
const body = (file: string) => readFileSync(`${CORPUS}/reference/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');
const name = (src: string) => src.split('/').pop()!;
const rich = (file: string) => toRichText(body(`posts/${file}`), (src) => `asset-${name(src)}`);
type Node = ReturnType<typeof toRichText>;
const textOf = (n: Node): string => n.value ?? (n.content ?? []).map(textOf).join('');

type Recorded = {
  items: { fields: { slug: string; body?: unknown } }[];
  includes: { Asset: { sys: { id: string }; fields: { title: string } }[] };
  errors: { details: { id: string } }[];
};
type Reference = { posts: { file: string; slug: string; status: string }[]; pictures: { missing: string[] } };

describe('the Contentful seed', () => {
  it('writes each published post’s body as Contentful stored it in the recording', () => {
    const recorded = JSON.parse(readFileSync(`${CORPUS}/contentful/blog/bodies/baseline-1.json`, 'utf8')) as Recorded;
    const reference = JSON.parse(readFileSync(`${CORPUS}/reference/manifest.json`, 'utf8')) as Reference;
    // The seed titles each asset with its picture's name; the missing picture's asset is never published, so the
    // Delivery API names it only in the link it couldn't resolve.
    const assets = new Map(recorded.includes.Asset.map((a) => [a.fields.title, a.sys.id]));
    const unresolved = [...new Set(recorded.errors.map((e) => e.details.id))];
    expect(unresolved).toHaveLength(1);
    expect(reference.pictures.missing).toHaveLength(1);
    assets.set(reference.pictures.missing[0]!.replace(/\.[^.]+$/, ''), unresolved[0]!);
    const asset = (src: string) => {
      const id = assets.get(name(src).replace(/\.[^.]+$/, ''));
      if (!id) throw new Error(`No asset for ${src} in the recording.`);
      return id;
    };

    const published = reference.posts.filter((p) => p.status === 'published');
    expect(new Set(published.map((p) => p.slug)).size).toBe(12);
    expect(recorded.items.map((i) => i.fields.slug)).toEqual(published.map((p) => p.slug));
    for (const [i, post] of published.entries()) {
      const doc = toRichText(body(post.file), asset);
      const fields = recorded.items[i]!.fields;
      // Only the empty post's body is left unset rather than an empty document; every other has content on both sides.
      if (post.slug === 'nothing-to-say-yet') {
        expect(doc.content).toEqual([]);
        expect('body' in fields).toBe(false);
        continue;
      }
      expect(doc.content!.length, post.slug).toBeGreaterThan(0);
      expect(JSON.parse(JSON.stringify(fields.body)), post.slug).toEqual(JSON.parse(JSON.stringify(doc)));
    }
  });

  it('writes a table with a header row, leaving out the Markdown’s divider', () => {
    const table = rich('spring-planting.md').content!.find((n) => n.nodeType === 'table')!;
    const rows = table.content!.map((row) => row.content!.map((cell) => [cell.nodeType, cell.content![0]!.content![0]!.value] as const));
    expect(table.content!.map((row) => row.nodeType)).toEqual(['table-row', 'table-row', 'table-row', 'table-row']);
    expect(rows).toEqual([
      [
        ['table-header-cell', 'Crop'],
        ['table-header-cell', 'Spacing'],
        ['table-header-cell', 'Rows']
      ],
      [
        ['table-cell', 'Tomatoes'],
        ['table-cell', '60 cm'],
        ['table-cell', '2']
      ],
      [
        ['table-cell', 'Squash'],
        ['table-cell', '90 cm'],
        ['table-cell', '1']
      ],
      [
        ['table-cell', 'Beans'],
        ['table-cell', '20 cm'],
        ['table-cell', '3']
      ]
    ]);
  });

  it('reads Markdown in a table’s cells and splits them only at unescaped pipes', () => {
    const doc = toRichText(
      ['| Name | Note | End |', '| :--- | ---: | --- |', '| **Peas** | a \\| b, [more](/peas/) | c \\|'].join('\n'),
      (src) => src
    );
    expect(doc.content!.map((n) => n.nodeType)).toEqual(['table']);
    const [, row] = doc.content![0]!.content!;
    expect(row!.content).toHaveLength(3);
    const [peas, note, end] = row!.content!.map((cell) => cell.content![0]!.content!);
    expect(peas).toEqual([{ nodeType: 'text', value: 'Peas', marks: [{ type: 'bold' }], data: {} }]);
    expect(note!.map((n) => n.value ?? n.nodeType)).toEqual(['a | b, ', 'hyperlink', '']);
    expect(note![1]!.data).toEqual({ uri: '/peas/' });
    expect(end!.map((n) => n.value)).toEqual(['c |']);
  });

  it('makes no table of pipe rows inside a code fence, or of rows with no divider', () => {
    const fenced = toRichText(['```', '| A | B |', '| - | - |', '| 1 | 2 |', '```'].join('\n'), (src) => src);
    expect(fenced.content).toEqual([
      {
        nodeType: 'paragraph',
        data: {},
        content: [{ nodeType: 'text', value: '| A | B |\n| - | - |\n| 1 | 2 |', marks: [{ type: 'code' }], data: {} }]
      }
    ]);
    const undivided = toRichText(['| A | B |', '| 1 | 2 |'].join('\n'), (src) => src);
    expect(undivided.content!.map((n) => n.nodeType)).not.toContain('table');
  });

  it('numbers footnotes across the whole post when a table sits between them', () => {
    const doc = toRichText(
      [
        'First.[^a]',
        '',
        '| A |',
        '| - |',
        '| 1 |',
        '',
        'Second.[^b]',
        '',
        '| B |',
        '| - |',
        '| 2 |',
        '',
        '[^a]: Note a.',
        '[^b]: Note b.'
      ].join('\n'),
      (src) => src
    );
    expect(doc.content!.map((n) => n.nodeType)).toEqual(['paragraph', 'table', 'paragraph', 'table', 'ordered-list']);
    expect(doc.content!.map(textOf)).toEqual(['First.[1]', 'A1', 'Second.[2]', 'B2', 'Note a.Note b.']);
    expect(doc.content![4]!.content!.map(textOf)).toEqual(['Note a.', 'Note b.']);
  });

  it('nests a list inside the item it follows, and makes code a paragraph in code type', () => {
    const doc = rich('spring-planting.md');
    const list = doc.content!.find((n) => n.nodeType === 'unordered-list')!;
    const onions = list.content![1]!;
    expect(onions.content!.map((n) => n.nodeType)).toEqual(['paragraph', 'unordered-list']);
    expect(textOf(onions.content![0]!)).toBe('Onion sets, 10 cm apart');
    expect(onions.content![1]!.content!.map((item) => [item.nodeType, textOf(item)])).toEqual([
      ['list-item', 'red onions in bed 2'],
      ['list-item', 'white onions in bed 4']
    ]);
    const code = doc.content!.find((n) => n.content?.[0]?.marks?.some((m) => m.type === 'code') && n.content.length === 1)!;
    expect(code.nodeType).toBe('paragraph');
    expect(code.content![0]!.value).toMatch(/^start = 06:00\n/);
  });

  it('embeds each picture as an asset block, and surrounds a link with text as Contentful’s editor does', () => {
    const doc = rich('seed-swap.md');
    expect(doc.content!.filter((n) => n.nodeType === 'embedded-asset-block')).toEqual(
      ['packet-tomato.jpg', 'packet-pea.webp', 'packet-squash.png', 'packet-bean.heic'].map((file) => ({
        nodeType: 'embedded-asset-block',
        data: { target: { sys: { type: 'Link', linkType: 'Asset', id: `asset-${file}` } } },
        content: []
      }))
    );
    const links = rich('planting-day-video.md').content!.filter((n) => n.content!.some((c) => c.nodeType === 'hyperlink'));
    expect(links.map((n) => n.content!.map((c) => c.nodeType))).toEqual(Array(3).fill(['text', 'hyperlink', 'text']));
    expect(links.map((n) => [n.content![0]!.value, n.content![2]!.value])).toEqual(Array(3).fill(['', '']));
    expect(links.map((n) => (n.content![1]!.data as { uri: string }).uri)).toEqual([
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      'https://vimeo.com/76979871',
      'https://www.openstreetmap.org/export/embed.html?bbox=-0.1300%2C51.5000%2C-0.1200%2C51.5050&layer=mapnik'
    ]);
  });

  it('numbers footnotes in brackets with the notes listed at the end, and gives an empty post no content', () => {
    const compost = rich('compost-heap.md').content!;
    expect(compost.at(-1)!.nodeType).toBe('ordered-list');
    expect(textOf(compost[0]!)).toContain('some patience.[1]');
    expect(compost.at(-1)!.content).toHaveLength(2);
    expect(textOf(compost.at(-1)!.content![0]!)).toMatch(/^Six months in summer/);
    expect(rich('empty-post.md')).toEqual({ nodeType: 'document', data: {}, content: [] });
  });
});
