/**
 * WP Job Manager's job listings in a WordPress import (#6215): a filled position, which the old site still shows with a
 * notice but lists no more, is kept a draft with that notice at the top of its text, so it is in neither the index nor
 * the feed until the author chooses; an open one keeps its employer, location, salary and how to apply. Only a `_filled`
 * of 1 is filled. An export, a database dump and what a review keeps of either read alike, and a position filled or
 * reopened since an earlier import is a change the review shows.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readWordPressDump } from '../../src/main/posts-import/wordpress-dump';
import { keptItem, keptSiteHeader, wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import type { WordPressSite } from '../../src/main/posts-import/wordpress-site';
import type { ParsedSource, SourcePost } from '../../src/main/posts-import/source';
import { generateRssFeed } from '../../src/generator/rss';
import { jobDetails } from '../../src/main/posts-import/wordpress-jobs';
import { postMeta } from '../../src/main/posts-import/wordpress-meta';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-jobs-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const item = (id: number, title: string, slug: string, content: string, extra = '', status = 'publish', type = 'job_listing') =>
  `<item><wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/job/${slug}/`)}${field('wp:status', status)}${field('wp:post_date', `2026-11-0${id % 10} 09:00:00`)}${field('wp:post_date_gmt', `2026-11-0${id % 10} 08:00:00`)}<content:encoded><![CDATA[${content}]]></content:encoded>${extra}</item>`;

const APPLY = '<p>Apply by Friday.</p>';
const hiring = (company: string) =>
  meta('_company_name', company) + meta('_job_location', 'Leeds') + meta('_job_salary', '32,000') + meta('_job_salary_currency', 'GBP');

/** The board: two open roles, two filled, one whose `_filled` is there but empty, an expired one and a draft. */
const board = (filled: { kiln: string; glaze: string }) =>
  `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Clay Rooms</title><link>https://old.example</link><language>en-GB</language><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${[
    item(
      1,
      'Kiln assistant',
      'kiln-assistant',
      APPLY,
      meta('_filled', filled.kiln) + hiring('Clay Rooms') + meta('_job_salary_unit', 'YEAR') + meta('_application', 'jobs@old.example')
    ),
    item(
      2,
      'Glaze technician',
      'glaze-technician',
      APPLY,
      meta('_filled', filled.glaze) + hiring('Clay Rooms') + meta('_remote_position', '1') + meta('_application', 'careers.example/apply')
    ),
    item(3, 'Studio manager', 'studio-manager', APPLY, meta('_filled', '1') + meta('_application', 'jobs@old.example')),
    item(
      4,
      'Weekend tutor',
      'weekend-tutor',
      APPLY,
      meta('_filled', '') + meta('_company_name', 'Clay Rooms') + meta('_application', 'http://www.old.example/apply/')
    ),
    item(5, 'Summer intern', 'summer-intern', APPLY, meta('_filled', '0'), 'expired'),
    item(6, 'Packer', 'packer', APPLY, '', 'draft'),
    item(7, 'Studio news', 'studio-news', '<p>News.</p>', '', 'publish', 'post')
  ].join('')}</channel></rss>`;

const OPEN_KILN = board({ kiln: '0', glaze: '1' });
const FILLED_KILN = board({ kiln: '1', glaze: '0' });

async function read(site: WordPressSite): Promise<ParsedSource> {
  return wordpressSource(site, {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: {},
    postTypes: ['job_listing'],
    readFrom: 'export'
  });
}

const byTitle = (src: ParsedSource, title: string): SourcePost => src.posts.find((p) => p.title === title)!;
/** The body as plain lines, each strong run marked and each link's target named after its words. */
const lines = (p: SourcePost) =>
  p.body.map((b) =>
    'spans' in b
      ? b.spans.map((s) => (s.strong ? `**${s.text}**` : s.link ? `${s.text} <${s.link.type}:${s.link.target}>` : s.text)).join('')
      : b.type
  );

/** The source imported into `state`, every post updated, as the review's import commits it. */
function commit(state: ProjectState, source: ParsedSource): { plan: ReturnType<typeof planPostImport>; after: ProjectState } {
  const plan = planPostImport(state, source, '2026-12-14');
  const chosen = selectPlan(plan, 'update');
  expect(chosen.problems).toEqual([]);
  return { plan, after: applyOperations(state, planOperations(chosen, new Map())).state };
}

