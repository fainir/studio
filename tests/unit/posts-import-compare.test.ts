/**
 * Importing posts again (#5708): each post already here is compared with the source's version of it, so the review can
 * show which differ and how, and the author can keep the version in the project of those they choose while the rest
 * are updated, in one change.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ProjectState, RichText } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateOperation, type EditOperation } from '@shared/ops';
import { richTextToPlain } from '@shared/richtext';
import { readMarkdownFolder } from '../../src/main/posts-import/folder';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { planOperations, planPostImport, selectPlan, type PostImportPlan } from '../../src/main/posts-import/plan';
import { differingRuns, stampedSize } from '../../src/main/posts-import/compare';
import type { ParsedSource } from '../../src/main/posts-import/source';

const FIXTURES = join(__dirname, 'fixtures', 'posts-import');
const scratch = mkdtempSync(join(tmpdir(), 'posts-compare-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const site = (): ProjectState => createStarterState('business', 'City Museum', false);
const pages = (s: ProjectState) => Object.fromEntries(Object.values(s.pages).map((p) => [p.id, { id: p.id, route: p.route }]));

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(scratch, 'md-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

/** Apply `plan` as the commit does, each picture a library image named and sized as the file it was added from. */
let pictures = 0;
function land(state: ProjectState, plan: PostImportPlan) {
  expect(plan.problems).toEqual([]);
  // A file a post links to (#3876) a document of the library, as checkPlan stands one in.
  const assets = plan.media.map((m) => ({
    id: `a_img${pictures}`,
    name: m.key,
    file: `static/assets/img${pictures}-1a2b3c4d.${m.file ? 'pdf' : 'jpg'}`,
    mime: m.file ? 'application/pdf' : 'image/jpeg',
    bytes: m.path ? statSync(m.path).size : 10,
    hash: `h${pictures++}`,
    kind: m.file ? ('document' as const) : ('image' as const),
    createdAt: '2026-01-01T00:00:00.000Z',
    ...(m.path ? { originalName: basename(m.path) } : {})
  }));
  const ids = new Map(plan.media.map((m, i) => [m.key, assets[i].id]));
  const checked = planOperations(plan, ids, assets).map((op) => {
    const v = validateOperation(op);
    expect(v).toMatchObject({ ok: true });
    return (v as { op: EditOperation }).op;
  });
  return applyOperations(state, checked).state;
}
const commit = (state: ProjectState, source: ParsedSource, existing: 'skip' | 'update' = 'skip', keep?: Set<string>) =>
  land(state, selectPlan(planPostImport(state, source, '2026-12-14'), existing, keep));

const words = (body: RichText) => richTextToPlain(body);
const entryNamed = (s: ProjectState, title: string) => Object.values(s.collections.posts.entries).find((e) => e.title === title)!;

const museum = {
  'directions.md': '---\ntitle: Directions\ndate: 2026-01-02\n---\nTake the 12 bus to Hill Street.\n\nThe entrance is on the left.',
  'yellow-room.md': '---\ntitle: Yellow room\ndate: 2026-01-03\n---\nThe yellow room shows the river paintings.',
  'garden.md': '---\ntitle: Garden\ndate: 2026-01-04\n---\nThe garden opens in spring.\n\n![The pond](pond.jpg)',
  'pond.jpg': 'a picture of the pond'
};

