/**
 * A WordPress link to another page the import brings, with a query (#6257): a Page Builder button, a price table's, a
 * hero's and a link in the page's text all go to the page on the new site with their query, wherever the page moves,
 * and a `page_id` that only found the page is left out of it.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LinkValue, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateOperation, type EditOperation } from '@shared/ops';
import { validateState } from '@pipeline/validate';
import { resolveLink } from '@generator/index';
import { linkFromTarget, linkToTarget, MAX_LINK_QUERY } from '@shared/richtext';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { knownPosts, planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-page-queries-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A value as PHP's serialize() writes it: lengths in bytes. */
function ser(v: unknown): string {
  if (v === null || v === undefined) return 'N;';
  if (typeof v === 'boolean') return `b:${v ? 1 : 0};`;
  if (typeof v === 'number') return `i:${v};`;
  if (typeof v === 'string') return `s:${Buffer.byteLength(v, 'utf8')}:"${v}";`;
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v as Record<string, unknown>);
  return `a:${entries.length}:{${entries.map(([k, x]) => `${typeof k === 'number' ? `i:${k};` : ser(k)}${ser(x)}`).join('')}}`;
}

/** A layout of widgets, each `[class, settings]`, all in one row and column. */
const layout = (...widgets: Array<[string, Record<string, unknown>]>) => ({
  widgets: widgets.map(([cls, w], i) => ({ ...w, panels_info: { class: cls, grid: 0, cell: 0, id: i, widget_index: i } })),
  grids: [{ cells: 1 }],
  grid_cells: [{ grid: 0, weight: 1 }]
});

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><link>https://old.example</link><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const entry = (type: string, id: number, title: string, slug: string, body: string, extra = '') =>
  `<wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><title><![CDATA[${title}]]></title><wp:post_name>${slug}</wp:post_name><link>https://old.example/${slug}/</link><wp:status>publish</wp:status><wp:post_date>2020-01-02 00:00:00</wp:post_date><content:encoded><![CDATA[${body}]]></content:encoded>${extra}`;

