/**
 * The Sanity seed's script (scripts/import-corpus/sanity-portable-text.ts, #5597): the reference content as Portable
 * Text, the rich text Sanity Studio writes. What Sanity made of it was recorded (tests/import-corpus/sanity/blog/), and
 * these keep the seed to that recording, check the shapes it depended on, and read them back as a sync does.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { toPortableText, type PtBlock } from '../../scripts/import-corpus/sanity-portable-text';
import { sanityImageUrls } from '../../src/main/sources/adapters';
import { portableText, type LinkRead } from '../../src/main/sources/richtext';

const REF = 'tests/import-corpus/reference';
const RECORDING = 'tests/import-corpus/sanity/blog/bodies/baseline-1.json';
const body = (file: string) => readFileSync(`${REF}/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');
const sha1 = (data: string | Buffer) => createHash('sha1').update(data).digest('hex');
const ext = (name: string) => name.slice(name.lastIndexOf('.') + 1);

/** A picture's asset reference as the seed gives it: a HEIC refused, the missing picture a weak one, any other uploaded. */
const asset = (src: string) => {
  const name = basename(src);
  if (name.endsWith('.heic')) return null;
  if (name === 'polytunnel.jpg') return { _ref: `image-${sha1(name)}-1600x1067-jpg`, _weak: true as const };
  return { _ref: `image-${sha1(name)}-800x600-${ext(name)}` };
};
const convert = (file: string) => toPortableText(body(file), asset);

type Block = Extract<PtBlock, { _type: 'block' }>;
const blocks = (all: PtBlock[]) => all.filter((b): b is Block => b._type === 'block');
const text = (b: Block) => b.children.map((c) => c.text).join('');
/** The marks of the span reading `words`, a link given as its address. */
const marksOf = (all: PtBlock[], words: string) => {
  for (const b of blocks(all))
    for (const c of b.children) if (c.text === words) return c.marks.map((m) => b.markDefs.find((d) => d._key === m)?.href ?? m);
  throw new Error(`No span reads ${words}.`);
};
const readBack = (all: PtBlock[], read: LinkRead = { dropped: 0 }) =>
  portableText(sanityImageUrls(all, { projectId: 'hillside', dataset: 'production' }), read);

