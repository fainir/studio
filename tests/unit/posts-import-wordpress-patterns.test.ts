/**
 * Synced patterns (#6160): a page or post that shows one (`<!-- wp:block {"ref":99} /-->`) brings its blocks where it
 * shows them, as its own, from an export of all content and a database alike, and never as a page of its own. One the
 * file doesn't hold, or WordPress doesn't show, is named on each page it leaves short.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import type { ProjectState } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { keptItem, wordpressSource, withPatterns } from '../../src/main/posts-import/wordpress-source';
import { readWordPressDump } from '../../src/main/posts-import/wordpress-dump';
import { folderLookup } from '../../src/main/posts-import/pictures';
import type { SourcePage } from '../../src/main/posts-import/source';
import { dumpOfSite } from './wordpress-dump-fixture';

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const BASE = readFileSync(join(__dirname, 'fixtures', 'posts-import', 'wordpress', 'export.xml'), 'utf8');

function item(id: number, type: string, title: string, link: string, content: string, status = 'publish'): string {
  return [
    '<item>',
    `<title>${cdata(title)}</title>`,
    `<link>${link}</link>`,
    `<content:encoded>${cdata(content)}</content:encoded>`,
    `<wp:post_id>${id}</wp:post_id>`,
    `<wp:post_name>${cdata(link.split('/').filter(Boolean).at(-1) ?? '')}</wp:post_name>`,
    `<wp:status>${cdata(status)}</wp:status>`,
    `<wp:post_type>${cdata(type)}</wp:post_type>`,
    '</item>'
  ].join('');
}

const para = (text: string) => `<!-- wp:paragraph -->\n<p>${text}</p>\n<!-- /wp:paragraph -->`;
const ref = (id: number) => `<!-- wp:block {"ref":${id}} /-->`;

/** The collection instructions: a heading, a paragraph and a link to another page, as the issue's pattern was. */
const COLLECT = [
  '<!-- wp:heading -->\n<h2 class="wp-block-heading">Collection</h2>\n<!-- /wp:heading -->',
  para('Pick up from 4pm at the north gate.'),
  para('<a href="https://riverside.example/directions/">Directions to the gate</a>')
].join('\n\n');

const PATTERNS = [
  item(99, 'wp_block', 'Collection instructions', 'https://riverside.example/?p=99', COLLECT),
  // A pattern that shows another inside it.
  item(100, 'wp_block', 'Footer note', 'https://riverside.example/?p=100', [para('Questions? Ask at the desk.'), ref(101)].join('\n\n')),
  item(101, 'wp_block', 'Opening hours', 'https://riverside.example/?p=101', para('Open daily 9 to 5.')),
  item(102, 'wp_block', 'Old offer', 'https://riverside.example/?p=102', para('Half price kilns.'), 'draft'),
  item(103, 'wp_block', 'Loop', 'https://riverside.example/?p=103', [para('Loop words.'), ref(103)].join('\n\n')),
  item(104, 'wp_block', 'Never used', 'https://riverside.example/?p=104', para('Nobody shows this.'))
];

const PAGES = [
  item(
    30,
    'page',
    'Workshop collection',
    'https://riverside.example/workshops/collect/',
    [para('Before the pattern.'), ref(99), para('After the pattern.')].join('\n\n')
  ),
  item(
    31,
    'page',
    'Residency collection',
    'https://riverside.example/residencies/collect/',
    [para('Residents arrive Monday.'), ref(99), para('Bring a smock.'), ref(99), ref(100)].join('\n\n')
  ),
  item(32, 'page', 'Offers', 'https://riverside.example/offers/', [para('This month.'), ref(102), ref(103)].join('\n\n')),
  item(33, 'page', 'Directions', 'https://riverside.example/directions/', para('Take the river path.'))
];

const exportOf = (items: string[]) => BASE.replace('</channel>', `${items.join('')}</channel>`);

const fresh = () => createStarterState('business', 'Riverside Bakery', false);
const pagesOf = (state: ProjectState) => Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));

const read = (xml: string) =>
  wordpressSource(readWxr(xml, 'export.xml'), {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: pagesOf(fresh()),
    withPages: true,
    readFrom: 'export'
  });