const pagesOf = (s: ProjectState) => Object.fromEntries(Object.values(s.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const pageAt = (s: ProjectState, route: string) => Object.values(s.pages).find((p) => p.route === route)!;

/** Every link to `pageId` anywhere in `value`, a page's nodes or a post's text. */
function linksTo(value: unknown, pageId: string, out: LinkValue[] = []): LinkValue[] {
  if (Array.isArray(value)) for (const v of value) linksTo(v, pageId, out);
  else if (value && typeof value === 'object') {
    const l = value as LinkValue;
    if (l.type === 'page' && l.target === pageId) out.push(l);
    else for (const v of Object.values(value)) linksTo(v, pageId, out);
  }
  return out;
}

const LESSONS = layout(
  [
    'SiteOrigin_Widget_Hero_Widget',
    {
      frames: [
        {
          content: '<h2>Lessons for every age</h2><p>Piano, strings and voice.</p>[buttons]',
          buttons: [{ button: { text: 'Try a lesson', url: '/book/?from=welcome' } }]
        }
      ]
    }
  ],
  [
    'SiteOrigin_Panels_Widgets_Layout',
    {
      panels_data: layout([
        'SiteOrigin_Widget_Button_Widget',
        { text: 'Choose a first visit', url: 'https://old.example/book/?lesson=trial&length=20' }
      ])
    }
  ],
  [
    'SiteOrigin_Widget_Editor_Widget',
    { title: '', text: '<p>Lessons with <a href="/book/?tutor=rae&amp;instrument=piano&amp;grade=007">Rae Byrne</a>.</p>' }
  ],
  [
    'SiteOrigin_Widget_PriceTable_Widget',
    {
      columns: [
        {
          title: 'Solo',
          price: '$40',
          per: 'per lesson',
          features: [{ text: 'Weekly' }],
          button: 'Reserve the early rate',
          url: '/book/?plan=solo&rate=winter'
        },
        {
          title: 'Intro',
          price: '$10',
          per: 'once',
          features: [{ text: 'Twenty minutes' }],
          button: 'Book an introduction',
          url: 'https://old.example/?page_id=30&plan=intro'
        }
      ]
    }
  ]
);

const QUERIES = [
  '?from=welcome',
  '?lesson=trial&length=20',
  '?tutor=rae&instrument=piano&grade=007',
  '?plan=solo&rate=winter',
  '?plan=intro'
];

function commit(state: ProjectState, items: string[]) {
  return readWordPress(wxr(items), pagesOf(state), undefined, knownPosts(state), true).then((source) => {
    const plan = selectPlan(planPostImport(state, source, '2026-12-14'), 'skip');
    expect(plan.problems).toEqual([]);
    const ops = planOperations(plan, new Map(), []).map((op) => {
      const v = validateOperation(op);
      expect(v).toMatchObject({ ok: true });
      return (v as { op: EditOperation }).op;
    });
    return { plan, after: applyOperations(state, ops).state };
  });
}

describe('a WordPress link to an imported page with a query (#6257)', () => {
  it('keeps each query on its page link, in buttons, price tables, a hero and text, and follows the page when it moves', async () => {
    const s = createStarterState('business', 'Cadence', false);
    const { plan, after } = await commit(s, [
      entry('page', 20, 'Lessons', 'lessons', '', meta('panels_data', ser(LESSONS))),
      entry('page', 30, 'Book', 'book', '<p>Choose a time.</p>')
    ]);
    const book = pageAt(after, '/book/');
    const links = linksTo(pageAt(after, '/lessons/').nodes, book.id);
    expect(links.map((l) => l.query ?? '').sort()).toEqual([...QUERIES].sort());
    // The page ID found the page: it is not part of where the link goes.
    expect(JSON.stringify(links)).not.toContain('page_id');
    expect(JSON.stringify(plan)).not.toContain('only a link to an imported post keeps a query');
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);

    const moved = applyOperations(after, [{ type: 'page.update', pageId: book.id, route: '/lessons/book/' }]).state;
    const hrefs = linksTo(pageAt(moved, '/lessons/').nodes, book.id).map((l) => resolveLink(l, { state: moved })?.href);
    expect(hrefs.sort()).toEqual(QUERIES.map((q) => `/lessons/book/${q}`).sort());
  });

  it('keeps the query of a post’s text link to an imported page', async () => {
    const s = createStarterState('business', 'Cadence', false);
    const { after } = await commit(s, [
      entry(
        'post',
        1,
        'Spring term',
        'spring-term',
        '<p>Places are open: <a href="https://old.example/book/?term=spring#times">book a lesson</a>.</p>'
      ),
      entry('page', 30, 'Book', 'book', '<h2 id="times">Times</h2><p>Choose a time.</p>')
    ]);
    const book = pageAt(after, '/book/');
    const post = Object.values(after.collections.posts.entries).find((e) => e.title === 'Spring term')!;
    const [link] = linksTo(post.body, book.id);
    expect(link).toMatchObject({ type: 'page', target: book.id, query: '?term=spring' });
    expect(resolveLink(link, { state: after })?.href).toMatch(/^\/book\/\?term=spring(#times)?$/);
  });
});

describe('a WordPress link to a page by its ID (#6257)', () => {
  it('finds the page by a `page_id` beside an empty `p`, and leaves both out of its query', async () => {
    const s = createStarterState('business', 'Cadence', false);
    const { after } = await commit(s, [
      entry('post', 1, 'Intro', 'intro', '<p><a href="https://old.example/?p=&amp;page_id=30&amp;plan=intro&amp;grade=007">Book</a></p>'),
      entry('page', 30, 'Book', 'book', '<p>Choose a time.</p>')
    ]);
    const book = pageAt(after, '/book/');
    const post = Object.values(after.collections.posts.entries).find((e) => e.title === 'Intro')!;
    expect(linksTo(post.body, book.id)).toEqual([{ type: 'page', target: book.id, query: '?plan=intro&grade=007' }]);
  });
});

describe('a page link’s query in text (#6257)', () => {
  const state = createStarterState('business', 'Cadence', false);
  const page = Object.values(state.pages).find((p) => p.route !== '/')!;

  it('is read back from its text form, before its section, so editing the text keeps it', () => {
    for (const link of [
      { type: 'page', target: page.id, query: '?plan=solo&rate=winter' },
      { type: 'page', target: page.id, query: '?grade=007', anchor: 'times', newTab: true }
    ] as LinkValue[]) {
      const text = linkToTarget(link, state.pages);
      expect(linkFromTarget(text, state.pages, !!link.newTab)).toEqual(link);
    }
    // Written by the page's ID, or with a space a browser would escape.
    expect(linkFromTarget(`${page.id}?a=1`, state.pages)).toEqual({ type: 'page', target: page.id, query: '?a=1' });
    expect(linkFromTarget(`${page.route}?q=a b`, state.pages)).toEqual({ type: 'page', target: page.id, query: '?q=a%20b' });
  });

  it('names no page for a query too long to keep, or one on an address no page has', () => {
    expect(linkFromTarget(`${page.route}?${'a'.repeat(MAX_LINK_QUERY)}`, state.pages)).toBeNull();
    expect(linkFromTarget('/no-such-page/?a=1', state.pages)).toBeNull();
    expect(linkFromTarget(`${page.route}?a=1#1bad`, state.pages)).toBeNull();
  });
});
