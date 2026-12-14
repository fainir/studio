/**
 * WP Recipe Maker's recipes in a WordPress import (#6224): a post keeps only the plugin's plain copy of each recipe,
 * without what it serves or how long it takes. Those are written beside each copy's own ingredients from the recipe the
 * copy names, whether or not the recipe's own type is brought, and a copy whose recipe the export leaves out is named
 * for the author to finish. An export, a database dump and what a review keeps of either read alike.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readWordPressDump } from '../../src/main/posts-import/wordpress-dump';
import { keptItem, keptSiteHeader, wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { recipeTime, withRecipeFacts, type RecipeFact } from '../../src/main/posts-import/wordpress-recipes';
import { folderLookup } from '../../src/main/posts-import/pictures';
import type { WordPressSite } from '../../src/main/posts-import/wordpress-site';
import type { ParsedSource, SourcePost } from '../../src/main/posts-import/source';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-recipes-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const item = (id: number, type: string, title: string, slug: string, content: string, extra = '', status = 'publish') =>
  `<item><wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', `https://old.example/${slug}/`)}${field('wp:status', status)}${field('wp:post_date', '2026-10-19 09:00:00')}${field('wp:post_date_gmt', '2026-10-19 08:00:00')}<content:encoded><![CDATA[${content}]]></content:encoded>${extra}</item>`;

/** A value as PHP's serialize() writes it: lengths in bytes. */
function ser(v: unknown): string {
  if (typeof v === 'number') return `i:${v};`;
  if (typeof v === 'string') return `s:${Buffer.byteLength(v, 'utf8')}:"${v}";`;
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v as Record<string, unknown>);
  return `a:${entries.length}:{${entries.map(([k, x]) => `${typeof k === 'number' ? `i:${k};` : ser(k)}${ser(x)}`).join('')}}`;
}
/** A Page Builder layout of one editor widget holding `text`. */
const layout = (text: string) =>
  ser({
    widgets: [{ text, panels_info: { class: 'SiteOrigin_Widget_Editor_Widget', grid: 0, cell: 0, id: 0, widget_index: 0 } }],
    grids: [{ cells: 1 }],
    grid_cells: [{ grid: 0, weight: 1 }]
  });

/** The plugin's plain copy of a recipe in its post's text, in its block or bare, as a classic post keeps it. */
const copy = (id: number, name: string, ingredients: string[], steps: string[], block = true, equipment = '') => {
  const html = `<!--WPRM Recipe ${id}-->
<div class="wprm-fallback-recipe">
<h2 class="wprm-fallback-recipe-name">${name}</h2>
<p class="wprm-fallback-recipe-summary">A loaf for the week.</p>
${equipment ? `<div class="wprm-fallback-recipe-equipment"><ul><li>${equipment}</li></ul></div>` : ''}
<div class="wprm-fallback-recipe-ingredients"><ul>${ingredients.map((i) => `<li>${i}</li>`).join('')}</ul></div>
<div class="wprm-fallback-recipe-instructions"><ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol></div>
<div class="wprm-fallback-recipe-notes"><p>Cool it before slicing.</p></div>
</div>
<!--End WPRM Recipe-->`;
  return block
    ? `<!-- wp:wp-recipe-maker/recipe {"id":${id},"updated":1765700000000} -->\n${html}\n<!-- /wp:wp-recipe-maker/recipe -->`
    : html;
};
const recipe = (
  id: number,
  title: string,
  servings: string,
  unit: string,
  prep: string,
  cook: string,
  total: string,
  extra = '',
  status = 'publish'
) =>
  item(
    id,
    'wprm_recipe',
    title,
    title.toLowerCase().replace(/\s+/g, '-'),
    '',
    meta('wprm_servings', servings) +
      meta('wprm_servings_unit', unit) +
      meta('wprm_prep_time', prep) +
      meta('wprm_cook_time', cook) +
      meta('wprm_total_time', total) +
      meta('wprm_parent_post_id', '10') +
      extra,
    status
  );

const P = (t: string) => `<!-- wp:paragraph -->\n<p>${t}</p>\n<!-- /wp:paragraph -->`;
const RYE = copy(201, 'Rye loaf', ['500 g rye flour', '1½ tsp salt', '400 ml water'], ['Mix.', 'Prove overnight.', 'Bake.']);
const ROLLS = copy(202, 'Seeded rolls', ['300 g flour', '2 tbsp seeds'], ['Shape.', 'Bake.'], true, 'Baking tray');

