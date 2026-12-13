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
const types = (file: string) => rich(file).content!.map((n) => n.nodeType);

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
    expect(recorded.items.map((i) => i.fields.slug)).toEqual(published.map((p) => p.slug));
    for (const [i, post] of published.entries()) {
      const doc = toRichText(body(post.file), asset);
      // An empty post's body is left unset rather than an empty document.
      expect(JSON.parse(JSON.stringify(recorded.items[i]!.fields.body ?? null)), post.slug).toEqual(
        doc.content!.length ? JSON.parse(JSON.stringify(doc)) : null
      );
    }
  });

  it('writes a table with a header row, leaving out the Markdown’s divider', () => {
    const table = rich('spring-planting.md').content!.find((n) => n.nodeType === 'table')!;
    const rows = table.content!.map((row) => row.content!.map((cell) => [cell.nodeType, cell.content![0]!.content![0]!.value] as const));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual([
      ['table-header-cell', 'Crop'],
      ['table-header-cell', 'Spacing'],
      ['table-header-cell', 'Rows']
    ]);
    expect(rows[1]).toEqual([
      ['table-cell', 'Tomatoes'],
      ['table-cell', '60 cm'],
      ['table-cell', '2']
    ]);
  });

  it('reads Markdown in a table’s cells, splits only at unescaped pipes, and leaves a fenced or undivided pipe alone', () => {
    const doc = toRichText(
      [
        '| Name | Note |',
        '| :--- | ---: |',
        '| **Peas** | a \\| b, [more](/peas/) |',
        '',
        '```',
        '| echo | test',
        '```',
        '',
        '| not | a table'
      ].join('\n'),
      (src) => src
    );
    expect(doc.content!.map((n) => n.nodeType)).toEqual(['table', 'paragraph', 'paragraph']);
    const [, row] = doc.content![0]!.content!;
    const [peas, note] = row!.content!.map((cell) => cell.content![0]!.content!);
    expect(peas).toEqual([{ nodeType: 'text', value: 'Peas', marks: [{ type: 'bold' }], data: {} }]);
    expect(note!.map((n) => n.value ?? n.nodeType)).toEqual(['a | b, ', 'hyperlink', '']);
    expect(note![1]!.data).toEqual({ uri: '/peas/' });
    expect(doc.content![1]!.content![0]).toMatchObject({ value: '| echo | test', marks: [{ type: 'code' }] });
  });

  it('numbers footnotes across the whole post when a table sits between them', () => {
    const doc = toRichText(
      ['First.[^a]', '', '| A |', '| - |', '| 1 |', '', 'Second.[^b]', '', '[^a]: Note a.', '[^b]: Note b.'].join('\n'),
      (src) => src
    );
    expect(doc.content!.map((n) => n.nodeType)).toEqual(['paragraph', 'table', 'paragraph', 'ordered-list']);
    expect(JSON.stringify(doc.content![2])).toContain('Second.[2]');
    expect(doc.content![3]!.content).toHaveLength(2);
  });

  it('nests a list inside the item it follows, and makes code a paragraph in code type', () => {
    const doc = rich('spring-planting.md');
    const list = doc.content!.find((n) => n.nodeType === 'unordered-list')!;
    const onions = list.content![1]!;
    expect(onions.content!.map((n) => n.nodeType)).toEqual(['paragraph', 'unordered-list']);
    expect(onions.content![1]!.content).toHaveLength(2);
    const code = doc.content!.find((n) => n.content?.[0]?.marks?.some((m) => m.type === 'code') && n.content.length === 1)!;
    expect(code.nodeType).toBe('paragraph');
    expect(code.content![0]!.value).toMatch(/^start = 06:00\n/);
  });

  it('embeds each picture as an asset block, and surrounds a link with text as Contentful’s editor does', () => {
    const doc = rich('seed-swap.md');
    expect(
      doc.content!.filter((n) => n.nodeType === 'embedded-asset-block').map((n) => (n.data.target as { sys: { id: string } }).sys.id)
    ).toEqual(['asset-packet-tomato.jpg', 'asset-packet-pea.webp', 'asset-packet-squash.png', 'asset-packet-bean.heic']);
    for (const n of rich('planting-day-video.md').content!) {
      expect(n.content![0]!.nodeType).toBe('text');
      expect(n.content!.at(-1)!.nodeType).toBe('text');
    }
  });

  it('numbers footnotes in brackets with the notes listed at the end, and gives an empty post no content', () => {
    expect(types('compost-heap.md').at(-1)).toBe('ordered-list');
    expect(JSON.stringify(rich('compost-heap.md').content![0])).toContain('some patience.[1]');
    expect(types('empty-post.md')).toEqual([]);
  });
});
