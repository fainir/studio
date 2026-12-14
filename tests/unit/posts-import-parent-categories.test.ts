/**
 * A WordPress category whose stories are all filed in its children (#6285): WordPress lists a child's posts on each of
 * its parents' archives, so the parent comes in as a category of those posts, with its archive here, the links to it
 * reaching it and its old address kept, while each child keeps only its own.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import type { LinkValue, ProjectState, RichBlock } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite } from '../../src/main/posts-import/wordpress-dump';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { checkPlan, planOperations, planPostImport, type PostImportPlan } from '../../src/main/posts-import/plan';
import { applyOperations } from '@pipeline/apply';
import { termAncestors } from '../../src/main/posts-import/wordpress-taxonomies';
import type { ParsedSource } from '../../src/main/posts-import/source';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-parent-categories-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const field = (k: string, v: string) => `<${k}>${cdata(v)}</${k}>`;
const filed = (nicename: string, label: string) => `<category domain="category" nicename="${nicename}">${cdata(label)}</category>`;
const category = (id: number, slug: string, name: string, parent = '') =>
  `<wp:category><wp:term_id>${id}</wp:term_id>${field('wp:category_nicename', slug)}${field('wp:category_parent', parent)}${field('wp:cat_name', name)}</wp:category>`;
const item = (id: number, type: string, title: string, slug: string, body: string, extra = '') =>
  `<item>${field('title', title)}${field('link', `https://dispatch.example/${slug}/`)}<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('wp:post_name', slug)}${field('wp:status', 'publish')}${field('wp:post_date', '2026-11-02 10:00:00')}${field('wp:post_date_gmt', '2026-11-02 10:00:00')}<content:encoded>${cdata(body)}</content:encoded>${extra}</item>`;

/** A newspaper: Culture's stories all in On stage or Print & radio, and a page linking to Culture's archive. */
const DISPATCH = `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Dispatch</title><link>https://dispatch.example</link><wp:base_site_url>https://dispatch.example</wp:base_site_url><wp:base_blog_url>https://dispatch.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${[
  category(2, 'culture', 'Culture'),
  category(3, 'on-stage', 'On stage', 'culture'),
  category(4, 'print-radio', 'Print &amp; radio', 'culture'),
  category(5, 'waterfront', 'Waterfront'),
  item(11, 'post', 'Opening night', 'opening-night', '<p>Curtain up.</p>', filed('on-stage', 'On stage')),
  item(12, 'post', 'On the wireless', 'on-the-wireless', '<p>Tune in.</p>', filed('print-radio', 'Print &amp; radio')),
  item(13, 'post', 'Harbour walk', 'harbour-walk', '<p>Low tide.</p>', filed('waterfront', 'Waterfront')),
  item(14, 'page', 'Archive', 'archive', '<p>Read <a href="https://dispatch.example/desk/culture/">Culture</a>.</p>')
].join('')}</channel></rss>`;

const state = createStarterState('business', 'Dispatch', false);
const pages = Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const lookup = () => {
  const dir = mkdtempSync(join(scratch, 'pictures-'));
  return folderLookup(dir, realpathSync(dir));
};

async function fromDump(): Promise<ParsedSource> {
  const bytes = Buffer.from(
    dumpOfSite(readWxr(DISPATCH, 'export.xml'), { structure: '/%postname%/', options: [['category_base', 'desk']] }),
    'utf8'
  );
  const site = await readDumpSite(() =>
    (async function* () {
      yield new Uint8Array(bytes);
    })()
  );
  return wordpressSource(site, { label: 'dump.sql', pictures: lookup(), pages, withPages: true, readFrom: 'dump' });
}

/** `state` with `plan` imported, as committing it does. */
function imported(plan: PostImportPlan): ProjectState {
  checkPlan(state, plan);
  expect(plan.problems).toEqual([]);
  return applyOperations(state, planOperations(plan, new Map(plan.media.map((m) => [m.key, m.key])), [], { site: state.site })).state;
}

const links = (blocks: RichBlock[]): LinkValue[] =>
  blocks.flatMap((b) => ('spans' in b ? (b.spans ?? []).flatMap((s) => (s.link ? [s.link] : [])) : []));