const EXPORT = `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Crumb</title><link>https://old.example</link><language>en-GB</language><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${[
  item(10, 'post', 'Two breads', 'two-breads', [P('This week, two breads.'), RYE, P('And for the morning:'), ROLLS].join('\n')),
  // A classic post's copy, bare, of a recipe with a time of its own.
  item(
    11,
    'post',
    'Sourdough',
    'sourdough',
    `Our starter's loaf.\n\n${copy(203, 'Sourdough', ['1 kg flour'], ['Feed the starter.'], false)}`
  ),
  // A copy of a recipe the export leaves out.
  item(12, 'post', 'Lost loaf', 'lost-loaf', copy(299, 'Barley bread', ['400 g barley flour'], ['Bake.'])),
  item(13, 'post', 'Plain post', 'plain-post', P('No recipe here.')),
  // A copy cut off before its end, then a whole one: which recipe the whole one is can't be told.
  item(
    14,
    'post',
    'Cut short',
    'cut-short',
    `<!--WPRM Recipe 201-->\n<div class="wprm-fallback-recipe"><h2 class="wprm-fallback-recipe-name">Rye loaf</h2></div>\n${ROLLS}`
  ),
  // One recipe shown twice is one recipe.
  item(15, 'post', 'Rye twice', 'rye-twice', [RYE, P('Once more:'), RYE].join('\n')),
  // A Page Builder layout is read in place of the text, its copy of a recipe with it.
  item(16, 'post', 'Laid out', 'laid-out', RYE, meta('panels_data', layout('<p>Our breads, laid out.</p>'))),
  // A unit that reads as a shortcode is words.
  item(17, 'post', 'Plaits', 'plaits', copy(204, 'Plaits', ['200 g flour'], ['Plait.'])),
  // A copy in a Page Builder widget, which is what is read, and in the copy Page Builder keeps of it in the text.
  item(
    18,
    'post',
    'Widget loaf',
    'widget-loaf',
    copy(201, 'Rye loaf', ['500 g rye flour'], ['Bake.'], false),
    meta('panels_data', layout(copy(201, 'Rye loaf', ['500 g rye flour'], ['Bake.'], false)))
  ),
  // A copy in markup the reader drops: its facts are never brought.
  item(19, 'post', 'Hidden', 'hidden', `<p>Intro.</p><style>${copy(201, 'Rye loaf', ['500 g rye flour'], ['Bake.'], false)}</style>`),
  // A stray opening marker inside a whole copy: it could be either recipe's.
  item(
    20,
    'post',
    'Stray marker',
    'stray-marker',
    RYE.replace('<div class="wprm-fallback-recipe-notes">', '<!--WPRM Recipe 202--><div class="wprm-fallback-recipe-notes">')
  ),
  // The recipes come after the posts that hold their copies, and their type is not chosen. One is a draft.
  recipe(201, 'Rye loaf', '8', 'slices', '15', '40', '55'),
  recipe(202, 'Seeded rolls', '12', 'rolls', '20', '25', '45', '', 'draft'),
  recipe(204, 'Plaits', '2', '[gallery] plaits', '', '', ''),
  recipe(203, 'Sourdough', '0', '', '30', '45', '1515', meta('wprm_custom_time', '1440') + meta('wprm_custom_time_label', 'Proving'))
].join('')}</channel></rss>`;

async function read(site: WordPressSite): Promise<ParsedSource> {
  return wordpressSource(site, {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: {},
    postTypes: ['post'],
    readFrom: 'export'
  });
}

const byTitle = (src: ParsedSource, title: string): SourcePost => src.posts.find((p) => p.title === title)!;
/** The body as plain lines, each strong run marked, a list by its items. */
const lines = (p: SourcePost): string[] =>
  p.body.map((b) =>
    'spans' in b
      ? b.spans.map((s) => (s.strong ? `**${s.text}**` : s.text)).join('')
      : 'items' in b
        ? `${b.type}: ${b.items.map((i) => i.map((s) => s.text).join('')).join(' | ')}`
        : b.type
  );

describe('WP Recipe Maker’s recipes in a WordPress import (#6224)', () => {
  it('writes each recipe’s servings and times beside its own ingredients, two in one post with their own units', async () => {
    const src = await read(readWxr(EXPORT, 'export.xml'));
    // The recipes are no posts of their own: only the posts that hold them come.
    expect(src.posts.map((p) => p.title)).toEqual([
      'Two breads',
      'Sourdough',
      'Lost loaf',
      'Plain post',
      'Cut short',
      'Rye twice',
      'Laid out',
      'Plaits',
      'Widget loaf',
      'Hidden',
      'Stray marker'
    ]);
    // The marks that say whose facts are brought never stay in what is brought.
    expect(JSON.stringify(src.posts)).not.toMatch(/[\uF8E0-\uF8EA]/);
    const two = lines(byTitle(src, 'Two breads'));
    const at = (line: string) => two.indexOf(line);
    const rye = at('Rye loaf');
    const rolls = at('Seeded rolls');
    expect([rye, rolls].every((i) => i >= 0)).toBe(true);
    expect(two.slice(rye, rye + 7)).toEqual([
      'Rye loaf',
      'A loaf for the week.',
      '**Servings:** 8 slices',
      '**Prep time:** 15 minutes',
      '**Cook time:** 40 minutes',
      '**Total time:** 55 minutes',
      expect.stringMatching(/1½ tsp salt/)
    ]);
    // Its card showed them above its equipment, and its recipe is a draft on the old site: its facts are still its own.
    expect(two.slice(rolls, rolls + 7)).toEqual([
      'Seeded rolls',
      'A loaf for the week.',
      '**Servings:** 12 rolls',
      '**Prep time:** 20 minutes',
      '**Cook time:** 25 minutes',
      '**Total time:** 45 minutes',
      // The equipment's list and the ingredients' are read as one, as they sit together.
      'ul: Baking tray | 300 g flour | 2 tbsp seeds'
    ]);
    // Each recipe's steps and notes stay where they were, under its own facts.
    expect(two.join('\n')).toMatch(/Bake\.[\s\S]*Cool it before slicing\.[\s\S]*And for the morning:/);
    expect(byTitle(src, 'Two breads').notes).toContain(
      'Its recipes’ servings and times are written beside each one’s ingredients, as the old site’s recipe cards showed them: check them before the site goes live.'
    );
  });

  it('writes a time of the recipe’s own under its label, in hours and days, and no servings it never named', async () => {
    const sourdough = byTitle(await read(readWxr(EXPORT, 'export.xml')), 'Sourdough');
    const text = lines(sourdough);
    // A classic post's paragraphs are still written around its copy.
    expect(text[0]).toBe("Our starter's loaf.");
    const name = text.indexOf('Sourdough');
    expect(text.slice(name + 2, name + 6)).toEqual([
      '**Prep time:** 30 minutes',
      '**Cook time:** 45 minutes',
      '**Proving:** 1 day',
      '**Total time:** 1 day 1 hour 15 minutes'
    ]);
    expect(text.some((l) => l.startsWith('**Servings'))).toBe(false);
    expect(sourdough.notes).toContain(
      'Its recipe’s times are written beside its ingredients, as the old site’s recipe card showed them: check them before the site goes live.'
    );
  });

  it('names a copy whose recipe the export leaves out, and says nothing of a post with none', async () => {
    const src = await read(readWxr(EXPORT, 'export.xml'));
    const lost = byTitle(src, 'Lost loaf');
    expect(lines(lost).some((l) => /^\*\*(Servings|Prep time|Total time)/.test(l))).toBe(false);
    // Its copy is still all there.
    expect(lines(lost)).toEqual(expect.arrayContaining(['Barley bread', 'ul: 400 g barley flour', 'ol: Bake.']));
    expect(lost.notes).toContain(
      'Its recipe “Barley bread” came from WP Recipe Maker, which kept what it serves and how long it takes apart from the text, and the export doesn’t hold that recipe (or only in the trash): add the servings and times by hand if the old site showed them.'
    );
    expect(byTitle(src, 'Plain post').notes.join(' ')).not.toMatch(/recipe/i);
  });

  it('never writes one recipe’s facts into another’s copy, counts a recipe shown twice once, and keeps a unit’s brackets', async () => {
    const src = await read(readWxr(EXPORT, 'export.xml'));
    const cutShort =
      'Its text holds a copy of a WP Recipe Maker recipe that is cut short, so which recipe it is can’t be told: no servings or times were written into it. Add them by hand if the old site showed them.';
    for (const title of ['Cut short', 'Stray marker']) {
      const post = byTitle(src, title);
      expect(
        lines(post).some((l) => /^\*\*(Servings|Prep time|Total time)/.test(l)),
        title
      ).toBe(false);
      expect(post.notes, title).toContain(cutShort);
      expect(post.notes.join(' '), title).not.toMatch(/are written beside/);
    }
    // Its copy is still read.
    expect(lines(byTitle(src, 'Cut short'))).toContain('ul: Baking tray | 300 g flour | 2 tbsp seeds');
    const twice = byTitle(src, 'Rye twice');
    expect(lines(twice).filter((l) => l === '**Servings:** 8 slices')).toHaveLength(2);
    expect(twice.notes).toContain(
      'Its recipe’s servings and times are written beside its ingredients, as the old site’s recipe card showed them: check them before the site goes live.'
    );
    const plaits = byTitle(src, 'Plaits');
    expect(lines(plaits)).toContain('**Servings:** 2 [gallery] plaits');
    expect(plaits.body.some((b) => 'assetId' in b)).toBe(false);
  });

  it('names the facts as written beside a code block, whose reader keeps its own private characters', async () => {
    const coded = EXPORT.replace(P('This week, two breads.'), '<pre><code>let x = 1;</code></pre>');
    expect(coded).not.toBe(EXPORT);
    const site = readWxr(coded, 'export.xml');
    const two = byTitle(await read(site), 'Two breads');
    expect(lines(two)).toContain('**Total time:** 45 minutes');
    expect(two.notes).toContain(
      'Its recipes’ servings and times are written beside each one’s ingredients, as the old site’s recipe cards showed them: check them before the site goes live.'
    );
    expect(JSON.stringify(two)).not.toMatch(/[\uF8E0-\uF8EA]/);
  });

  it('asks for the facts by hand where markup the reader drops held them', async () => {
    const hidden = byTitle(await read(readWxr(EXPORT, 'export.xml')), 'Hidden');
    expect(lines(hidden)).toEqual(['Intro.']);
    expect(hidden.notes).toContain(
      'Its recipe “Rye loaf” had servings and times on the old site that couldn’t be brought with its text: add them by hand where the recipe shows, if it does.'
    );
    expect(hidden.notes.join(' ')).not.toMatch(/written beside/);
  });

  it('asks for the facts by hand where a Page Builder layout is brought in place of the text that held them', async () => {
    const src = await read(readWxr(EXPORT, 'export.xml'));
    const byHand =
      'Its recipe “Rye loaf” had servings and times on the old site that couldn’t be brought with its text: add them by hand where the recipe shows, if it does.';
    const laidOut = byTitle(src, 'Laid out');
    expect(lines(laidOut)).toEqual(['Our breads, laid out.']);
    expect(laidOut.notes).toContain(byHand);
    expect(laidOut.notes.join(' ')).not.toMatch(/written beside/);
    // The widget's copy is brought as it is, never with facts the review doesn't name.
    const widget = byTitle(src, 'Widget loaf');
    expect(lines(widget)).toContain('Rye loaf');
    expect(lines(widget).some((l) => l.startsWith('**Servings'))).toBe(false);
    expect(widget.notes).toContain(byHand);
    expect(widget.notes.join(' ')).not.toMatch(/written beside/);
  });

  it('reads the same recipes from what a review keeps of the export', async () => {
    const site = readWxr(EXPORT, 'export.xml');
    const kept: WordPressSite = { ...keptSiteHeader(site), items: site.items.map((i) => keptItem(i)) };
    const strip = (src: ParsedSource) => src.posts.map((p) => [p.title, p.body, p.notes]);
    expect(strip(await read(kept))).toEqual(strip(await read(site)));
  });

  it('reads the same recipes from a compressed database backup', async () => {
    const site = readWxr(EXPORT, 'export.xml');
    const file = join(scratch, 'site.sql.gz');
    writeFileSync(file, gzipSync(dumpOfSite(site)));
    const dump = await readWordPressDump(file, {}, undefined, undefined, false, ['post']);
    if (!('posts' in dump)) throw new Error('expected one site');
    const strip = (src: ParsedSource) => src.posts.map((p) => [p.title, lines(p), p.notes]);
    expect(strip(dump)).toEqual(strip(await read(site)));
  });

  it('names every copy’s facts as written or to add by hand, and never pairs a copy with another’s end', () => {
    const facts: RecipeFact[] = [{ label: 'Servings', text: '4', kind: 'servings' }];
    const recipes = new Map([
      ['1', facts],
      ['2', facts]
    ]);
    const bare = (id: number) => copy(id, `Loaf ${id}`, ['flour'], ['Bake.'], false);
    const both = withRecipeFacts(`${bare(1)}${bare(2)}`, recipes);
    expect(both.content.match(/Servings:/g)).toHaveLength(2);
    expect(both.notes(new Set([0, 1]))).toEqual([
      'Its recipes’ servings are written beside each one’s ingredients, as the old site’s recipe cards showed them: check them before the site goes live.'
    ]);
    // Neither copy's facts brought (a layout read in place of the text): both are named for adding by hand.
    expect(both.notes(new Set())).toEqual([
      '2 of its recipes (“Loaf 1” and “Loaf 2”) had servings and times on the old site that couldn’t be brought with its text: add them by hand where the recipe shows, if it does.'
    ]);
    // An unclosed copy, then one whose own opener is lost: the end is no end of the first one's.
    const lost = withRecipeFacts(
      `<!--WPRM Recipe 1--><div class="wprm-fallback-recipe"><h2 class="wprm-fallback-recipe-name">Loaf 1</h2></div>${bare(2).replace('<!--WPRM Recipe 2-->', '<!--WPRM Recipe two-->')}`,
      recipes
    );
    expect(lost.content).not.toMatch(/Servings:/);
    expect(lost.notes(new Set())).toEqual([
      'Its text holds a copy of a WP Recipe Maker recipe that is cut short, so which recipe it is can’t be told: no servings or times were written into it. Add them by hand if the old site showed them.'
    ]);
    // A `<` in an attribute's words is no tag, nor a `data-class` a class: the facts go before the part itself.
    const attr = withRecipeFacts(
      bare(1).replace(
        '<p class="wprm-fallback-recipe-summary">',
        '<p class="wprm-fallback-recipe-summary"><img alt="See <span> wprm-fallback-recipe-ingredients" data-class="wprm-fallback-recipe-ingredients" src="x.jpg">'
      ),
      recipes
    );
    expect(attr.content).toMatch(/<p><strong>Servings:<\/strong> 4[\uF8E0-\uF8EA]+<\/p>\n?<div class="wprm-fallback-recipe-ingredients">/);
    expect(attr.content).toContain('alt="See <span> wprm-fallback-recipe-ingredients"');
    // A text with marks' characters of its own is never marked: its facts are written, and named for adding by hand.
    const own = withRecipeFacts(`<p>\uF8E0\uF8E1\uF8E0</p>${bare(1)}`, recipes);
    expect(own.marked).toBe(false);
    expect(own.content.match(/[\uF8E0-\uF8EA]/g)).toHaveLength(3);
    expect(own.notes(new Set())[0]).toMatch(/add them by hand/);
    // An unquoted class is a class.
    const unquoted = withRecipeFacts(
      bare(1).replace('class="wprm-fallback-recipe-ingredients"', 'class=wprm-fallback-recipe-ingredients'),
      recipes
    );
    expect(unquoted.content).toMatch(
      /<p><strong>Servings:<\/strong> 4[\uF8E0-\uF8EA]+<\/p>\n?<div class=wprm-fallback-recipe-ingredients>/
    );
    expect(unquoted.notes(new Set([0]))).toHaveLength(1);
  });

  it('writes a time the plugin keeps in minutes in words', () => {
    expect(['', '0', '1', '60', '90', '1440', '1501', '2.6', '2.4', '2.5', 'soon', '-5'].map(recipeTime)).toEqual([
      '',
      '',
      '1 minute',
      '1 hour',
      '1 hour 30 minutes',
      '1 day',
      '1 day 1 hour 1 minute',
      '3 minutes',
      '2 minutes',
      '3 minutes',
      '',
      ''
    ]);
  });
});
