/**
 * The Strapi seed's script (scripts/import-corpus/strapi-blocks.ts, #5597): the reference content as Strapi 5's Blocks.
 * What Strapi made of it was checked against a real Strapi when the script was written; these keep the shapes that
 * check depended on.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inline, toBlocks, type Block } from '../../scripts/import-corpus/strapi-blocks';

const REF = 'tests/import-corpus/reference';
const body = (file: string) => readFileSync(`${REF}/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');
const picture = (src: string) => ({ url: `/uploads/${src.split('/').pop()}`, width: 800, height: 600 });
const blocks = (file: string) => toBlocks(body(file), picture);
const ofType = <T extends Block['type']>(all: Block[], type: T) => all.filter((b): b is Extract<Block, { type: T }> => b.type === type);

describe('the Strapi seed', () => {
  it('marks emphasis, strikethrough, code and links as Blocks text', () => {
    expect(inline('a *b* **c** ~~d~~ `e` [f *g*](/h/)')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'text', text: 'b', italic: true },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'c', bold: true },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'd', strikethrough: true },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'e', code: true },
      { type: 'text', text: ' ' },
      {
        type: 'link',
        url: '/h/',
        children: [
          { type: 'text', text: 'f ' },
          { type: 'text', text: 'g', italic: true }
        ]
      }
    ]);
    expect(inline('')).toEqual([{ type: 'text', text: '' }]);
  });

  it('numbers footnotes in brackets and lists the notes at the end, since Blocks have no footnote', () => {
    const all = blocks('posts/compost-heap.md');
    expect(JSON.stringify(all[0])).toContain('some patience.[1]');
    const notes = all.at(-1)!;
    expect(notes).toMatchObject({ type: 'list', format: 'ordered' });
    expect(JSON.stringify(notes)).toContain('Six months in summer');
    expect((notes as { children: unknown[] }).children).toHaveLength(2);
  });

  it('copies each picture’s record with its alternative text and caption, one image block each', () => {
    const images = ofType(blocks('posts/seed-swap.md'), 'image');
    expect(images.map((b) => b.image.url)).toEqual([
      '/uploads/packet-tomato.jpg',
      '/uploads/packet-pea.webp',
      '/uploads/packet-squash.png',
      '/uploads/packet-bean.heic'
    ]);
    expect(images[0]).toEqual({
      type: 'image',
      image: { url: '/uploads/packet-tomato.jpg', width: 800, height: 600, alternativeText: 'Tomato seeds', caption: null },
      children: [{ type: 'text', text: '' }]
    });
    expect(ofType(blocks('posts/spring-planting.md'), 'image')[0]!.image.caption).toBe('The beds after the first round');
  });

  it('nests a list inside its list with an indent level, as Strapi’s editor does', () => {
    const [first, ordered] = ofType(blocks('posts/spring-planting.md'), 'list');
    expect(first!.format).toBe('unordered');
    expect(first!.children[2]).toMatchObject({ type: 'list', indentLevel: 1, children: [{ type: 'list-item' }, { type: 'list-item' }] });
    expect(ordered!.format).toBe('ordered');
  });

  it('writes a table as a paragraph a row, a quote on one line and code as it is', () => {
    const all = blocks('posts/spring-planting.md');
    const text = (b: Block) => JSON.stringify(b);
    expect(all.some((b) => b.type === 'paragraph' && text(b).includes('"Crop, Spacing, Rows","bold":true'))).toBe(true);
    expect(all.some((b) => b.type === 'paragraph' && text(b).includes('Tomatoes, 60 cm, 2'))).toBe(true);
    expect(ofType(all, 'quote')[0]!.children).toEqual([{ type: 'text', text: 'Never trust an April sky. — our neighbour, every year' }]);
    expect(ofType(all, 'code')[0]!.children[0].text).toMatch(/^start = 06:00\n/);
    expect(ofType(all, 'heading').map((h) => h.level)).toEqual([2, 2, 3]);
  });

  it('makes a video or the map a link to it, since Blocks have no embed', () => {
    const links = ofType(blocks('posts/planting-day-video.md'), 'paragraph')
      .flatMap((b) => b.children)
      .filter((c) => c.type === 'link');
    expect(links.map((l) => l.url)).toEqual([
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      'https://vimeo.com/76979871',
      'https://www.openstreetmap.org/export/embed.html?bbox=-0.1300%2C51.5000%2C-0.1200%2C51.5050&layer=mapnik'
    ]);
    expect(JSON.stringify(links[2])).toContain('Map of the garden');
  });

  it('gives an empty post no blocks', () => {
    expect(blocks('posts/empty-post.md')).toEqual([]);
  });
});
