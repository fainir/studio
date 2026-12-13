/**
 * The Ghost seed's script (scripts/import-corpus/ghost-seed.ts, #5593): the reference content as the HTML Ghost's
 * importer reads, and the Admin API token it signs. What Ghost made of it was checked against a real Ghost when the
 * script was written; these keep the shapes that check depended on.
 */
import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { adminToken, convert, slugify } from '../../scripts/import-corpus/ghost-html';

const REF = 'tests/import-corpus/reference';
const body = (file: string) => readFileSync(`${REF}/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');
const pictures = (src: string) => `/content/images/${src.split('/').pop()}`;

describe('the Ghost seed', () => {
  it('gives a gallery picture its size, which Ghost needs to keep it', () => {
    const sizes = new Map([['packet-tomato.jpg', { width: 600, height: 800 }]]);
    const html = convert(body('posts/seed-swap.md'), pictures, sizes);
    expect(html).toContain('<figure class="kg-card kg-gallery-card kg-width-wide">');
    expect(html).toContain('<img src="/content/images/packet-tomato.jpg" width="600" height="800" alt="Tomato seeds">');
    // A picture with no size known still goes in, without one.
    expect(html).toContain('<img src="/content/images/packet-bean.heic" alt="Bean seeds">');
    expect(html.match(/kg-gallery-image/g)).toHaveLength(4);
  });

  it('puts a table and raw HTML in HTML cards, since Ghost’s editor has no table', () => {
    const table = convert(body('posts/spring-planting.md'), pictures);
    expect(table).toMatch(/<!--kg-card-begin: html--><table><thead><tr><th>Crop<\/th><th style="text-align: right">Spacing<\/th>/);
    expect(table).toContain('<td style="text-align: center">2</td>');
    const map = convert(body('posts/planting-day-video.md'), pictures);
    expect(map).toMatch(/<!--kg-card-begin: html-->\n?<iframe src="https:\/\/www\.openstreetmap\.org\//);
    expect(map).toContain('<!--kg-card-end: html-->');
  });

  it('makes YouTube and Vimeo addresses embed cards, and a captioned picture an image card with its caption', () => {
    const video = convert(body('posts/planting-day-video.md'), pictures);
    expect(video).toContain(
      '<figure class="kg-card kg-embed-card"><iframe width="200" height="113" src="https://www.youtube.com/embed/aqz-KE-bpKQ?feature=oembed"'
    );
    expect(video).toContain('src="https://player.vimeo.com/video/76979871?app_id=122963"');
    expect(convert(body('posts/spring-planting.md'), pictures)).toContain(
      '<figure class="kg-card kg-image-card kg-card-hascaption"><img src="/content/images/beds.jpg" alt="Six raised beds after the first round of planting"><figcaption>The beds after the first round</figcaption></figure>'
    );
  });

  it('numbers footnotes in the order they are cited, with links both ways', () => {
    const html = convert(body('posts/compost-heap.md'), pictures);
    expect(html).toContain('<s>a lot of</s> some patience.<sup id="fnref1"><a href="#fn1">1</a></sup>');
    expect(html).toContain('<hr><ol><li id="fn1">Six months in summer, closer to a year over winter. <a href="#fnref1">↩</a></li>');
    expect(html).toContain('<code>heap --turn</code>');
    expect(html).toContain('<a href="/notes/spring-planting/">the spring planting</a>');
  });

  it('nests a list, and leaves an empty post empty', () => {
    expect(convert(body('posts/spring-planting.md'), pictures)).toContain(
      '<li>Onion sets, 10 cm apart<ul><li>red onions in bed 2</li><li>white onions in bed 4</li></ul></li>'
    );
    expect(convert(body('posts/empty-post.md'), pictures)).toBe('');
  });

  it('slugs an address as Ghost does, its accents dropped', () => {
    expect(slugify('Été en Fête 2026')).toBe('ete-en-fete-2026');
    expect(slugify('Kenji Watanabe')).toBe('kenji-watanabe');
  });

  it('signs an Admin API token with the integration’s key, for five minutes, for /admin/', () => {
    const secret = 'ab'.repeat(32);
    const token = adminToken(`key-id:${secret}`, 1_000);
    const [head, claims, signature] = token.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT', kid: 'key-id' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({ iat: 1_000, exp: 1_300, aud: '/admin/' });
    expect(signature).toBe(createHmac('sha256', Buffer.from(secret, 'hex')).update(`${head}.${claims}`).digest('base64url'));
  });
});