describe('WP Job Manager’s job listings in a WordPress import (#6215)', () => {
  it('keeps a filled position a draft that opens with its notice, and writes an open one’s employer, place, pay and how to apply', async () => {
    const src = await read(readWxr(OPEN_KILN, 'export.xml'));
    expect(src.posts.map((p) => p.title)).toEqual([
      'Kiln assistant',
      'Glaze technician',
      'Studio manager',
      'Weekend tutor',
      'Summer intern',
      'Packer'
    ]);

    const open = byTitle(src, 'Kiln assistant');
    expect([open.draft, open.draftReason]).toEqual([false, undefined]);
    expect(lines(open)).toEqual(['**Employer:** Clay Rooms', '**Location:** Leeds', '**Salary:** 32,000 GBP per year', 'Apply by Friday.']);
    // An email address it took applications at may have been kept private behind a form: it is named, never published.
    expect(open.notes).toEqual([
      'Its job’s employer, location and salary are written at the top of its text, as the old site showed them: check them before the site goes live.',
      'Applications went to jobs@old.example on the old site. It is left out of its text, as the old page may have kept it private behind an application form: add it if the page showed it.'
    ]);

    const filled = byTitle(src, 'Glaze technician');
    expect(filled).toMatchObject({ draft: true, wasLive: true, draftReason: 'its position was filled' });
    // The notice first, then what the page still says of the job, but no way to apply.
    expect(lines(filled)).toEqual([
      '**This position has been filled.**',
      '**Employer:** Clay Rooms',
      '**Location:** Leeds (remote)',
      '**Salary:** 32,000 GBP',
      'Apply by Friday.'
    ]);
    expect(filled.notes[0]).toMatch(
      /^Its position was filled on the old site, which kept its page but no longer took applications\. It stays a draft/
    );
    expect(filled.notes.slice(1)).toEqual([
      'Its job’s employer, location and salary are written at the top of its text, as the old site showed them: check them before the site goes live.'
    ]);
    expect(lines(byTitle(src, 'Studio manager'))).toEqual(['**This position has been filled.**', 'Apply by Friday.']);
    expect(byTitle(src, 'Studio manager').draftReason).toBe('its position was filled');

    // A `_filled` that is there but empty, or 0, is no filled position.
    const tutor = byTitle(src, 'Weekend tutor');
    expect([tutor.draft, tutor.draftReason, lines(tutor)]).toEqual([false, undefined, ['**Employer:** Clay Rooms', 'Apply by Friday.']]);
    // Its application page was the old site's own, which is not at that address once the site moves.
    expect(tutor.notes[1]).toBe(
      'Applications went to http://www.old.example/apply/ on the old site: link its text to that page here before the site goes live.'
    );
    // Expired and draft listings are held for their status, as before.
    expect(byTitle(src, 'Summer intern')).toMatchObject({ draft: true, draftReason: expect.stringMatching(/expired/) });
    expect(byTitle(src, 'Packer').draft).toBe(true);

    // The review names each held listing for the author.
    const plan = planPostImport(createStarterState('business', 'Studio', false), src, '2026-12-14');
    expect(plan.posts.filter((p) => p.draft).map((p) => p.title)).toEqual([
      'Glaze technician',
      'Studio manager',
      'Summer intern',
      'Packer'
    ]);
  });

  it('leaves filled positions out of the index and the feed, and sees a position filled or reopened since', async () => {
    const titles = (st: ProjectState) =>
      Object.values(st.collections.posts.entries)
        .filter((e) => !e.draft)
        .map((e) => e.title)
        .sort();
    const feed = (st: ProjectState) => generateRssFeed(st) ?? '';

    // A site with a public address, so it has a feed.
    const start = createStarterState('business', 'Studio', false);
    start.site.baseUrl = 'https://new.example';
    const { after: first } = commit(start, await read(readWxr(OPEN_KILN, 'export.xml')));
    expect(feed(first)).toContain('<rss');
    expect(titles(first)).toEqual(expect.arrayContaining(['Kiln assistant', 'Weekend tutor']));
    expect(titles(first)).not.toEqual(expect.arrayContaining(['Glaze technician']));
    expect(titles(first)).not.toContain('Studio manager');
    expect(feed(first)).toContain('Kiln assistant');
    expect(feed(first)).not.toContain('Glaze technician');
    expect(feed(first)).not.toContain('Studio manager');

    // The kiln role filled and the glaze one reopened on the old site: the review shows both, and updating swaps them.
    const { plan, after: second } = commit(first, await read(readWxr(FILLED_KILN, 'export.xml')));
    const differs = (t: string) => plan.posts.find((p) => p.title === t)?.existing?.differs ?? [];
    expect(differs('Kiln assistant')).toEqual(expect.arrayContaining(['text', 'status']));
    expect(differs('Glaze technician')).toEqual(expect.arrayContaining(['text', 'status']));
    expect(differs('Studio manager')).toEqual([]);
    expect(titles(second)).toContain('Glaze technician');
    expect(titles(second)).not.toContain('Kiln assistant');
    // Updating rewrote each text: the reopened role says how to apply, with the address read as the plugin reads it.
    const body = (st: ProjectState, t: string) => {
      const e = Object.values(st.collections.posts.entries).find((x) => x.title === t)!;
      return e.body.flatMap((b) => ('spans' in b ? [b.spans.map((x) => x.text).join('')] : []));
    };
    expect(body(second, 'Kiln assistant')[0]).toBe('This position has been filled.');
    expect(body(second, 'Glaze technician')).toEqual([
      'Employer: Clay Rooms',
      'Location: Leeds (remote)',
      'Salary: 32,000 GBP',
      'Apply: http://careers.example/apply',
      'Apply by Friday.'
    ]);
    const apply = Object.values(second.collections.posts.entries)
      .find((x) => x.title === 'Glaze technician')!
      .body.flatMap((b) => ('spans' in b ? b.spans : []))
      .find((x) => x.link);
    expect(apply?.link).toMatchObject({ type: 'url', target: 'http://careers.example/apply' });
    expect(feed(second)).toContain('Glaze technician');
    expect(feed(second)).not.toContain('Kiln assistant');
  });

  it('reads the same listings from what a review keeps of the export, and from a compressed database backup', async () => {
    const site = readWxr(OPEN_KILN, 'export.xml');
    const strip = (src: ParsedSource) => src.posts.map((p) => [p.title, p.draft, p.draftReason ?? null, p.body, p.notes]);
    const kept: WordPressSite = { ...keptSiteHeader(site), items: site.items.map((i) => keptItem(i)) };
    expect(strip(await read(kept))).toEqual(strip(await read(site)));

    const file = join(scratch, 'site.sql.gz');
    writeFileSync(file, gzipSync(dumpOfSite(site)));
    const dump = await readWordPressDump(file, {}, undefined, undefined, false, ['job_listing']);
    if (!('posts' in dump)) throw new Error('expected one site');
    // Every listing as the export reads it: its status, its notice and details, and its notes.
    const listing = (src: ParsedSource) => src.posts.map((p) => [p.title, p.draft, p.draftReason ?? null, lines(p), p.notes]);
    expect(listing(dump)).toEqual(listing(await read(site)));
    // The board with the two roles swapped: the open one's address without a scheme reads the same from a backup.
    const swapped = readWxr(FILLED_KILN, 'export.xml');
    writeFileSync(file, gzipSync(dumpOfSite(swapped)));
    const dumped = await readWordPressDump(file, {}, undefined, undefined, false, ['job_listing']);
    if (!('posts' in dumped)) throw new Error('expected one site');
    expect(listing(dumped)).toEqual(listing(await read(swapped)));
    expect(lines(byTitle(dumped, 'Glaze technician'))).toContain(
      '**Apply:** http://careers.example/apply <url:http://careers.example/apply>'
    );
    expect(byTitle(dump, 'Glaze technician')).toMatchObject({ draft: true, draftReason: 'its position was filled' });
    expect(lines(byTitle(dump, 'Glaze technician')).slice(0, 3)).toEqual([
      '**This position has been filled.**',
      '**Employer:** Clay Rooms',
      '**Location:** Leeds (remote)'
    ]);
  });

  it('names what a filled listing whose text could not be read leaves out', async () => {
    const broken = OPEN_KILN.replace(
      `${APPLY}]]></content:encoded>${meta('_filled', '1')}`,
      `]]></content:encoded>${meta('_elementor_edit_mode', 'builder')}${meta('_elementor_data', '[{"elType":')}${meta('_filled', '1')}`
    );
    expect(broken).not.toBe(OPEN_KILN);
    const filled = byTitle(await read(readWxr(broken, 'export.xml')), 'Glaze technician');
    expect([filled.unread, filled.body, filled.draft]).toEqual([true, [], true]);
    // An unreadable post already here is left as it is by an update, so nothing says it stays a draft.
    expect(filled.notes).toContain(
      'Its position was filled on the old site, which kept its page but no longer took applications, but its text could not be read, so nothing here says so: add the notice, or keep the post a draft, before the site goes live.'
    );
    expect(filled.notes).toContain(
      'Its job’s employer, location and salary could not be written, since its text could not be read. Employer: Clay Rooms. Location: Leeds (remote). Salary: 32,000 GBP.'
    );
    expect(filled.notes.join(' ')).not.toContain('now opens');
  });
  it('writes an application address on another site as a link, and names every other one in a note, never dropping it', () => {
    const apply = (value: string, filled = '0') =>
      jobDetails(
        'job_listing',
        postMeta([
          ['_filled', filled],
          ['_application', value]
        ]),
        'https://old.example'
      );
    const link = (value: string) => {
      const d = apply(value)!;
      const span = d.blocks.flatMap((b) => ('spans' in b ? b.spans : [])).find((x) => x.link);
      return span ? { text: span.text, link: span.link } : { notes: d.notes };
    };
    expect(link('https://jobs.example/apply')).toEqual({
      text: 'https://jobs.example/apply',
      link: { type: 'url', target: 'https://jobs.example/apply' }
    });
    // A long address, a token in its query, is a link as it is; one past 800 characters is named, clipped.
    const long = `https://jobs.example/apply?token=${'a'.repeat(500)}`;
    expect(link(long)).toEqual({ text: long, link: { type: 'url', target: long } });
    const tooLong = `https://jobs.example/apply?token=${'a'.repeat(800)}`;
    expect(link(tooLong)).toEqual({
      notes: [
        `Applications went to “${tooLong.slice(0, 299)}…” on the old site, which can’t be read as an email or web address: say how to apply in its text before the site goes live.`
      ]
    });
    // Without a scheme, read as the plugin reads it, a port included.
    expect(link('careers.example:8443/apply')).toEqual({
      text: 'http://careers.example:8443/apply',
      link: { type: 'url', target: 'http://careers.example:8443/apply' }
    });
    expect(link('https://[2001:db8::1]/apply')).toEqual({
      text: 'https://[2001:db8::1]/apply',
      link: { type: 'url', target: 'https://[2001:db8::1]/apply' }
    });
    // The old site's own page, by any spelling of its host, is named for the author to link.
    for (const own of ['https://old.example./apply', 'http://WWW.old.example/apply'])
      expect(link(own)).toEqual({
        notes: [`Applications went to ${own} on the old site: link its text to that page here before the site goes live.`]
      });
    // An email address, with or without its scheme, is never published.
    expect(link('mailto:jobs@old.example')).toEqual({
      notes: [
        'Applications went to jobs@old.example on the old site. It is left out of its text, as the old page may have kept it private behind an application form: add it if the page showed it.'
      ]
    });
    // One that can't be read is named, never lost.
    for (const odd of ['https://?x=1', 'ftp://jobs.example/apply', 'apply in person', 'localhost/apply'])
      expect(link(odd)).toEqual({
        notes: [
          `Applications went to “${odd}” on the old site, which can’t be read as an email or web address: say how to apply in its text before the site goes live.`
        ]
      });
    // A filled position takes no applications, so nothing of its address is written or named.
    expect(apply('https://jobs.example/apply', '1')!.notes.join(' ')).not.toContain('jobs.example');
    // `_filled` is checked only when it is 1.
    for (const value of ['', '0', 'no', ' '])
      expect(apply('https://jobs.example/apply', value)!.blocks[0]).not.toEqual({
        type: 'p',
        spans: [{ text: 'This position has been filled.', strong: true }]
      });
  });

  it('names an unreadable open listing’s details for the author, its application address among its notes', () => {
    const meta = postMeta([
      ['_filled', '0'],
      ['_company_name', 'Clay Rooms'],
      ['_job_salary', '14'],
      ['_job_salary_unit', 'hour'],
      ['_application', 'https://jobs.example/apply']
    ]);
    expect(jobDetails('job_listing', meta, 'https://old.example', false)).toEqual({
      blocks: [
        { type: 'p', spans: [{ text: 'Employer:', strong: true }, { text: ' Clay Rooms' }] },
        { type: 'p', spans: [{ text: 'Salary:', strong: true }, { text: ' 14 per hour' }] },
        {
          type: 'p',
          spans: [
            { text: 'Apply:', strong: true },
            { text: ' ' },
            { text: 'https://jobs.example/apply', link: { type: 'url', target: 'https://jobs.example/apply' } }
          ]
        }
      ],
      notes: [
        'Its job’s employer, salary and how to apply could not be written, since its text could not be read. Employer: Clay Rooms. Salary: 14 per hour. Apply: https://jobs.example/apply.'
      ]
    });
    // Any other post type says nothing.
    expect(jobDetails('post', meta, 'https://old.example')).toBeNull();
  });
});