describe('the Sanity seed', () => {
  it('writes each post’s text as the recording holds it', () => {
    const manifest = JSON.parse(readFileSync(`${REF}/manifest.json`, 'utf8')) as {
      posts: { file: string; slug: string; status: string }[];
      pictures: { missing: string[] };
    };
    const recorded = (JSON.parse(readFileSync(RECORDING, 'utf8')) as { result: { slug: { current: string }; body?: unknown }[] }).result;
    // Sanity names an uploaded picture by its file's SHA-1 and its size, which the recording says.
    const refs = [...readFileSync(RECORDING, 'utf8').matchAll(/"(image-[0-9a-f]{40}-\d+x\d+-[a-z]+)"/g)].map((m) => m[1]!);
    const uploaded = (src: string) => {
      const name = basename(src);
      if (name.endsWith('.heic')) return null;
      if (manifest.pictures.missing.includes(name)) return { _ref: `image-${sha1(name)}-1600x1067-${ext(name)}`, _weak: true as const };
      const hash = sha1(readFileSync(`${REF}/posts/pictures/${name}`));
      const ref = refs.find((r) => r.startsWith(`image-${hash}-`));
      if (!ref) throw new Error(`The recording holds no ${name}.`);
      return { _ref: ref };
    };
    // Every published post once, in the reference's order, which the query's `_createdAt` order keeps.
    const published = manifest.posts.filter((p) => p.status === 'published');
    expect(recorded.map((p) => p.slug.current)).toEqual(published.map((p) => p.slug));
    for (const [i, post] of recorded.entries())
      expect(toPortableText(body(published[i]!.file), uploaded), post.slug.current).toEqual(post.body);
  });

  it('marks emphasis, strikethrough, code and links as Portable Text decorators and annotations', () => {
    const compost = convert('posts/compost-heap.md');
    expect(marksOf(compost, 'greens')).toEqual(['em']);
    expect(marksOf(compost, 'a lot of')).toEqual(['strike-through']);
    expect(marksOf(compost, 'heap --turn')).toEqual(['code']);
    expect(marksOf(compost, 'the spring planting')).toEqual(['/notes/spring-planting/']);
    expect(marksOf(convert('posts/spring-planting.md'), 'two rounds')).toEqual(['strong']);
    const video = convert('posts/planting-day-video.md');
    expect(marksOf(video, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ')).toEqual(['https://www.youtube.com/watch?v=aqz-KE-bpKQ']);
    expect(marksOf(video, 'Map of the garden')[0]).toMatch(/^https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?/);
  });

  it('numbers footnotes in brackets with the notes a numbered list at the end, since Portable Text has no footnote', () => {
    const all = blocks(convert('posts/compost-heap.md'));
    expect(text(all[0]!)).toMatch(/some patience\.\[1\]$/);
    expect(text(all[1]!)).toMatch(/with a fork\.\[2\]$/);
    expect(all.slice(-2).map((b) => [b.listItem, b.level])).toEqual([
      ['number', 1],
      ['number', 1]
    ]);
    expect(text(all.at(-2)!)).toBe('Six months in summer, closer to a year over winter.');
  });

  it('gives headings, quotes, lists by level, a table a paragraph a row and code its own block', () => {
    const all = convert('posts/spring-planting.md');
    const words = blocks(all);
    expect(words.filter((b) => /^h\d$/.test(b.style)).map((b) => [b.style, text(b)])).toEqual([
      ['h2', 'What went in first'],
      ['h2', 'The second round'],
      ['h3', 'Spacing']
    ]);
    expect(words.filter((b) => b.listItem === 'bullet').map((b) => b.level)).toEqual([1, 1, 2, 2, 1]);
    expect(words.filter((b) => b.listItem === 'number')).toHaveLength(3);
    expect(words.filter((b) => b.style === 'blockquote').map(text)).toEqual(['Never trust an April sky. — our neighbour, every year']);
    expect(marksOf(all, 'Crop, Spacing, Rows')).toEqual(['strong']);
    const header = words.findIndex((b) => text(b) === 'Crop, Spacing, Rows');
    expect(words.slice(header + 1, header + 4).map(text)).toEqual(['Tomatoes, 60 cm, 2', 'Squash, 90 cm, 1', 'Beans, 20 cm, 3']);
    expect(all.filter((b) => b._type === 'code')).toEqual([
      { _type: 'code', _key: expect.any(String), code: 'start = 06:00\nevery = 48h  ; skip when rain > 5 mm' }
    ]);
  });

  it('references each picture with its alternative text, a missing one weakly, and leaves out a HEIC Sanity refuses', () => {
    const images = (file: string) => convert(file).filter((b) => b._type === 'image');
    expect(images('posts/seed-swap.md').map((b) => [b.asset._ref.split('-').at(-1), b.alt])).toEqual([
      ['jpg', 'Tomato seeds'],
      ['webp', 'Pea seeds'],
      ['png', 'Squash seeds']
    ]);
    expect(images('posts/missing-picture.md')).toEqual([
      {
        _type: 'image',
        _key: expect.any(String),
        asset: { _type: 'reference', _ref: `image-${sha1('polytunnel.jpg')}-1600x1067-jpg`, _weak: true },
        alt: 'The new polytunnel'
      }
    ]);
    expect(images('posts/new-logo.md').map((b) => b.asset._ref)).toEqual([`image-${sha1('logo.svg')}-800x600-svg`]);
    // The HEIC is left out because Sanity refused it, not because the converter skips one.
    const kept = toPortableText(body('posts/seed-swap.md'), (src) => ({ _ref: `image-${sha1(basename(src))}-800x600-${ext(src)}` }));
    expect(kept.filter((b) => b._type === 'image').map((b) => b.asset._ref.split('-').at(-1))).toEqual(['jpg', 'webp', 'png', 'heic']);
  });

  it('keys every block, span and link once in a post, each link mark naming a link of its own block', () => {
    for (const file of ['compost-heap', 'spring-planting', 'seed-swap', 'planting-day-video', 'missing-picture']) {
      const all = convert(`posts/${file}.md`);
      const keys = all.flatMap((b) => [b._key, ...(b._type === 'block' ? [...b.children, ...b.markDefs].map((c) => c._key) : [])]);
      expect(
        keys.every((k) => /^k[0-9a-z]{4}$/.test(k)),
        file
      ).toBe(true);
      expect(new Set(keys).size, file).toBe(keys.length);
      for (const b of blocks(all))
        for (const c of b.children)
          for (const m of c.marks)
            if (!['strong', 'em', 'strike-through', 'code'].includes(m))
              expect(
                b.markDefs.map((d) => d._key),
                file
              ).toContain(m);
    }
    expect(convert('posts/empty-post.md')).toEqual([]);
  });

  it('is read back by a sync as the same text: lists nested, links kept, pictures at their CDN address', () => {
    const planting = readBack(convert('posts/spring-planting.md'));
    expect(planting.filter((b) => b.type === 'ul').map((b) => ('depth' in b ? b.depth : 0))).toEqual([0, 1, 0]);
    expect(planting.filter((b) => b.type === 'ol')).toHaveLength(1);
    expect(planting.map((b) => b.type)).toEqual(expect.arrayContaining(['h2', 'h3', 'blockquote', 'pre', 'image']));
    expect(planting.find((b) => b.type === 'image')).toMatchObject({
      assetId: `$image:https://cdn.sanity.io/images/hillside/production/${sha1('beds.jpg')}-800x600.jpg`,
      alt: 'Six raised beds after the first round of planting'
    });

    // A relative link keeps its words, and is counted, with no page to read it from; a page's address resolves it.
    const unbased: LinkRead = { dropped: 0 };
    const compost = JSON.stringify(readBack(convert('posts/compost-heap.md'), unbased));
    expect(compost).toContain('by the time we start the spring planting.');
    expect(unbased.dropped).toBe(1);
    const based: LinkRead = { base: 'https://hillside.example/notes/compost-heap/', dropped: 0 };
    expect(JSON.stringify(readBack(convert('posts/compost-heap.md'), based))).toContain('https://hillside.example/notes/spring-planting/');
    expect(based.dropped).toBe(0);

    // Each video and the map keeps its link, not only its address as words.
    const read: LinkRead = { dropped: 0 };
    const linked = readBack(convert('posts/planting-day-video.md'), read)
      .flatMap((b) => ('spans' in b ? b.spans : []))
      .filter((sp) => sp.link)
      .map((sp) => [sp.text, JSON.stringify(sp.link)]);
    expect(linked.map(([words]) => words)).toEqual([
      'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      'https://vimeo.com/76979871',
      'Map of the garden'
    ]);
    expect(linked[0]![1]).toContain('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    expect(linked[1]![1]).toContain('https://vimeo.com/76979871');
    expect(linked[2]![1]).toContain('https://www.openstreetmap.org/export/embed.html');
    expect(read.dropped).toBe(0);
  });
});