describe('comparing the posts already here with the source (#5708)', () => {
  it('finds the post edited here and the one changed at the source, and keeps the edit while updating the other', async () => {
    const dir = folder(museum);
    const first = commit(site(), await readMarkdownFolder(dir, pages(site())));
    // Directions rewritten here; Yellow room given a paragraph at the source.
    const directions = entryNamed(first, 'Directions');
    const edited = applyOperations(first, [
      validOp({
        type: 'entry.update',
        collectionId: 'posts',
        entryId: directions.id,
        body: [{ type: 'p', spans: [{ text: 'Walk up from the harbour; the entrance faces the park.' }] }]
      })
    ]).state;
    writeFileSync(
      join(dir, 'yellow-room.md'),
      '---\ntitle: Yellow room\ndate: 2026-01-03\n---\nThe yellow room shows the river paintings.\n\nIt opens at nine on weekdays.'
    );
    const plan = planPostImport(edited, await readMarkdownFolder(dir, pages(edited)), '2026-12-14');
    const byTitle = Object.fromEntries(plan.posts.map((p) => [p.title, p]));
    // Each differs in its text; the garden, picture and all, is the same as the source's.
    expect(byTitle.Directions.existing?.differs).toEqual(['text']);
    expect(byTitle['Yellow room'].existing?.differs).toEqual(['text']);
    expect(byTitle.Garden.existing?.differs).toBeUndefined();
    // Side by side, without saying which side changed: the project's paragraphs and the source's.
    expect(byTitle.Directions.existing?.compare).toEqual({
      fields: [],
      runs: [
        {
          here: ['Walk up from the harbour; the entrance faces the park.'],
          incoming: ['Take the 12 bus to Hill Street.', 'The entrance is on the left.']
        }
      ]
    });
    expect(byTitle['Yellow room'].existing?.compare).toEqual({
      fields: [],
      runs: [{ here: [], incoming: ['It opens at nine on weekdays.'] }]
    });
    // Updating, Directions kept: Yellow room alone is updated, and Directions keeps the words written here.
    const kept = selectPlan(plan, 'update', new Set([directions.id]));
    expect(kept.posts.map((p) => p.title).sort()).toEqual(['Garden', 'Yellow room']);
    const after = land(edited, kept);
    expect(words(entryNamed(after, 'Directions').body)).toBe('Walk up from the harbour; the entrance faces the park.');
    // Garden, the same as the folder's, comes out of its update with the same words and picture description.
    expect(words(entryNamed(after, 'Garden').body)).toBe(words(entryNamed(edited, 'Garden').body));
    expect(words(entryNamed(after, 'Yellow room').body)).toBe(
      'The yellow room shows the river paintings.\n\nIt opens at nine on weekdays.'
    );
    expect(Object.keys(after.collections.posts.entries).sort()).toEqual(Object.keys(edited.collections.posts.entries).sort());
  });

  it('finds every post of an unchanged Markdown folder and WordPress export the same as the source', async () => {
    const md = mkdtempSync(join(scratch, 'fixture-md-'));
    cpSync(join(FIXTURES, 'markdown'), md, { recursive: true });
    mkdirSync(join(md, 'images'));
    writeFileSync(join(md, 'images', 'oven.png'), 'png');
    writeFileSync(join(md, 'winter-hours', 'snow.jpg'), 'jpg');
    const mdFirst = commit(site(), await readMarkdownFolder(md, pages(site())));
    const mdAgain = planPostImport(mdFirst, await readMarkdownFolder(md, pages(mdFirst)), '2026-12-14');
    expect(mdAgain.posts.length).toBeGreaterThan(1);
    expect(mdAgain.posts.every((p) => p.existing && !p.existing.unread)).toBe(true);
    expect(mdAgain.posts.map((p) => [p.title, p.existing?.differs ?? []])).toEqual(mdAgain.posts.map((p) => [p.title, []]));

    const wp = mkdtempSync(join(scratch, 'fixture-wp-'));
    cpSync(join(FIXTURES, 'wordpress'), wp, { recursive: true });
    for (const f of ['uploads/2019/03/snow.jpg', 'uploads/2019/03/loaf.jpg', 'uploads/2019/04/tart.png']) {
      mkdirSync(join(wp, f, '..'), { recursive: true });
      writeFileSync(join(wp, f), `picture ${f}`);
    }
    const wpFirst = commit(site(), await readWordPress(join(wp, 'export.xml'), {}));
    const wpAgain = planPostImport(wpFirst, await readWordPress(join(wp, 'export.xml'), {}), '2026-12-14');
    expect(wpAgain.posts.length).toBeGreaterThan(1);
    expect(wpAgain.posts.every((p) => p.existing && !p.existing.unread)).toBe(true);
    expect(wpAgain.posts.map((p) => [p.title, p.existing?.differs ?? []])).toEqual(wpAgain.posts.map((p) => [p.title, []]));
  });

  it('says a picture differs when the file has another name or size, or the library one was chosen by hand', async () => {
    const dir = folder(museum);
    const first = commit(site(), await readMarkdownFolder(dir, pages(site())));
    const garden = entryNamed(first, 'Garden');
    const shown = garden.body.find((b) => b.type === 'image') as { assetId: string };
    // The same name and size: the same picture.
    const again = async (s: ProjectState) =>
      planPostImport(s, await readMarkdownFolder(dir, pages(s)), '2026-12-14').posts.find((p) => p.title === 'Garden')!;
    expect((await again(first)).existing?.differs).toBeUndefined();
    // Replaced in the library by a file of the same name and another size.
    const replaced = structuredClone(first);
    replaced.assets.assets[shown.assetId] = { ...replaced.assets.assets[shown.assetId], bytes: 999 };
    expect((await again(replaced)).existing?.differs).toEqual(['pictures']);
    // One with no name it was added under.
    const chosen = structuredClone(first);
    delete chosen.assets.assets[shown.assetId].originalName;
    expect((await again(chosen)).existing?.differs).toEqual(['pictures']);
    // Its description changed here.
    const described = applyOperations(first, [
      validOp({
        type: 'entry.update',
        collectionId: 'posts',
        entryId: garden.id,
        body: garden.body.map((b) => (b.type === 'image' ? { ...b, alt: 'Ducks on the pond' } : b))
      })
    ]).state;
    const differs = (await again(described)).existing!;
    expect(differs.differs).toEqual(['pictures']);
    expect(differs.compare?.runs).toEqual([
      { here: ['Picture: Ducks on the pond (pond.jpg)'], incoming: ['Picture: The pond (pond.jpg)'] }
    ]);
    // Another file of the same size under another name: another picture, never said to differ in its words alone.
    const renamed = structuredClone(first);
    renamed.assets.assets[shown.assetId].originalName = 'lake.jpg';
    const other = (await again(renamed)).existing!;
    expect(other.differs).toEqual(['pictures']);
    expect(other.compare?.runs).toEqual([{ here: ['Picture: The pond (lake.jpg)'], incoming: ['Picture: The pond (pond.jpg)'] }]);
  });

  it('names the title, excerpt, date, status and tags updating would change', async () => {
    const dir = folder({ 'hours.md': '---\ntitle: Opening hours\ndate: 2026-01-02\ntags: [visit]\n---\nNine to five.' });
    const first = commit(site(), await readMarkdownFolder(dir, {}));
    writeFileSync(
      join(dir, 'hours.md'),
      '---\ntitle: Opening times\ndate: 2026-02-01\ndraft: true\nexcerpt: When to come\ntags: [visit, families]\n---\nNine to five.'
    );
    const p = planPostImport(first, await readMarkdownFolder(dir, {}), '2026-12-14').posts[0];
    expect(p.existing?.differs).toEqual(['title', 'excerpt', 'date', 'status', 'tags']);
    expect(p.existing?.compare?.fields).toEqual([
      { label: 'Title', here: 'Opening hours', incoming: 'Opening times' },
      { label: 'Excerpt', here: '', incoming: 'When to come' },
      { label: 'Date', here: '2026-01-02', incoming: '2026-02-01' },
      { label: 'Tags', here: 'visit', incoming: 'visit, families' }
    ]);
  });

  it('shows only a few pages of a long rewrite, counting the paragraphs left out', async () => {
    const para = (i: number) => `Paragraph ${i} ${'of the long venue policy '.repeat(40)}`;
    const long = Array.from({ length: 30 }, (_, i) => para(i)).join('\n\n');
    const dir = folder({ 'policy.md': `---\ntitle: Policy\ndate: 2026-01-02\n---\n${long}` });
    const first = commit(site(), await readMarkdownFolder(dir, {}));
    writeFileSync(join(dir, 'policy.md'), `---\ntitle: Policy\ndate: 2026-01-02\n---\n${long.replace(/venue/g, 'museum')}`);
    const compare = planPostImport(first, await readMarkdownFolder(dir, {}), '2026-12-14').posts[0].existing?.compare;
    const shown = compare!.runs.flatMap((r) => r.incoming).join('').length;
    expect(shown).toBeGreaterThan(10_000);
    expect(shown).toBeLessThanOrEqual(12_000);
    expect(compare!.more).toBeGreaterThan(0);
    expect(compare!.runs.flatMap((r) => [...r.here, ...r.incoming]).length + compare!.more!).toBe(60);
  });
});

