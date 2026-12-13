/**
 * The Storyblok seed's script (scripts/import-corpus/storyblok-richtext.ts, #5597): the reference content as the rich
 * text a Storyblok Richtext field stores. What Storyblok made of it was recorded (tests/import-corpus/storyblok/blog/),
 * and these keep the seed to that recording and read it back as a sync does.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { toRichText, type SbDoc } from '../../scripts/import-corpus/storyblok-richtext';
import { storyblokRichText, type LinkRead } from '../../src/main/sources/richtext';

const REF = 'tests/import-corpus/reference';
const RECORDING = 'tests/import-corpus/storyblok/blog/bodies/baseline-2.json';
const body = (file: string) => readFileSync(`${REF}/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

type Story = { slug: string; content: { body: SbDoc } };
const recorded = (JSON.parse(readFileSync(RECORDING, 'utf8')) as { stories: Story[] }).stories;
const manifest = JSON.parse(readFileSync(`${REF}/manifest.json`, 'utf8')) as { posts: { file: string; slug: string; status: string }[] };

/** Each picture's asset as Storyblok gave it, its ID and its address on the asset CDN, by its file's name. */
const assets = new Map<string, { id: number | null; filename: string }>();
JSON.stringify(recorded, (k, v: unknown) => {
  const a = v as { type?: unknown; attrs?: { id?: number | null; src?: string } };
  if (a && a.type === 'image' && typeof a.attrs?.src === 'string')
    assets.set(basename(a.attrs.src), { id: a.attrs.id ?? null, filename: a.attrs.src });
  return v;
});
const uploaded = (src: string) => {
  const a = assets.get(basename(src));
  if (!a) throw new Error(`The recording holds no ${src}.`);
  return a;
};

describe('the Storyblok seed', () => {
  it('writes each published post’s text as the recording holds it', () => {
    const published = manifest.posts.filter((p) => p.status === 'published');
    // Every published post once; the delivery API lists the newest story first.
    expect(recorded.map((s) => s.slug).sort()).toEqual(published.map((p) => slugify(p.slug)).sort());
    for (const s of recorded) {
      const post = published.find((p) => slugify(p.slug) === s.slug)!;
      expect(toRichText(body(post.file), uploaded), s.slug).toEqual(s.content.body);
    }
  });

  it('is read back by a sync as headings, lists, quotes, code and pictures in their places', () => {
    const read: LinkRead = { dropped: 0 };
    const all = recorded.flatMap((s) => storyblokRichText(s.content.body, read));
    expect(new Set(all.map((b) => b.type))).toEqual(new Set(['p', 'h2', 'h3', 'ul', 'ol', 'pre', 'blockquote', 'image']));
    const compost = storyblokRichText(recorded.find((s) => s.slug === 'compost-heap')!.content.body);
    expect(compost.find((b) => b.type === 'image')).toMatchObject({ assetId: expect.stringContaining('/compost-layers.png') });
    expect(compost.flatMap((b) => ('spans' in b ? b.spans : []))).toContainEqual({ text: 'heap --turn', code: true });
    // The missing picture keeps its place: the sync finds it gone when it fetches it.
    const polytunnel = storyblokRichText(recorded.find((s) => s.slug === 'polytunnel')!.content.body);
    expect(polytunnel.some((b) => b.type === 'image' && b.assetId.endsWith('/polytunnel.jpg'))).toBe(true);
  });
});