describe('a WordPress parent category whose stories are in its children (#6285)', () => {
  it('files each post under its category’s parents too, after its own', async () => {
    const source = await wordpressSource(readWxr(DISPATCH, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    expect(source.posts.map((p) => [p.title, p.categories])).toEqual([
      [
        'Opening night',
        [
          { label: 'On stage', slug: 'on-stage', parent: 'Culture' },
          { label: 'Culture', slug: 'culture', inherited: true }
        ]
      ],
      [
        'On the wireless',
        [
          { label: 'Print & radio', slug: 'print-radio', parent: 'Culture' },
          { label: 'Culture', slug: 'culture', inherited: true }
        ]
      ],
      ['Harbour walk', [{ label: 'Waterfront', slug: 'waterfront' }]]
    ]);
  });

  it('keeps the parent’s archive with both children’s stories, its old address and the links to it; each child keeps its own', async () => {
    const plan = planPostImport(state, await fromDump(), '2026-12-14');
    expect(plan.problems).toEqual([]);
    // Each remembers the WordPress term it was made of (#6282).
    const of = (label: string, slug: string) => ({ label, wordpressSlug: `https://dispatch.example ${slug}` });
    expect(plan.taxonomies?.categories.terms).toEqual({
      'on-stage': of('On stage', 'on-stage'),
      culture: of('Culture', 'culture'),
      'print-radio': of('Print & radio', 'print-radio'),
      waterfront: of('Waterfront', 'waterfront')
    });
    const filedUnder = (id: string) => plan.posts.filter((p) => p.terms.categories?.includes(id)).map((p) => p.title);
    expect(filedUnder('culture')).toEqual(['Opening night', 'On the wireless']);
    expect(filedUnder('on-stage')).toEqual(['Opening night']);
    expect(filedUnder('print-radio')).toEqual(['On the wireless']);
    expect(plan.archiveRedirects).toEqual(
      expect.arrayContaining([
        { from: '/desk/culture/', to: '/blog/category/culture/' },
        { from: '/desk/culture/on-stage/', to: '/blog/category/on-stage/' },
        { from: '/desk/on-stage/', to: '/blog/category/on-stage/' }
      ])
    );
    const archive = plan.pages?.find((p) => p.title === 'Archive');
    expect(archive?.sections.flatMap(links)).toEqual([
      { type: 'collection', target: 'posts', term: { taxonomy: 'categories', id: 'culture' } }
    ]);
  });

  it('leaves out a parent whose name another category has too, which would take in that one’s posts', async () => {
    const SAME = DISPATCH.replace(
      category(4, 'print-radio', 'Print &amp; radio', 'culture'),
      category(4, 'culture-2', 'CULTURE', 'culture')
    ).replace(filed('print-radio', 'Print &amp; radio'), filed('culture-2', 'CULTURE'));
    const source = await wordpressSource(readWxr(SAME, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    expect(source.posts.slice(0, 2).map((p) => p.categories)).toEqual([
      [{ label: 'On stage', slug: 'on-stage', parent: 'Culture' }],
      [{ label: 'CULTURE', slug: 'culture-2', parent: 'Culture', namesake: true }]
    ]);
  });

  it('keeps a parent whose slug is uncategorized, filed under its own name', async () => {
    const SITE = DISPATCH.replace(
      category(2, 'culture', 'Culture'),
      category(2, 'uncategorized', 'Culture') + category(7, 'arts', 'Arts')
    ).replaceAll('<wp:category_parent><![CDATA[culture]]>', '<wp:category_parent><![CDATA[uncategorized]]>');
    const source = await wordpressSource(readWxr(SITE, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    expect(source.posts[0].categories).toEqual([
      { label: 'On stage', slug: 'on-stage', parent: 'Culture' },
      { label: 'Culture', slug: 'uncategorized', inherited: true }
    ]);
  });

  it('gives a parent only the room left once every category a post is filed under itself has it, never stopping the import', async () => {
    // Five posts in the grouping's 200 categories, the first in 49 and under a parent there's no room for then.
    const many = (n: number) => Array.from({ length: 50 }, (_, i) => `c${n * 50 + i}`);
    const SITE = DISPATCH.replace(
      /<wp:category>.*<\/channel>/,
      [
        category(2, 'desk', 'Desk'),
        ...many(0).map((slug, i) => category(100 + i, slug, `Topic ${slug}`, i === 0 ? 'desk' : '')),
        ...[0, 1, 2, 3].map((n) =>
          item(
            20 + n,
            'post',
            `Report ${n}`,
            `report-${n}`,
            '<p>Hi.</p>',
            (n ? many(n) : many(0).slice(0, 49)).map((slug) => filed(slug, `Topic ${slug}`)).join('')
          )
        ),
        // The first post's 50th category on a post of its own, so the first has room for its parent.
        item(24, 'post', 'Report 4', 'report-4', '<p>Hi.</p>', filed('c49', 'Topic c49'))
      ].join('') + '</channel>'
    );
    const source = await wordpressSource(readWxr(SITE, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    expect(source.posts[0].categories).toContainEqual({ label: 'Desk', slug: 'desk', inherited: true });
    const plan = planPostImport(state, source, '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.updateProblems).toEqual([]);
    expect(Object.keys(plan.taxonomies?.categories.terms ?? {})).toHaveLength(200);
    expect(plan.taxonomies?.categories.terms).not.toHaveProperty('desk');
    expect(plan.posts.map((p) => p.terms.categories?.length)).toEqual([49, 50, 50, 50, 1]);
    expect(plan.skipped).toContain(
      'The posts’ categories: a grouping can have at most 200 terms, so 1 parent category the posts are in only through their children is left off them, and its old address isn’t kept.'
    );
  });

  it('joins a term already here only where it is the parent’s own, and takes none a post has no room for', async () => {
    // A collection with another category called Culture, of another ID: the parent is left out rather than merged in.
    const OTHER = DISPATCH.replace(category(5, 'waterfront', 'Waterfront'), category(5, 'arts', 'Culture')).replace(
      filed('waterfront', 'Waterfront'),
      filed('arts', 'Culture')
    );
    const other = imported(
      planPostImport(
        state,
        await wordpressSource(
          readWxr(
            OTHER.replace(/<wp:category>(?:(?!<\/wp:category>).)*culture(?:(?!<\/wp:category>).)*<\/wp:category>/gs, ''),
            'export.xml'
          ),
          {
            label: 'export.xml',
            pictures: lookup(),
            pages,
            readFrom: 'export'
          }
        ),
        '2026-12-14'
      )
    );
    expect(other.collections.posts.settings.taxonomies?.categories.terms.arts).toEqual({
      label: 'Culture',
      wordpressSlug: 'https://dispatch.example arts'
    });
    const source = await fromDump();
    const merged = planPostImport(other, source, '2026-12-14');
    expect(merged.problems).toEqual([]);
    expect(merged.posts.find((p) => p.title === 'Opening night')?.terms.categories).toEqual(['on-stage']);
    // One made by hand, which no WordPress term is, isn't the parent's own either.
    const byHand = structuredClone(other);
    delete byHand.collections.posts.settings.taxonomies!.categories.terms.arts.wordpressSlug;
    const handMerged = planPostImport(byHand, source, '2026-12-14');
    expect(handMerged.posts.find((p) => p.title === 'Opening night')?.terms.categories).toEqual(['on-stage']);
    // The site imported again: the parent's term from the first import is its own, and it is filed there again.
    const again = planPostImport(imported(planPostImport(state, source, '2026-12-14')), await fromDump(), '2026-12-14');
    expect(again.problems).toEqual([]);
    expect(again.posts.find((p) => p.title === 'Opening night')?.terms.categories).toEqual(['on-stage', 'culture']);

    // A post already filed under 50 categories of its own takes no term for a parent, which another post can have.
    const many = Array.from({ length: 50 }, (_, i) => `c${i}`);
    const FULL = DISPATCH.replace(
      category(5, 'waterfront', 'Waterfront'),
      category(5, 'waterfront', 'Waterfront') +
        category(8, 'desk', 'Desk') +
        many.map((slug, i) => category(100 + i, slug, `Topic ${slug}`, i === 0 ? 'desk' : '')).join('')
    ).replace(filed('waterfront', 'Waterfront'), many.map((slug) => filed(slug, `Topic ${slug}`)).join(''));
    const full = planPostImport(
      state,
      await wordpressSource(readWxr(FULL, 'export.xml'), { label: 'export.xml', pictures: lookup(), pages, readFrom: 'export' }),
      '2026-12-14'
    );
    expect(full.problems).toEqual([]);
    expect(full.posts.find((p) => p.title === 'Harbour walk')?.terms.categories).toHaveLength(50);
    expect(full.taxonomies?.categories.terms).not.toHaveProperty('desk');
  });

  it('reads each term’s parents nearest first, leaving a slug two terms share and a loop alone', () => {
    const term = (id: string, slug: string, parent?: string) => ({
      id,
      taxonomy: 'category',
      slug,
      name: slug,
      ...(parent ? { parent } : {})
    });
    const ancestors = termAncestors(
      [
        term('1', 'arts'),
        term('2', 'culture', '1'),
        term('3', 'on-stage', '2'),
        term('4', 'twin', '2'),
        term('5', 'twin', '1'),
        term('6', 'loop-a', '7'),
        term('7', 'loop-b', '6'),
        { id: '8', taxonomy: 'post_tag', slug: 'tagged', name: 'tagged', parent: '1' }
      ],
      'category'
    );
    expect(Object.fromEntries([...ancestors].map(([slug, up]) => [slug, up.map((t) => t.slug)]))).toEqual({
      culture: ['arts'],
      'on-stage': ['culture', 'arts'],
      'loop-a': ['loop-b'],
      'loop-b': ['loop-a']
    });
  });
});