describe('what a comparison says of a long paragraph and of a link to a file (#5708)', () => {
  it('offers the rest of a paragraph cut short, though no paragraph is left out', async () => {
    const long = `${'The galleries open at ten. '.repeat(100)}The last entry is at four.`;
    const dir = folder({ 'hours.md': `---\ntitle: Hours\ndate: 2026-01-02\n---\n${long}` });
    const first = commit(site(), await readMarkdownFolder(dir, {}));
    writeFileSync(join(dir, 'hours.md'), `---\ntitle: Hours\ndate: 2026-01-02\n---\n${long.replace('four', 'five')}`);
    const compare = planPostImport(first, await readMarkdownFolder(dir, {}), '2026-12-14').posts[0].existing?.compare;
    expect(compare?.more).toBeUndefined();
    expect(compare?.cut).toBe(true);
    expect(compare?.runs[0].incoming[0].length).toBeLessThanOrEqual(2_000);
  });

  it('counts an option the update would take off a link to a file, and nothing it keeps', async () => {
    // A WordPress post linking to a PDF in its uploads, in a new tab, which the import's link to the file leaves off.
    const dir = folder({
      'export.xml': `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><link>https://old.example</link><wp:wxr_version>1.2</wp:wxr_version><item><wp:post_id>1</wp:post_id><wp:post_type>post</wp:post_type><title><![CDATA[Menu]]></title><link><![CDATA[https://old.example/menu/]]></link><wp:status><![CDATA[publish]]></wp:status><wp:post_date><![CDATA[2020-01-01 00:00:00]]></wp:post_date><content:encoded><![CDATA[<p>See <a href="https://old.example/wp-content/uploads/2020/01/menu.pdf" target="_blank">the menu</a>.</p>]]></content:encoded></item></channel></rss>`,
      'uploads/2020/01/menu.pdf': '%PDF-1.4 menu'
    });
    const read = () => readWordPress(join(dir, 'export.xml'), {});
    const first = commit(site(), await read());
    const menu = entryNamed(first, 'Menu');
    expect(menu.body.flatMap((b) => ('spans' in b ? b.spans : [])).some((sp) => sp.link?.type === 'document')).toBe(true);
    const again = async (s: ProjectState) => planPostImport(s, await read(), '2026-12-14').posts[0].existing;
    expect((await again(first))?.differs).toBeUndefined();
    // Click counting turned on here, which the update's link to the file leaves off.
    const counted = structuredClone(first);
    const block = counted.collections.posts.entries[menu.id].body[0] as { spans: Array<{ link?: Record<string, unknown> }> };
    const link = block.spans.find((sp) => sp.link?.type === 'document')!.link!;
    link.count = { event: 'menu' };
    expect((await again(counted))?.differs).toEqual(['text']);
  });
});