/** The words a page brings, wherever its blocks put them, in order. */
const words = (page: SourcePage | undefined) => JSON.stringify(page ?? null);
const order = (page: SourcePage | undefined, ...said: string[]) => {
  const text = words(page);
  // Each found after the one before it, so a repeat is found again further on.
  let from = 0;
  for (const s of said) {
    const at = text.indexOf(s, from);
    expect(at, `${s} after ${from} in ${text}`).toBeGreaterThanOrEqual(0);
    from = at + s.length;
  }
};
const count = (page: SourcePage | undefined, said: string) => words(page).split(said).length - 1;

describe('synced patterns where they are used (#6160)', () => {
  it('brings a pattern’s blocks in its place on every page that uses it, repeated and nested in order', async () => {
    const src = await read(exportOf([...PATTERNS, ...PAGES]));
    const page = (title: string) => src.pages?.find((p) => p.title === title);
    // No pattern comes as a page of its own.
    const titles = src.pages?.map((p) => p.title) ?? [];
    expect(titles).toEqual(expect.arrayContaining(['Directions', 'Offers', 'Residency collection', 'Workshop collection']));
    for (const pattern of ['Collection instructions', 'Footer note', 'Opening hours', 'Old offer', 'Loop', 'Never used'])
      expect(titles).not.toContain(pattern);

    const workshop = page('Workshop collection');
    order(
      workshop,
      'Before the pattern.',
      'Collection',
      'Pick up from 4pm at the north gate.',
      'Directions to the gate',
      'After the pattern.'
    );
    // Its link goes to the page imported, as one written in the page itself does.
    expect(words(workshop)).toContain('"link":{"type":"page","target":"page:wp:33"}');
    expect(workshop?.notes ?? []).toEqual([]);

    const residency = page('Residency collection');
    expect(count(residency, 'Pick up from 4pm at the north gate.')).toBe(2);
    order(
      residency,
      'Residents arrive Monday.',
      'Pick up from 4pm',
      'Bring a smock.',
      'Pick up from 4pm',
      'Questions? Ask at the desk.',
      'Open daily 9 to 5.'
    );
    expect(residency?.notes ?? []).toEqual([]);

    // The patterns used are never said to be left out; the one no page uses, and one WordPress doesn't show, are.
    const said = src.skipped.join('\n');
    expect(said).not.toMatch(/Collection instructions|Footer note|Opening hours|Loop/);
    expect(src.skipped).toContainEqual(
      '2 patterns (“Old offer” and “Never used”): a pattern comes in only as part of a post or page brought that uses it.'
    );
  });

  it('names on the page a pattern WordPress shows nothing of: a draft, or one used inside itself', async () => {
    const src = await read(exportOf([...PATTERNS, ...PAGES]));
    const offers = src.pages?.find((p) => p.title === 'Offers');
    expect(words(offers)).not.toContain('Half price kilns.');
    // Its own words once, where the page uses it, and nothing where it uses itself.
    expect(count(offers, 'Loop words.')).toBe(1);
    expect(offers?.notes).toEqual(
      expect.arrayContaining([
        'The synced pattern “Old offer” it uses was left out: WordPress shows only a published pattern without a password.',
        'The synced pattern “Loop” was left out where used inside itself, as WordPress leaves it out.'
      ])
    );
  });

  it('names every page a pattern the export doesn’t include leaves short, as an export of pages alone does', async () => {
    const src = await read(exportOf(PAGES));
    const notes = (title: string) => src.pages?.find((p) => p.title === title)?.notes ?? [];
    const missing = (ids: string, n = 1) =>
      `${n === 1 ? 'A synced pattern' : `${n} synced patterns`} it uses (ID ${ids}) ${n === 1 ? 'was' : 'were'} left out where ${
        n === 1 ? 'it was' : 'they were'
      } shown: the export does not include ${n === 1 ? 'it' : 'them'}. Export All content to bring synced patterns along.`;
    expect(notes('Workshop collection')).toContain(missing('99'));
    expect(notes('Residency collection')).toContain(missing('99, 100', 2));
    expect(notes('Directions')).toEqual([]);
    // The words around it still come, in order.
    order(
      src.pages?.find((p) => p.title === 'Workshop collection'),
      'Before the pattern.',
      'After the pattern.'
    );
  });

  it('keeps a pattern’s text for a review’s later choices', async () => {
    const site = readWxr(exportOf([...PATTERNS, ...PAGES]), 'export.xml');
    const kept = { ...site, items: site.items.map((i) => keptItem(i)) };
    const src = await wordpressSource(kept, {
      label: 'export.xml',
      pictures: folderLookup('/nowhere', '/nowhere'),
      pages: pagesOf(fresh()),
      withPages: true,
      readFrom: 'export'
    });
    order(
      src.pages?.find((p) => p.title === 'Workshop collection'),
      'Before the pattern.',
      'Pick up from 4pm at the north gate.',
      'After the pattern.'
    );
  });

  it('brings a pattern’s own words where a use gave it words of its own, and says so', () => {
    const patterns = new Map([['99', { content: para('Open 9 to 5.'), title: 'Hours', shown: true }]]);
    const own = withPatterns('<!-- wp:block {"ref":99,"content":{"Hours":{"content":"Open 10 to 4."}}} /-->', patterns, 'dump');
    expect(own.content).toContain('Open 9 to 5.');
    expect(own.notes).toEqual([
      'The words it gave the synced pattern “Hours” were left out: the pattern’s own words came in. Check them before publishing.'
    ]);
    // An earlier Gutenberg named them `overrides`.
    expect(withPatterns('<!-- wp:block {"ref":99,"overrides":{"Hours":{"content":"x"}}} /-->', patterns, 'dump').notes).toHaveLength(1);
  });

  it('reads a damaged block as what it is, never past its own end', () => {
    const patterns = new Map([['99', { content: para('Pattern words.'), title: 'Hours', shown: true }]]);
    expect(withPatterns('<!-- wp:block {"ref":7} /-->', patterns, 'dump').notes).toEqual([
      'A synced pattern it uses (ID 7) was left out where it was shown: the database does not hold it.'
    ]);
    expect(withPatterns('<!-- wp:block {"ref":} /-->', patterns, 'backup').notes).toEqual([
      'A synced pattern it uses was left out: the block that shows it is damaged.'
    ]);
    expect(withPatterns(para('Nothing to see.'), patterns, 'export')).toEqual({ content: para('Nothing to see.'), notes: [] });
    // A comment that never ends where a block's does takes nothing after it with it.
    const open = withPatterns(`<!-- wp:block {"ref":99} -->${para('Between.')}<!-- wp:block {"ref":99} /-->`, patterns, 'export');
    expect(open.content).toContain('Between.');
    expect(open.content.split('Pattern words.').length - 1).toBe(1);
    // A block's start in another's attributes is part of that comment, as WordPress reads it, never one of its own.
    const quoted = withPatterns(`<!-- wp:block {"ref":99,"note":"<!-- wp:block {"} /-->${para('Kept.')}`, patterns, 'export');
    expect(quoted.notes).toEqual([]);
    expect(quoted.content).toContain('Pattern words.');
    expect(quoted.content).toContain('Kept.');
    const inner = withPatterns(`<!-- wp:block {"ref" <!-- wp:block {"ref":99} /-->${para('Kept.')}`, patterns, 'export');
    expect(inner.content).toContain('/-->');
    expect(inner.content).toContain('Kept.');
    // One left out stays as an empty block, so a page of nothing else never reads as empty, without the words a use gave it,
    // which could read as a shop's shortcode.
    expect(withPatterns('<!-- wp:block {"ref":7,"content":{"A":{"content":"[woocommerce_cart]"}}} /-->', patterns, 'export').content).toBe(
      '<!-- wp:block /-->'
    );
  });

  it('brings no more than the most a page takes, however many times patterns use each other', () => {
    // Each level uses the next ten times: 10^10 uses unbounded.
    const patterns = new Map(
      Array.from({ length: 10 }, (_, i) => [
        String(i + 1),
        {
          content:
            i === 9
              ? para('Leaf.')
              : Array(10)
                  .fill(`<!-- wp:block {"ref":${i + 2}} /-->`)
                  .join(''),
          title: `Level ${i + 1}`,
          shown: true
        }
      ])
    );
    const read = withPatterns('<!-- wp:block {"ref":1} /-->', patterns, 'export');
    expect(read.content.length).toBeLessThan(100_000);
    expect(read.notes.some((n) => /past the most a page or post brings \(200,/.test(n))).toBe(true);
  });

  it('brings no more of a pattern’s text than the most a page takes', () => {
    const big = para('z'.repeat(15_000));
    const patterns = new Map([['9', { content: big, title: 'Big', shown: true }]]);
    const read = withPatterns('<!-- wp:block {"ref":9} /-->'.repeat(20), patterns, 'export');
    // About 15,000 characters a use: the most a page takes (200,000) stops it at 13, short of the most uses (200).
    expect(read.content.split(big).length - 1).toBe(13);
    expect(read.notes).toEqual([
      '7 uses of synced patterns past the most a page or post brings (200, or 200,000 characters of them) were left out.'
    ]);
  });

  it('reads a block however long the words a use gave it, and names no more than ten patterns in a note', () => {
    const patterns = new Map([
      ['99', { content: para('Pattern words.'), title: 'Hours', shown: true }],
      ...Array.from({ length: 12 }, (_, i) => [String(200 + i), { content: '', title: `Draft ${i + 1}`, shown: false }] as const)
    ]);
    const long = withPatterns(`<!-- wp:block {"ref":99,"content":{"Hours":{"content":"${'w'.repeat(50_000)}"}}} /-->`, patterns, 'export');
    expect(long.content).toContain('Pattern words.');
    expect(long.notes).toHaveLength(1);
    const drafts = withPatterns(Array.from({ length: 12 }, (_, i) => `<!-- wp:block {"ref":${200 + i}} /-->`).join(''), patterns, 'export');
    expect(drafts.notes).toEqual([
      `The synced patterns ${Array.from({ length: 10 }, (_, i) => `“Draft ${i + 1}”`).join(', ')} and 2 more it uses were left out: WordPress shows only a published pattern without a password.`
    ]);
  });

  it('names a pattern left out on a page whose text can’t be read', async () => {
    const meta = (key: string, value: string) =>
      `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>`;
    const broken = item(35, 'page', 'Broken', 'https://riverside.example/broken/', ref(77)).replace(
      '</item>',
      `${meta('_elementor_edit_mode', 'builder')}${meta('_elementor_data', '[{"broken"')}</item>`
    );
    const src = await read(exportOf([broken]));
    const page = src.pages?.find((p) => p.title === 'Broken');
    expect(page?.notes?.[0]).toMatch(/^Its text could not be read/);
    expect(page?.notes).toContainEqual(expect.stringContaining('A synced pattern it uses (ID 77) was left out'));
  });

  it('says a pattern nested too deep is left out for that, not as used inside itself', () => {
    const patterns = new Map(
      Array.from({ length: 12 }, (_, i) => [
        String(i + 1),
        { content: i === 11 ? para('Bottom.') : `<!-- wp:block {"ref":${i + 2}} /-->`, title: `Level ${i + 1}`, shown: true }
      ])
    );
    expect(withPatterns('<!-- wp:block {"ref":1} /-->', patterns, 'export').notes).toEqual([
      'The synced pattern “Level 11” was left out where used more than 10 patterns deep.'
    ]);
  });

  it('names as left out a pattern only a page that isn’t brought uses', async () => {
    const trashed = item(34, 'page', 'Old page', 'https://riverside.example/old/', ref(101), 'trash');
    const src = await read(exportOf([...PATTERNS.filter((p) => !p.includes('Footer note')), trashed]));
    expect(src.skipped.join('\n')).toContain('Opening hours');
  });

  it('keeps the text of no pattern WordPress doesn’t show for a review', () => {
    const site = readWxr(exportOf(PATTERNS), 'export.xml');
    const kept = site.items.filter((i) => i.type === 'wp_block').map((i) => keptItem(i));
    expect(kept.find((i) => i.id === '102')).toMatchObject({ title: 'Old offer', status: 'draft', content: '' });
    expect(kept.find((i) => i.id === '99')?.content).toContain('Pick up from 4pm');
  });
});

describe('synced patterns in a database dump (#6160)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wp-patterns-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('brings a pattern in its place from a database as from an export', async () => {
    const file = join(dir, 'site.sql');
    writeFileSync(file, dumpOfSite(readWxr(exportOf([...PATTERNS, ...PAGES]), 'export.xml')));
    const read = await readWordPressDump(file, pagesOf(fresh()), undefined, undefined, true);
    if ('sites' in read) throw new Error('read a network');
    const workshop = read.pages?.find((p) => p.title === 'Workshop collection');
    order(workshop, 'Before the pattern.', 'Pick up from 4pm at the north gate.', 'After the pattern.');
    expect(read.skipped.join('\n')).not.toContain('Collection instructions');
  });
});