describe('the runs where two lists of paragraphs differ', () => {
  it('sets aside what they begin and end with, and matches the rest paragraph by paragraph', () => {
    expect(differingRuns(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([]);
    expect(differingRuns(['a', 'c'], ['a', 'b', 'c'])).toEqual([[1, 1, 1, 2]]);
    expect(differingRuns(['a', 'x', 'c', 'y', 'e'], ['a', 'b', 'c', 'd', 'e'])).toEqual([
      [1, 2, 1, 2],
      [3, 4, 3, 4]
    ]);
    expect(differingRuns([], ['a'])).toEqual([[0, 0, 0, 1]]);
  });

  it('takes all that is left as one run past a matching table of 40,000', () => {
    const a = Array.from({ length: 250 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 250 }, (_, i) => (i % 2 ? `a${i}` : `b${i}`));
    expect(differingRuns(['x', ...a, 'y'], ['x', ...b, 'y'])).toEqual([[1, 250, 1, 250]]);
  });

  it('reads the size a file’s or an archive member’s stamp gives, and nothing from any other', () => {
    expect(stampedSize('16777220:1234:5120:1700000000000000000')).toBe(5120);
    expect(stampedSize('2048:4096:3735928559')).toBe(4096);
    expect(stampedSize(undefined)).toBeUndefined();
    expect(stampedSize('downloaded')).toBeUndefined();
    expect(stampedSize('1:2:big:4')).toBeUndefined();
    expect(stampedSize('1:-5:3')).toBeUndefined();
  });
});

function validOp(op: Record<string, unknown>): EditOperation {
  const v = validateOperation(op as EditOperation);
  expect(v).toMatchObject({ ok: true });
  return (v as { op: EditOperation }).op;
}
