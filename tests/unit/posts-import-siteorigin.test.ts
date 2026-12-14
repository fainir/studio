/**
 * SiteOrigin Page Builder layouts in a WordPress export (#2154): `panels_data` meta, the block editor's layout block and
 * `[siteorigin_widget]` shortcodes read into a post's text, and into sections of the site's design on a page.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ListProp, ProjectState, RichText } from '@shared/types';
import { catalogueComponent } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateOperation, type EditOperation } from '@shared/ops';
import { validateState } from '@pipeline/validate';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { importedPageId, knownPosts, planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { layoutBlockParts, layoutWidgets, pageBuilderParts, phpUnserialize, shortcodeParts } from '../../src/main/posts-import/siteorigin';
import type { ParsedSource } from '../../src/main/posts-import/source';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-so-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A value as PHP's serialize() writes it: lengths in bytes. */
function ser(v: unknown): string {
  if (v === null || v === undefined) return 'N;';
  if (typeof v === 'boolean') return `b:${v ? 1 : 0};`;
  if (typeof v === 'number') return Number.isInteger(v) ? `i:${v};` : `d:${v};`;
  if (typeof v === 'string') return `s:${Buffer.byteLength(v, 'utf8')}:"${v}";`;
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v as Record<string, unknown>);
  return `a:${entries.length}:{${entries.map(([k, x]) => `${typeof k === 'number' ? `i:${k};` : ser(k)}${ser(x)}`).join('')}}`;
}

const at = (grid: number, cell: number, cls: string, i: number) => ({ panels_info: { class: cls, grid, cell, id: i, widget_index: i } });

/** A layout of widgets, each `[class, settings]`, all in one row and column. */
const layout = (...widgets: Array<[string, Record<string, unknown>]>) => ({
  widgets: widgets.map(([cls, w], i) => ({ ...w, ...at(0, 0, cls, i) })),
  grids: [{ cells: 1 }],
  grid_cells: [{ grid: 0, weight: 1 }]
});

/** A WordPress export of `items`, in a folder of its own, with `files` beside it in its uploads folder. */
function wxr(items: string[], files: string[] = []): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  for (const f of files) {
    mkdirSync(dirname(join(dir, 'uploads', f)), { recursive: true });
    writeFileSync(join(dir, 'uploads', f), `picture ${f}`);
  }
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><link>https://old.example</link><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}
const entry = (type: string, id: number, title: string, slug: string, body: string, extra = '') =>
  `<wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><title><![CDATA[${title}]]></title><wp:post_name>${slug}</wp:post_name><link>https://old.example/${slug}/</link><wp:status>publish</wp:status><wp:post_date>2020-01-02 00:00:00</wp:post_date><content:encoded><![CDATA[${body}]]></content:encoded>${extra}`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const attachment = (id: number, file: string, alt: string) =>
  `<wp:post_id>${id}</wp:post_id><wp:post_type>attachment</wp:post_type><wp:attachment_url>https://old.example/wp-content/uploads/${file}</wp:attachment_url>${meta('_wp_attachment_image_alt', alt)}`;
const layoutBlock = (data: unknown) =>
  `<!-- wp:siteorigin-panels/layout-block ${JSON.stringify({ panelsData: data }).replace(/--/g, '\\u002d\\u002d')} /-->`;

const site = (): ProjectState => createStarterState('business', 'Riverside Bakery', false);
const pagesOf = (s: ProjectState) => Object.fromEntries(Object.values(s.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const read = (file: string, s: ProjectState) => readWordPress(file, pagesOf(s), undefined, knownPosts(s), true);
const text = (body: RichText) =>
  body.map((b) =>
    'spans' in b
      ? `${b.type}:${b.spans.map((x) => x.text).join('')}`
      : 'items' in b
        ? `${b.type}:${b.items.map((i) => i.map((x) => x.text).join('')).join(' | ')}`
        : 'assetId' in b
          ? `[${b.assetId}]`
          : '---'
  );

let pictures = 0;
function commit(state: ProjectState, source: ParsedSource, existing: 'skip' | 'update' = 'skip') {
  const plan = selectPlan(planPostImport(state, source, '2026-11-24'), existing);
  expect(plan.problems).toEqual([]);
  const assets = plan.media
    .filter((m) => m.path)
    .map((m) => ({
      id: `a_so${pictures}`,
      name: m.key,
      file: `static/assets/so${pictures}-1a2b3c4d.${m.file ? 'pdf' : 'jpg'}`,
      mime: m.file ? 'application/pdf' : 'image/jpeg',
      bytes: 10,
      hash: `so${pictures++}`,
      kind: m.file ? ('document' as const) : ('image' as const),
      createdAt: '2026-01-01T00:00:00.000Z'
    }));
  const ids = new Map(plan.media.filter((m) => m.path).map((m, i) => [m.key, assets[i].id]));
  const ops = planOperations(plan, ids, assets).map((op) => {
    const v = validateOperation(op);
    expect(v).toMatchObject({ ok: true });
    return (v as { op: EditOperation }).op;
  });
  const { state: after } = applyOperations(state, ops);
  return { plan, after };
}
const pageAt = (s: ProjectState, route: string) => Object.values(s.pages).find((p) => p.route === route)!;
/** A page's sections, top to bottom: each its component and props. */
const sections = (s: ProjectState, route: string) => {
  const p = pageAt(s, route);
  return p.rootIds
    .map((id) => p.nodes[id])
    .map((n) =>
      n.kind === 'instance'
        ? { id: n.id, componentId: s.components[n.definitionId].componentId, props: n.props }
        : { id: n.id, componentId: n.kind, props: {} }
    );
};

describe('reading Page Builder’s serialized layouts', () => {
  it('reads PHP’s serialized arrays, counting a string’s length in bytes', () => {
    const value = { title: 'Café ☕ 🍰', list: ['a', 'b'], n: 3, f: 1.5, yes: true, none: null };
    expect(phpUnserialize(ser(value))).toEqual(value);
    // Keys that aren't 0, 1, 2... stay an object's.
    expect(phpUnserialize('a:2:{i:3;s:1:"x";i:7;s:1:"y";}')).toEqual({ 3: 'x', 7: 'y' });
  });

  it('reads a string whose line breaks lost their carriage returns, as an export can', () => {
    const written = 'a:1:{s:4:"text";s:8:"one\r\ntwo";}'.replace(/\r\n/g, '\n');
    expect(phpUnserialize(written)).toEqual({ text: 'one\r\ntwo' });
    // Line endings mixed: one lost its `\r`, one never had it.
    expect(phpUnserialize('a:1:{s:4:"text";s:6:"a\r\nb\nc";}'.replace('\r\n', '\n'))).toEqual({ text: 'a\nb\nc' });
  });

  it('takes the end of a string whose line breaks all lost their carriage returns before a `";` in the value after it', () => {
    const written = ser(['\r\n'.repeat(13), '";i:1;s:1:"x']).replace(/\r\n/g, '\n');
    expect(phpUnserialize(written)).toEqual(['\r\n'.repeat(13), '";i:1;s:1:"x']);
    // Twelve land the declared length on that `";` exactly, so it reads whole either way: which it is can't be told,
    // and neither is taken.
    expect(phpUnserialize(ser(['\r\n'.repeat(12), '";i:1;s:1:"x']).replace(/\r\n/g, '\n'))).toBeUndefined();
    // Nor text that never had them, whose lengths read whole with them put back too.
    expect(phpUnserialize(`a:2:{i:0;s:36:"Keep${'\n'.repeat(16)}";i:1;s:16:"DROP";i:1;s:1:"X";}`)).toBeUndefined();
    // Text that never had them is read as written.
    expect(phpUnserialize(ser(['one\ntwo', 'x']))).toEqual(['one\ntwo', 'x']);
  });

  it('refuses scalars and objects written other than PHP writes them', () => {
    for (const bad of ['b:2;', 'd:oops;', 'O:1:"stdClass":0:{}']) expect(phpUnserialize(bad)).toBeUndefined();
    expect(phpUnserialize('O:8:"stdClass":0:{}')).toEqual([]);
  });

  it('reads an object’s properties as an array’s, and never makes a PHP object or touches a prototype', () => {
    const v = phpUnserialize(
      'a:2:{s:5:"style";O:8:"stdClass":1:{s:5:"color";s:3:"red";}s:9:"__proto__";a:1:{s:6:"polled";b:1;}}'
    ) as Record<string, unknown>;
    expect(v.style).toEqual({ color: 'red' });
    expect(({} as Record<string, unknown>).polled).toBeUndefined();
  });

  it('refuses what it can’t read whole: damage, references, trailing data and endless nesting', () => {
    for (const bad of [
      'a:1:{s:3:"abc";}',
      'a:1:{i:0;r:1;}',
      's:3:"abc";junk',
      'a:2:{i:0;s:1:"a";}',
      'C:3:"Foo":0:{}',
      `${'a:1:{i:0;'.repeat(100)}N;${'}'.repeat(100)}`
    ])
      expect(phpUnserialize(bad)).toBeUndefined();
  });

  it('puts a layout’s widgets in the order it shows them: row by row, column by column, and layouts inside it in their place', () => {
    const data = {
      widgets: [
        { text: 'second column', ...at(0, 1, 'SiteOrigin_Widget_Editor_Widget', 0) },
        { text: 'second row', ...at(1, 0, 'SiteOrigin_Widget_Editor_Widget', 1) },
        { text: 'first', ...at(0, 0, 'SiteOrigin_Widget_Editor_Widget', 2) },
        {
          panels_data: layout(['SiteOrigin_Widget_Editor_Widget', { text: 'nested' }]),
          ...at(0, 1, 'SiteOrigin_Panels_Widgets_Layout', 3)
        },
        { ...at(1, 0, 'Jetpack_Contact_Form_Widget', 4) }
      ]
    };
    expect(layoutWidgets(data).map((w) => (w.kind === 'text' ? w.html : w.kind === 'unsupported' ? w.name : w.kind))).toEqual([
      'first',
      'second column',
      'nested',
      'second row',
      'Jetpack_Contact_Form_Widget'
    ]);
  });

  it('reads layout blocks where they are among a block-editor post’s other blocks, and a damaged one as damaged', () => {
    const content = `<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->${layoutBlock(layout(['SiteOrigin_Widget_Button_Widget', { text: 'Book -- now', url: 'https://shop.example/' }]))}<!-- wp:paragraph --><p>After</p><!-- /wp:paragraph --><!-- wp:siteorigin-panels/layout-block {"panelsData":{bad} /-->`;
    const parts = layoutBlockParts(content)!;
    expect(
      parts.map((p) =>
        'html' in p
          ? p.html.replace(/<!--.*?-->/g, '')
          : p.widgets.map((w) => (w.kind === 'button' ? w.button.label : w.kind)).join() + (p.damaged ? ' (damaged)' : '')
      )
    ).toEqual(['<p>Before</p>', 'Book -- now', '<p>After</p>', ' (damaged)']);
    // A layout block's settings win over the meta a classic page would have.
    expect(pageBuilderParts(content, ser(layout(['SiteOrigin_Widget_Editor_Widget', { text: 'meta' }])))).toEqual(parts);
  });

  it('takes a damaged layout for one, never for no layout, and a longer block name for another block', () => {
    expect(pageBuilderParts('<p>Mirror</p>', 'a:1:{broken}')).toEqual([{ html: '<p>Mirror</p>' }, { widgets: [], damaged: true }]);
    expect(pageBuilderParts('', JSON.stringify({ widgets: 7 }))).toEqual([{ widgets: [], damaged: true }]);
    // Page Builder turned on and off again leaves an empty layout: no layout at all.
    expect(pageBuilderParts('<p>Plain</p>', 'a:0:{}')).toBeNull();
    expect(pageBuilderParts('<p>Plain</p>', ser({ grids: [] }))).toBeNull();
    expect(pageBuilderParts('<p>Plain</p>', 'N;')).toBeNull();
    // JSON that can't be read is a damaged layout, not none.
    expect(pageBuilderParts('', '{"widgets":[')).toEqual([{ widgets: [], damaged: true }]);
    // A layout kept as JSON is read whole, however much else it keeps.
    expect(
      pageBuilderParts(
        '',
        JSON.stringify({ ...layout(['SiteOrigin_Widget_Editor_Widget', { text: 'Big' }]), notes: 'x'.repeat(2_100_000) })
      )
    ).toEqual([{ widgets: [{ kind: 'text', title: '', html: 'Big', autop: true }] }]);
    expect(layoutBlockParts('<!-- wp:siteorigin-panels/layout-block {"panelsData":{"widgets":7}} /-->')).toEqual([
      { widgets: [], damaged: true }
    ]);
    const meta = ser(layout(['SiteOrigin_Widget_Editor_Widget', { text: 'From meta' }]));
    expect(pageBuilderParts('<!-- wp:siteorigin-panels/layout-block-other /-->', meta)).toEqual([
      { widgets: [{ kind: 'text', title: '', html: 'From meta', autop: true }] }
    ]);
    // A layout inside another kept as JSON, and its grid given as something other than a number.
    const nested = {
      widgets: [
        {
          panels_data: JSON.stringify(layout(['SiteOrigin_Widget_Editor_Widget', { text: 'inner' }])),
          panels_info: { class: 'SiteOrigin_Panels_Widgets_Layout', grid: { toString: 1 }, cell: { toString: 1 } }
        }
      ]
    };
    expect(layoutWidgets(nested)).toEqual([{ kind: 'text', title: '', html: 'inner', autop: true }]);
  });

  it('says where a layout had more widgets than an import brings', () => {
    const many = layout(
      ...Array.from({ length: 401 }, (_, i): [string, Record<string, unknown>] => ['SiteOrigin_Widget_Editor_Widget', { text: `W${i}` }])
    );
    const read = layoutWidgets(many);
    expect(read.length).toBe(401);
    expect(read[400]).toEqual({ kind: 'more' });
  });

  it('reads a video from the first of its sources with an address when the first names a file the export lacks', () => {
    const parts = shortcodeParts(
      `[siteorigin_widget class="SiteOrigin_Widget_Video_Widget"]<input type="hidden" data-value="{}" value="${JSON.stringify({ instance: { host_type: 'self', video: { self_sources: [{ self_video: 90 }, { self_video_fallback: 'https://cdn.example/tour.mp4' }] } } }).replace(/"/g, '&quot;')}" />[/siteorigin_widget]`
    );
    expect(parts).toEqual([{ widgets: [{ kind: 'video', title: '', url: 'https://cdn.example/tour.mp4', file: '90' }] }]);
  });

  it('leaves the text Page Builder wrote when its layout brings nothing but what it had too many of', () => {
    let deep: Record<string, unknown> = layout(['SiteOrigin_Widget_Editor_Widget', { text: 'Too deep' }]);
    for (let i = 0; i < 5; i++) deep = layout(['SiteOrigin_Panels_Widgets_Layout', { panels_data: deep }]);
    expect(pageBuilderParts('<p>Copy</p>', ser(deep))).toBeNull();
  });

  it('reads no further than the last closing shortcode, however many open ones follow it', () => {
    expect(shortcodeParts('[siteorigin_widget class="X"]'.repeat(5000))).toBeNull();
    // Nor an unfinished tag further than the next.
    const started = Date.now();
    expect(shortcodeParts(`[siteorigin_widget class="X"]${'<input '.repeat(20000)}[/siteorigin_widget]`)).toEqual([
      { widgets: [], damaged: true }
    ]);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('reads a [siteorigin_widget] shortcode from the settings it holds, the text around it as it is', () => {
    const settings = JSON.stringify({
      instance: { title: 'Ready?', sub_title: 'Ovens open at six', button: { text: 'Order "bread"', url: 'post: 12' } },
      args: { before_widget: '<div>' }
    });
    const content = `<p>Hello</p>[siteorigin_widget class="SiteOrigin_Widget_Cta_Widget"]<input type="hidden" value="${settings.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}" />[/siteorigin_widget]<p>Bye</p>`;
    expect(shortcodeParts(content)).toEqual([
      { html: '<p>Hello</p>' },
      {
        widgets: [
          { kind: 'cta', title: 'Ready?', sub: 'Ovens open at six', button: { label: 'Order "bread"', href: '/?p=12', newTab: false } }
        ]
      },
      { html: '<p>Bye</p>' }
    ]);
  });
});

/** Every common widget, as Page Builder keeps them. */
const everyWidget = (): Array<[string, Record<string, unknown>]> => [
  ['SiteOrigin_Widget_Headline_Widget', { headline: { text: 'Baked daily' }, sub_headline: { text: 'Since 1952' } }],
  ['SiteOrigin_Widget_Editor_Widget', { title: '', text: 'Our sourdough rests for two days.\n\nIt is worth it.', autop: true }],
  [
    'SiteOrigin_Widget_Hero_Widget',
    {
      frames: [
        {
          content: '<h2>Fresh from the oven</h2><p>Every morning.</p>[buttons]',
          buttons: [{ button: { text: 'Visit us', url: 'post: 21' } }, { button: { text: 'Call', url: 'tel:123' } }],
          background: { image: 50 }
        }
      ]
    }
  ],
  [
    'SiteOrigin_Widget_Features_Widget',
    {
      features: [
        { title: 'Organic', text: 'Flour from <b>local</b> mills.', more_text: 'Our mills', more_url: 'https://mills.example/' },
        { title: 'Slow', text: 'Long rests.' }
      ]
    }
  ],
  [
    'SiteOrigin_Widget_Accordion_Widget',
    { title: 'Questions', panels: [{ title: 'Do you deliver?', content_text: '<p>Within five miles.</p>' }] }
  ],
  [
    'SiteOrigin_Widgets_Testimonials_Widget',
    { testimonials: [{ name: 'Ada', location: 'Neighbour', text: 'Best rye in town.', image: 51 }] }
  ],
  [
    'SiteOrigin_Widget_PriceTable_Widget',
    {
      columns: [
        {
          title: 'Weekly loaf',
          price: '$5',
          per: 'per week',
          features: [{ text: 'One loaf' }, { text: 'Free delivery' }],
          button: 'Subscribe',
          url: 'https://shop.example/'
        }
      ]
    }
  ],
  [
    'SiteOrigin_Widget_Cta_Widget',
    { title: 'Hungry?', sub_title: 'Order ahead.', button: { text: 'Order', url: 'https://shop.example/order' } }
  ],
  [
    'SiteOrigin_Widget_Video_Widget',
    { title: 'Tour', host_type: 'external', video: { external_video: 'https://www.youtube.com/watch?v=abc123def45' } }
  ],
  ['SiteOrigin_Widget_Button_Widget', { text: 'See the menu', url: 'https://old.example/menu/' }],
  ['SiteOrigin_Widget_Image_Widget', { image: 50, title: '' }],
  ['Jetpack_Contact_Form_Widget', { title: 'Write to us' }]
];

describe('importing Page Builder layouts from a WordPress export (#2154)', () => {
  it('brings a classic post’s panels_data as its text, never its content’s copy of it, and names the widget it can’t bring', async () => {
    const s = site();
    const source = await read(
      wxr(
        [
          entry(
            'post',
            1,
            'Our story',
            'our-story',
            '<p>Copy that Page Builder writes</p>[siteorigin_widget class="SiteOrigin_Widget_Cta_Widget"]<input type="hidden" value="{}" />[/siteorigin_widget]',
            meta('panels_data', ser(layout(...everyWidget())))
          ),
          entry('page', 21, 'Visit', 'visit', '<p>Find us.</p>'),
          attachment(50, '2020/01/oven.jpg', 'The oven'),
          attachment(51, '2020/01/ada.jpg', 'Ada')
        ],
        ['2020/01/oven.jpg', '2020/01/ada.jpg']
      ),
      s
    );
    const post = source.posts[0];
    expect(text(post.body)).toEqual([
      'h2:Baked daily',
      'p:Since 1952',
      'p:Our sourdough rests for two days.',
      'p:It is worth it.',
      expect.stringMatching(/^\[/),
      'h2:Fresh from the oven',
      'p:Every morning.',
      'p:Visit us Call',
      'h3:Organic',
      'p:Flour from local mills.',
      'p:Our mills',
      'h3:Slow',
      'p:Long rests.',
      'h2:Questions',
      'h3:Do you deliver?',
      'p:Within five miles.',
      expect.stringMatching(/^\[/),
      'blockquote:Best rye in town.',
      'p:Ada, Neighbour',
      'h3:Weekly loaf',
      'p:$5 per week',
      'ul:One loaf | Free delivery',
      'p:Subscribe',
      'h2:Hungry?',
      'p:Order ahead.',
      'p:Order',
      'p:Tour',
      'p:See the menu',
      expect.stringMatching(/^\[/)
    ]);
    expect(JSON.stringify(post.body)).not.toContain('Copy that Page Builder writes');
    expect(post.notes).toContain('A Page Builder widget the import can’t bring was left out: “Jetpack Contact Form”.');
    // Its button to the page by its ID goes to the imported page.
    const { after } = commit(s, source);
    const visit = pageAt(after, '/visit/');
    const story = Object.values(after.collections.posts.entries).find((e) => e.title === 'Our story')!;
    expect(JSON.stringify(story.body)).toContain(`{"type":"page","target":"${visit.id}"}`);
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('fills a block-editor page’s layout block with the site’s own sections, between its text, with no sample words', async () => {
    const s = site();
    const body = `<!-- wp:paragraph --><p>Welcome in.</p><!-- /wp:paragraph -->${layoutBlock(layout(...everyWidget()))}<!-- wp:paragraph --><p>See you soon.</p><!-- /wp:paragraph -->`;
    const source = await read(
      wxr(
        [
          entry('page', 20, 'Home bakery', 'home-bakery', body),
          entry('page', 21, 'Visit', 'visit', '<p>Find us.</p>'),
          attachment(50, '2020/01/oven.jpg', 'The oven'),
          attachment(51, '2020/01/ada.jpg', 'Ada')
        ],
        ['2020/01/oven.jpg', '2020/01/ada.jpg']
      ),
      s
    );
    const { plan, after } = commit(s, source);
    const visit = pageAt(after, '/visit/');
    const shown = sections(after, '/home-bakery/');
    expect(shown.map((x) => x.componentId)).toEqual([
      'intro.page',
      'content.text',
      'content.text',
      'hero.split',
      'features.grid',
      'faq.list',
      'testimonials.grid',
      'pricing.plans',
      'cta.banner',
      'media.video',
      'content.text',
      'media.gallery',
      'content.text'
    ]);
    const [, before, headed, hero, features, faq, testimonials, prices, cta, video, button, picture, last] = shown;
    expect(text(before.props.body as RichText)).toEqual(['p:Welcome in.']);
    // The headline widget's heading heads a text section of its own (#2773).
    expect([headed.props.heading, text(headed.props.body as RichText)]).toEqual([
      'Baked daily',
      ['p:Since 1952', 'p:Our sourdough rests for two days.', 'p:It is worth it.']
    ]);
    expect(hero.props).toMatchObject({
      heading: 'Fresh from the oven',
      headingLevel: 'h2',
      lead: 'Every morning.',
      primaryLabel: 'Visit us',
      primaryLink: { type: 'page', target: visit.id },
      secondaryLabel: 'Call',
      secondaryLink: { type: 'tel', target: '123' },
      image: { assetId: expect.stringMatching(/^a_so/), alt: 'The oven' }
    });
    expect(hero.props.eyebrow).toBe('');
    expect(features.props).toMatchObject({
      heading: '',
      eyebrow: '',
      lead: '',
      items: [
        {
          title: 'Organic',
          description: 'Flour from local mills.',
          linkLabel: 'Our mills',
          link: { type: 'url', target: 'https://mills.example/' }
        },
        { title: 'Slow', description: 'Long rests.', linkLabel: '', link: { type: 'none' } }
      ]
    });
    expect(faq.props).toMatchObject({
      heading: 'Questions',
      items: [{ question: 'Do you deliver?', answer: [{ type: 'p', spans: [{ text: 'Within five miles.' }] }] }],
      structuredData: false
    });
    expect(testimonials.props).toMatchObject({
      items: [
        {
          quote: 'Best rye in town.',
          name: 'Ada',
          role: 'Neighbour',
          source: '',
          portrait: { assetId: expect.stringMatching(/^a_so/), alt: 'Ada' }
        }
      ]
    });
    expect(prices.props).toMatchObject({
      plans: [
        {
          name: 'Weekly loaf',
          price: '$5',
          period: 'per week',
          badge: '',
          actionLabel: 'Subscribe',
          actionLink: { type: 'url', target: 'https://shop.example/' }
        }
      ]
    });
    expect(text((prices.props.plans as Array<{ features: RichText }>)[0].features)).toEqual(['ul:One loaf | Free delivery']);
    expect(cta.props).toMatchObject({
      heading: 'Hungry?',
      lead: 'Order ahead.',
      primaryLabel: 'Order',
      secondaryLabel: '',
      secondaryLink: { type: 'none' }
    });
    expect(video.props).toMatchObject({ title: 'Tour', url: { url: 'https://www.youtube.com/watch?v=abc123def45' }, heading: '' });
    expect(text(button.props.body as RichText)).toEqual(['p:See the menu']);
    expect(picture.props.images).toMatchObject([
      { image: { assetId: hero.props.image && (hero.props.image as { assetId: string }).assetId, alt: 'The oven' } }
    ]);
    expect(text(last.props.body as RichText)).toEqual(['p:See you soon.']);
    expect(shown.slice(3, 10).map((x) => x.id)).toEqual(['n_wpso1', 'n_wpso2', 'n_wpso3', 'n_wpso4', 'n_wpso5', 'n_wpso6', 'n_wpso7']);
    expect(plan.pages[0].notes).toContain('A Page Builder widget the import can’t bring was left out: “Jetpack Contact Form”.');
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('keeps the links of whole features, testimonials and hero frames with no words of their own, and the features’ pictures (#6254)', async () => {
    const widgets = (): Array<[string, Record<string, unknown>]> => [
      [
        'SiteOrigin_Widget_Features_Widget',
        {
          link_feature: 'on',
          icon_link: 'on',
          features: [
            { title: 'Piano lessons', text: 'Weekly.', icon_image: 51, more_url: 'post: 21', more_text: '' },
            { title: 'Guitar club', text: 'Saturdays.', icon_image: 52, more_url: 'https://guitar.example/', more_text: '' },
            // With no title either, its address names it.
            { text: 'Drop in any time.', more_url: 'https://drop.example/' }
          ]
        }
      ],
      [
        'SiteOrigin_Widgets_Testimonials_Widget',
        { testimonials: [{ name: 'Dev Nolan', location: 'Tutor', text: 'Come and play.', image: 51, url: 'post: 21' }] }
      ],
      [
        'SiteOrigin_Widget_Hero_Widget',
        {
          frames: [
            { content: '<h2>Spring concert</h2><p>Open this banner to reserve your seat.</p>', background: { url: 'post: 22' } },
            // A button with no link of its own inside a linked frame goes where the frame does.
            {
              content: '<h2>Summer camp</h2>',
              buttons: [{ button: { text: 'Book a place' } }],
              background: { url: 'https://camp.example/' }
            }
          ]
        }
      ]
    ];
    const export_ = (type: 'page' | 'post', body: string, ...more: string[]) =>
      wxr(
        [
          entry(type, 20, 'Lessons', 'lessons', body, ...more),
          entry('page', 21, 'Piano', 'piano', '<p>Keys.</p>'),
          entry('page', 22, 'Booking', 'booking', '<p>Seats.</p>'),
          attachment(51, '2020/01/dev.jpg', 'Dev'),
          attachment(52, '2020/01/guitar.jpg', 'Guitar')
        ],
        ['2020/01/dev.jpg', '2020/01/guitar.jpg']
      );

    // As the site's sections: every link kept, named by its card's title or its frame's heading.
    const s = site();
    const { after } = commit(s, await read(export_('page', layoutBlock(layout(...widgets()))), s));
    const piano = pageAt(after, '/piano/');
    const booking = pageAt(after, '/booking/');
    const shown = sections(after, '/lessons/');
    expect(shown.map((x) => x.componentId)).toEqual([
      'intro.page',
      'features.grid',
      'testimonials.grid',
      'content.text',
      'hero.centered',
      'hero.centered'
    ]);
    const [, features, quotes, links, hero, camp] = shown;
    expect(features.props.items).toMatchObject([
      {
        title: 'Piano lessons',
        image: { assetId: expect.stringMatching(/^a_so/) },
        linkLabel: 'Piano lessons',
        link: { type: 'page', target: piano.id }
      },
      {
        title: 'Guitar club',
        image: { assetId: expect.stringMatching(/^a_so/) },
        linkLabel: 'Guitar club',
        link: { type: 'url', target: 'https://guitar.example/' }
      },
      { title: '', linkLabel: 'https://drop.example/', link: { type: 'url', target: 'https://drop.example/' } }
    ]);
    // A testimonial keeps its portrait and quote, and its link, which the site's quotes can't hold, is on its name under them.
    expect(quotes.props.items).toMatchObject([
      { quote: 'Come and play.', name: 'Dev Nolan', role: 'Tutor', portrait: { assetId: expect.stringMatching(/^a_so/) } }
    ]);
    const body = links.props.body as RichText;
    expect(text(body)).toEqual(['p:Dev Nolan, Tutor']);
    expect(JSON.stringify(body)).toContain(`{"type":"page","target":"${piano.id}"}`);
    expect((body[0] as { spans: Array<{ text: string; link?: unknown }> }).spans.filter((x) => x.link).map((x) => x.text)).toEqual([
      'Dev Nolan'
    ]);
    expect(hero.props).toMatchObject({
      heading: 'Spring concert',
      lead: 'Open this banner to reserve your seat.',
      primaryLabel: 'Spring concert',
      primaryLink: { type: 'page', target: booking.id }
    });
    expect(camp.props).toMatchObject({
      heading: 'Summer camp',
      primaryLabel: 'Book a place',
      primaryLink: { type: 'url', target: 'https://camp.example/' }
    });
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);

    // As a classic post's text: the same pictures and links, each on its title, name or heading.
    const c = site();
    const source = await read(export_('post', '', meta('panels_data', ser(layout(...widgets())))), c);
    expect(text(source.posts[0].body)).toEqual([
      expect.stringMatching(/^\[/),
      'h3:Piano lessons',
      'p:Weekly.',
      expect.stringMatching(/^\[/),
      'h3:Guitar club',
      'p:Saturdays.',
      'p:Drop in any time.',
      'p:https://drop.example/',
      expect.stringMatching(/^\[/),
      'blockquote:Come and play.',
      'p:Dev Nolan, Tutor',
      'h2:Spring concert',
      'p:Open this banner to reserve your seat.',
      'p:Spring concert',
      'h2:Summer camp',
      'p:Book a place'
    ]);
    const { after: classic } = commit(c, source);
    const story = JSON.stringify(Object.values(classic.collections.posts.entries).find((e) => e.title === 'Lessons')!.body);
    expect(story.match(new RegExp(`\\{"type":"page","target":"${pageAt(classic, '/piano/').id}"\\}`, 'g'))).toHaveLength(2);
    expect(story).toContain(`{"type":"page","target":"${pageAt(classic, '/booking/').id}"}`);
    expect(story).toContain('https://guitar.example/');
    expect(story).toContain('https://camp.example/');
  });

  it('puts a widget a section can’t hold into the page’s text, and a hero whose picture is missing shows its words alone', async () => {
    const s = site();
    const data = layout(
      // A question with no answer is no list of questions.
      [
        'SiteOrigin_Widget_Accordion_Widget',
        {
          panels: [
            { title: 'Open on Sundays?', content_text: '' },
            { title: 'Parking', content_text: 'Behind the shop.' }
          ]
        }
      ],
      ['SiteOrigin_Widget_Hero_Widget', { frames: [{ content: '<h3>Bread club</h3>', buttons: [], background: { image: 50 } }] }]
    );
    const source = await read(
      wxr([entry('page', 20, 'Club', 'club', '', meta('panels_data', ser(data))), attachment(50, '2020/01/gone.jpg', 'Gone')]),
      s
    );
    const { plan, after } = commit(s, source);
    const shown = sections(after, '/club/');
    expect(shown.map((x) => x.componentId)).toEqual(['intro.page', 'content.text', 'hero.centered']);
    expect(text(shown[1].props.body as RichText)).toEqual(['h3:Open on Sundays?', 'h3:Parking', 'p:Behind the shop.']);
    expect(shown[2].props).toMatchObject({ heading: 'Bread club', lead: '' });
    expect(plan.pages[0].notes).toEqual(['A picture of its Page Builder sections was left out: it was not found in the chosen folder.']);
    expect(plan.missing).toEqual([
      expect.objectContaining({ post: 'Club', ref: 'https://old.example/wp-content/uploads/2020/01/gone.jpg' })
    ]);
  });

  it('brings a page that opens with a hero without a title section, its hero’s heading the page’s, a hero further down under it (#3653)', async () => {
    const s = site();
    const hero = (heading: string): [string, Record<string, unknown>] => [
      'SiteOrigin_Widget_Hero_Widget',
      { frames: [{ content: `<h2>${heading}</h2><p>Made to last.</p>`, buttons: [], background: { image: 50 } }] }
    ];
    const data = layout(
      hero('Oak, by hand'),
      ['SiteOrigin_Widget_Cta_Widget', { title: 'Visit', button: { text: 'Go', url: 'https://shop.example/' } }],
      hero('Walnut, too')
    );
    const source = await read(
      wxr(
        [entry('page', 20, 'Home', 'workshop', '', meta('panels_data', ser(data))), attachment(50, '2020/01/oak.jpg', 'Oak')],
        ['2020/01/oak.jpg']
      ),
      s
    );
    const { after } = commit(s, source);
    const shown = sections(after, '/workshop/');
    expect(shown.map((x) => x.componentId)).toEqual(['hero.split', 'cta.banner', 'hero.split']);
    expect(shown[0].props).toMatchObject({ heading: 'Oak, by hand', headingLevel: 'h1', lead: 'Made to last.' });
    expect(shown[2].props).toMatchObject({ heading: 'Walnut, too', headingLevel: 'h2' });
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);

    // A hero of two frames: the first heads the page, the second is under it.
    const frames = await read(
      wxr([
        entry(
          'page',
          20,
          'Home',
          'workshop',
          '',
          meta(
            'panels_data',
            ser(layout(['SiteOrigin_Widget_Hero_Widget', { frames: [{ content: '<h2>One</h2>' }, { content: '<h2>Two</h2>' }] }]))
          )
        )
      ]),
      s
    );
    expect(sections(commit(s, frames).after, '/workshop/').map((x) => [x.componentId, x.props.headingLevel])).toEqual([
      ['hero.centered', 'h1'],
      ['hero.centered', 'h2']
    ]);

    // Text before the hero keeps the title section, and the hero under it.
    const led = await read(
      wxr(
        [
          entry(
            'page',
            20,
            'Home',
            'workshop',
            `<!-- wp:paragraph --><p>Welcome.</p><!-- /wp:paragraph -->${layoutBlock(layout(hero('Oak, by hand')))}`
          ),
          attachment(50, '2020/01/oak.jpg', 'Oak')
        ],
        ['2020/01/oak.jpg']
      ),
      s
    );
    const under = sections(commit(s, led).after, '/workshop/');
    expect(under.map((x) => x.componentId)).toEqual(['intro.page', 'content.text', 'hero.split']);
    expect(under[2].props.headingLevel).toBe('h2');
  });

  it('brings a front page that opens with a hero into an empty Home, and in place of a starter page, without a title section (#3653)', async () => {
    const data = ser(layout(['SiteOrigin_Widget_Hero_Widget', { frames: [{ content: '<h2>Oak, by hand</h2>', buttons: [] }] }]));
    const front = entry('page', 10, 'Home', 'home', '', meta('panels_data', data)).replace(
      'https://old.example/home/',
      'https://old.example/'
    );
    const blank = createStarterState('blank', 'Joinery', false);
    const plan = selectPlan(planPostImport(blank, await read(wxr([front]), blank), '2026-11-24', { frontPage: 'home' }), 'skip');
    expect(plan.pages[0].intoHome).toBeDefined();
    const home = applyOperations(blank, planOperations(plan, new Map())).state;
    expect(sections(home, '/').map((x) => [x.componentId, x.props.heading, x.props.headingLevel])).toEqual([
      ['hero.centered', 'Oak, by hand', 'h1']
    ]);

    const s = site();
    const about = Object.values(s.pages).find((p) => p.route === '/about/')!;
    const page = entry('page', 11, 'About', 'about', '', meta('panels_data', data));
    const replaced = selectPlan(
      planPostImport(s, await read(wxr([page]), s), '2026-11-24', {
        replaceStarter: [`${importedPageId('https://old.example', '11')}>${about.id}`]
      }),
      'skip'
    );
    expect(replaced.pages[0].replaces).toBeDefined();
    const after = applyOperations(s, planOperations(replaced, new Map())).state;
    expect(sections(after, '/about/').map((x) => [x.componentId, x.props.heading, x.props.headingLevel])).toEqual([
      ['hero.centered', 'Oak, by hand', 'h1']
    ]);

    // Below the sections Home has already, the hero stays under them.
    const held = s.pages[s.site.homePageId];
    const below = selectPlan(planPostImport(s, await read(wxr([front]), s), '2026-11-24', { frontPage: 'home' }), 'skip');
    expect(below.pages[0].intoHome).toEqual({ importedFrom: expect.any(String) });
    const added = sections(applyOperations(s, planOperations(below, new Map())).state, '/');
    expect(added.map((x) => x.id)).toEqual([...held.rootIds, expect.any(String)]);
    expect(added.at(-1)!.props).toMatchObject({ heading: 'Oak, by hand', headingLevel: 'h2' });

    // A design whose hero can't head a page keeps the title section above it.
    const fixed = site();
    const level = Object.values(fixed.components).find((c) => c.componentId === 'hero.split')!.properties.headingLevel;
    if (level?.type !== 'enum') throw new Error('The hero has no heading level.');
    level.options = level.options.filter((o) => o.value !== 'h1');
    level.default = 'h2';
    const pictured = ser(
      layout(['SiteOrigin_Widget_Hero_Widget', { frames: [{ content: '<h2>Oak, by hand</h2>', buttons: [], background: { image: 50 } }] }])
    );
    const plain = await read(
      wxr(
        [entry('page', 20, 'Home', 'workshop', '', meta('panels_data', pictured)), attachment(50, '2020/01/oak.jpg', 'Oak')],
        ['2020/01/oak.jpg']
      ),
      fixed
    );
    const kept = sections(commit(fixed, plain).after, '/workshop/');
    expect(kept.map((x) => [x.componentId, x.props.headingLevel])).toEqual([
      ['intro.page', 'h1'],
      ['hero.split', 'h2']
    ]);
  });

  it('puts an accordion holding one of its own into the page’s text, every title above its answer (#6218)', async () => {
    const s = site();
    const inner = '<h4><button type="button" aria-expanded="false">Which door?</button></h4><p>The blue one.</p>';
    const data = layout(['SiteOrigin_Widget_Accordion_Widget', { panels: [{ title: 'Getting in', content_text: inner }] }]);
    const source = await read(wxr([entry('page', 20, 'Course', 'course', '', meta('panels_data', ser(data)))]), s);
    const { plan, after } = commit(s, source);
    expect(plan.pages[0].notes.join(' ')).toContain('An accordion title became a heading');
    expect(sections(after, '/course/').filter((x) => x.componentId === 'faq.list')).toEqual([]);
    expect(JSON.stringify(sections(after, '/course/'))).toContain('Which door?');
  });

  it('names a player an accordion’s drawer holds, kept there as links to download its files (#6193)', async () => {
    const s = site();
    const data = layout([
      'SiteOrigin_Widget_Accordion_Widget',
      {
        title: 'Recordings',
        panels: [
          {
            title: 'Interview',
            content_text:
              '<p>Listen:</p><audio controls src="https://old.example/wp-content/uploads/2020/01/talk.mp3"><track src="https://old.example/wp-content/uploads/2020/01/talk.vtt" kind="captions"></audio>'
          }
        ]
      }
    ]);
    const source = await read(wxr([entry('page', 20, 'Archive', 'archive', '', meta('panels_data', ser(data)))]), s);
    const page = source.pages![0];
    expect(page.widgets).toHaveLength(1);
    // Its drawer keeps the player as its link.
    expect(JSON.stringify(page.widgets![0].sections)).toContain('talk.mp3');
    expect(page.notes).toEqual(
      expect.arrayContaining([
        'An audio player no longer plays in place: imported text holds no player, only links to download its files where it keeps them.',
        'Left out a text track of its media (talk.vtt): a download link shows no captions or subtitles. Put its words in the text if visitors need them.'
      ])
    );
    // A drawer with a picture puts the accordion into the page's text, where its player is named once, not again for
    // the drawer read before it.
    const pictured = layout([
      'SiteOrigin_Widget_Accordion_Widget',
      {
        panels: [
          { title: 'Interview', content_text: '<audio controls src="https://old.example/wp-content/uploads/2020/01/talk.mp3"></audio>' },
          { title: 'The kiln', content_text: '<p>Hot.</p><img src="https://old.example/wp-content/uploads/2020/01/oven.jpg" alt="Oven">' }
        ]
      }
    ]);
    const inText = await read(
      wxr(
        [entry('page', 20, 'Archive', 'archive', '', meta('panels_data', ser(pictured))), attachment(50, '2020/01/oven.jpg', 'The oven')],
        ['2020/01/oven.jpg']
      ),
      s
    );
    expect(inText.pages![0].widgets ?? []).toHaveLength(0);
    expect(inText.pages![0].notes).toContain(
      'An audio player no longer plays in place: imported text holds no player, only links to download its files where it keeps them.'
    );
  });

  it('keeps an accordion’s formatting and links in its drawers, and puts one with a picture into the page’s text (#2178)', async () => {
    const s = site();
    const data = layout(
      [
        'SiteOrigin_Widget_Accordion_Widget',
        {
          title: 'Course outline',
          panels: [
            { title: 'Week 0', content_text: '<h2>Before you come</h2><p>Book a wheel.</p>[mc4wp_form id="7"]' },
            {
              title: 'Week 1',
              content_text:
                '<p>Bring <strong>an apron</strong>.</p><ul><li>Clay</li><li>Slip</li></ul><p>Read the <a href="https://files.example/outline.pdf">outline</a>.</p>'
            }
          ]
        }
      ],
      [
        'SiteOrigin_Widget_Accordion_Widget',
        {
          panels: [
            { title: 'The wheel', content_text: '<p>Round.</p>' },
            { title: 'The kiln', content_text: '<p>Hot.</p><img src="https://old.example/wp-content/uploads/2020/01/oven.jpg" alt="Oven">' }
          ]
        }
      ]
    );
    const source = await read(
      wxr(
        [entry('page', 20, 'Course', 'course', '', meta('panels_data', ser(data))), attachment(50, '2020/01/oven.jpg', 'The oven')],
        ['2020/01/oven.jpg']
      ),
      s
    );
    const { plan, after } = commit(s, source);
    expect(plan.pages[0].notes.join(' ')).toContain('mc4wp_form');
    const shown = sections(after, '/course/');
    expect(shown.filter((x) => x.componentId === 'faq.list')).toHaveLength(1);
    expect(shown.find((x) => x.componentId === 'faq.list')!.props).toMatchObject({
      structuredData: false,
      items: [
        // An article heading is a subheading in a section's text; a shortcode removed is named in the notes.
        {
          question: 'Week 0',
          answer: [
            { type: 'h3', spans: [{ text: 'Before you come' }] },
            { type: 'p', spans: [{ text: 'Book a wheel.' }] }
          ]
        },
        {
          question: 'Week 1',
          answer: [
            { type: 'p', spans: [{ text: 'Bring ' }, { text: 'an apron', strong: true }, { text: '.' }] },
            { type: 'ul', items: [[{ text: 'Clay' }], [{ text: 'Slip' }]] },
            {
              type: 'p',
              spans: [
                { text: 'Read the ' },
                { text: 'outline', link: { type: 'url', target: 'https://files.example/outline.pdf' } },
                { text: '.' }
              ]
            }
          ]
        }
      ]
    });
    const rest = JSON.stringify(shown.filter((x) => x.componentId !== 'faq.list').map((x) => x.props));
    for (const words of ['The wheel', 'Round.', 'The kiln', 'Hot.']) expect(rest).toContain(words);
    expect(rest).toMatch(/"assetId":"a_so/);
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('brings a Tabs widget as tabs, each label with its panel, its formatting and links kept (#6170)', async () => {
    const s = site();
    const data = layout(
      ['SiteOrigin_Widget_Editor_Widget', { text: '<p>Before the menus.</p>' }],
      [
        'SiteOrigin_Widget_Tabs_Widget',
        {
          title: 'Breakfast options',
          tabs: [
            { title: 'Weekdays', content_text: '<h2>Hampers</h2><p>Order by <a href="https://old.example/about/">noon</a>.</p>' },
            { title: 'Saturday and Sunday', content_text: 'Pancakes from eight.' }
          ]
        }
      ],
      ['SiteOrigin_Widget_Editor_Widget', { text: '<p>Ask for chilled water at any time.</p>' }]
    );
    const source = await read(
      wxr([entry('page', 11, 'About', 'about', ''), entry('page', 20, 'Kitchen', 'kitchen', '', meta('panels_data', ser(data)))]),
      s
    );
    const { plan, after } = commit(s, source);
    const shown = sections(after, '/kitchen/');
    expect(shown.map((x) => x.componentId)).toEqual(['intro.page', 'content.text', 'tabs.showcase', 'content.text']);
    expect(shown[2].props.heading).toBe('Breakfast options');
    const tabs = shown[2].props.tabs as Array<{ label: string; copy: RichText }>;
    expect(tabs.map((t) => [t.label, text(t.copy)])).toEqual([
      ['Weekdays', ['h3:Hampers', 'p:Order by noon.']],
      ['Saturday and Sunday', ['p:Pancakes from eight.']]
    ]);
    // Its link goes to the imported page.
    const about = plan.pages.find((p) => p.title === 'About')!.pageId;
    expect((tabs[0].copy[1] as { spans: unknown[] }).spans).toContainEqual({ text: 'noon', link: { type: 'page', target: about } });
    expect(plan.pages.find((p) => p.route === '/kitchen/')!.notes.join(' ')).not.toContain('Tabs');
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('keeps every heading and panel of a Tabs widget the tabs section can’t hold (#6170)', async () => {
    const tabs = (n: number, extra: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
      'SiteOrigin_Widget_Tabs_Widget',
      { tabs: Array.from({ length: n }, (_, i) => ({ title: `Cone ${i + 1}`, content_text: `Fired at ${i + 1}.` })), ...extra }
    ];
    const shown = async (w: [string, Record<string, unknown>]) => {
      const s = site();
      const source = await read(wxr([entry('page', 20, 'Kiln', 'kiln', '', meta('panels_data', ser(layout(w))))]), s);
      const { after } = commit(s, source);
      expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
      return sections(after, '/kiln/').slice(1);
    };
    const questions = (props: Record<string, unknown>) =>
      (props.items as Array<{ question: string; answer: RichText }>).map((q) => [q.question, ...text(q.answer)]);

    const [one] = await shown(tabs(1, { title: 'Firing' }));
    expect(one.componentId).toBe('faq.list');
    expect(one.props.heading).toBe('Firing');
    expect(questions(one.props)).toEqual([['Cone 1', 'p:Fired at 1.']]);

    const [six] = await shown(tabs(6));
    expect(six.componentId).toBe('tabs.showcase');

    const [seven] = await shown(tabs(7));
    expect(seven.componentId).toBe('faq.list');
    expect(questions(seven.props)).toEqual(Array.from({ length: 7 }, (_, i) => [`Cone ${i + 1}`, `p:Fired at ${i + 1}.`]));

    // Every one of them, however many: two lists of thirty and one of the last.
    const many = await shown(tabs(61));
    expect(many.map((x) => x.componentId)).toEqual(['faq.list', 'faq.list', 'faq.list']);
    expect(many.flatMap((x) => questions(x.props)).map((q) => q[0])).toEqual(Array.from({ length: 61 }, (_, i) => `Cone ${i + 1}`));

    // A panel with a picture is one no section holds: the page's text keeps each heading and body, in order.
    const [prose] = await shown([
      'SiteOrigin_Widget_Tabs_Widget',
      {
        tabs: [
          { title: 'Bisque', content_text: '<p>Low.</p><img src="https://old.example/kiln.jpg" alt="Kiln">' },
          { title: 'Glaze', content_text: '<p>See <a href="https://old.example/kiln/">cones</a>.</p>' }
        ]
      }
    ]);
    expect(prose.componentId).toBe('content.text');
    expect(text(prose.props.body as RichText).filter((b) => !b.startsWith('['))).toEqual([
      'h3:Bisque',
      'p:Low.',
      'h3:Glaze',
      'p:See cones.'
    ]);
    // The panel's link to a page of the same import goes to that page.
    expect(JSON.stringify(prose.props.body)).toContain('"link":{"type":"page"');
  });

  it('brings a post’s Tabs widget as headings and text (#6170)', async () => {
    const instance = { title: 'Breakfast options', tabs: [{ title: 'Weekdays', content_text: 'Order by noon.' }] };
    const settings = JSON.stringify({ instance }).replace(/"/g, '&quot;');
    const source = await read(
      wxr([
        entry(
          'post',
          1,
          'Menu',
          'menu',
          `[siteorigin_widget class="SiteOrigin_Widget_Tabs_Widget"]<input type="hidden" value="${settings}" />[/siteorigin_widget]`
        )
      ]),
      site()
    );
    expect(text(source.posts[0].body)).toEqual(['h2:Breakfast options', 'h3:Weekdays', 'p:Order by noon.']);
  });

  it('updating a page brought before leaves its Page Builder sections as they are and puts its text over its own', async () => {
    const s = site();
    const build = (words: string) =>
      `<!-- wp:paragraph --><p>${words}</p><!-- /wp:paragraph -->${layoutBlock(layout(['SiteOrigin_Widget_Cta_Widget', { title: words, button: { text: 'Go', url: 'https://shop.example/' } }]))}<!-- wp:paragraph --><p>End.</p><!-- /wp:paragraph -->`;
    const { after: first } = commit(s, await read(wxr([entry('page', 20, 'Offers', 'offers', build('First'))]), s));
    const edited = structuredClone(first);
    const page = pageAt(edited, '/offers/');
    (page.nodes.n_wpso1 as { props: Record<string, unknown> }).props.heading = 'Edited by hand';
    const { plan, after } = commit(edited, await read(wxr([entry('page', 20, 'Offers', 'offers', build('Second'))]), edited), 'update');
    const shown = sections(after, '/offers/');
    expect(shown.map((x) => x.componentId)).toEqual(['intro.page', 'content.text', 'cta.banner', 'content.text']);
    expect(text(shown[1].props.body as RichText)).toEqual(['p:Second']);
    expect(text(shown[3].props.body as RichText)).toEqual(['p:End.']);
    expect(shown[2].props.heading).toBe('Edited by hand');
    expect(plan.pages[0].notes).toContain(
      'Its Page Builder section was left as it is: updating a page already here changes only its text.'
    );
  });

  it('never brings a page whose only layout is damaged as an empty page', async () => {
    const s = site();
    const source = await read(
      wxr([entry('page', 20, 'Broken', 'broken', '<!-- wp:siteorigin-panels/layout-block {"panelsData":{"widgets":[}} /-->')]),
      s
    );
    expect(source.pages![0]).toMatchObject({
      unread: true,
      draft: true,
      notes: ['Its text could not be read: its Page Builder layout is damaged.']
    });
  });

  it('puts a widget whose button goes to an imported post into the page’s text, which links to the post’s entry', async () => {
    const s = site();
    const data = layout(['SiteOrigin_Widget_Cta_Widget', { title: 'Read the story', button: { text: 'Read', url: 'post: 1' } }]);
    const source = await read(
      wxr([
        entry('post', 1, 'Story', 'story', '<p>Once.</p>'),
        entry('page', 20, 'Welcome', 'welcome', '', meta('panels_data', ser(data)))
      ]),
      s
    );
    const { after } = commit(s, source);
    const shown = sections(after, '/welcome/');
    expect(shown.map((x) => x.componentId)).toEqual(['intro.page', 'content.text']);
    const story = Object.values(after.collections.posts.entries).find((e) => e.title === 'Story')!;
    expect(JSON.stringify(shown[1].props.body)).toContain(`{"type":"entry","target":"${story.id}"`);
  });

  it('updating a page finds each widget’s sections by the widgets made into sections before it, not by their kind', async () => {
    const s = site();
    const data = layout(
      ['SiteOrigin_Widget_Cta_Widget', { title: 'Our story', button: { text: 'Read', url: 'post: 1' } }],
      ['SiteOrigin_Widget_Cta_Widget', { title: 'Shop', button: { text: 'Buy', url: 'https://shop.example/' } }]
    );
    const items = () =>
      wxr([entry('post', 1, 'Story', 'story', '<p>Once.</p>'), entry('page', 20, 'Two', 'two', '', meta('panels_data', ser(data)))]);
    const { after: first } = commit(s, await read(items(), s));
    const before = sections(first, '/two/');
    expect(before.map((x) => [x.id, x.componentId])).toEqual(
      [
        ['n_wpintro', 'intro.page'],
        ['n_wptext1', 'content.text'],
        ['n_wpso1', 'cta.banner']
      ].map(([, c]) => [expect.any(String), c])
    );
    const { after } = commit(first, await read(items(), first), 'update');
    // The first widget's heading heads the text it went into (#2773).
    expect(
      sections(after, '/two/').map((x) => [
        x.componentId,
        x.componentId === 'content.text' ? [x.props.heading, ...text(x.props.body as RichText)] : x.props.heading
      ])
    ).toEqual([
      ['intro.page', 'Two'],
      ['content.text', ['Our story', 'p:Read']],
      ['cta.banner', 'Shop']
    ]);
  });

  it('updating a page whose author removed a Page Builder section brings its words back as text, and keeps galleries either side of one apart', async () => {
    const s = site();
    const img = (n: number) =>
      `<!-- wp:image --><figure><img src="https://old.example/wp-content/uploads/2020/01/p${n}.jpg" alt="P${n}"></figure><!-- /wp:image -->`;
    const para = (t: string) => `<!-- wp:paragraph --><p>${t}</p><!-- /wp:paragraph -->`;
    const cta = (t: string) =>
      layoutBlock(layout(['SiteOrigin_Widget_Cta_Widget', { title: t, button: { text: 'Go', url: 'https://shop.example/' } }]));
    const files = ['2020/01/p1.jpg', '2020/01/p2.jpg', '2020/01/p3.jpg'];
    const body = `${img(1)}${cta('Offer')}${img(2)}${para('Text B')}${img(3)}${para('Text C')}`;
    const { after: first } = commit(s, await read(wxr([entry('page', 20, 'Gallery', 'gallery', body)], files), s));
    const before = sections(first, '/gallery/');
    expect(before.map((x) => x.componentId)).toEqual([
      'intro.page',
      'media.gallery',
      'cta.banner',
      'media.gallery',
      'content.text',
      'media.gallery',
      'content.text'
    ]);
    const { after: again } = commit(first, await read(wxr([entry('page', 20, 'Gallery', 'gallery', body)], files), first), 'update');
    expect(sections(again, '/gallery/').map((x) => [x.id, x.componentId])).toEqual(before.map((x) => [x.id, x.componentId]));
    // The author removes the call to action: updating brings its words back in the text.
    const edited = structuredClone(first);
    const page = pageAt(edited, '/gallery/');
    page.rootIds = page.rootIds.filter((id) => id !== 'n_wpso1');
    delete page.nodes.n_wpso1;
    const { plan, after } = commit(edited, await read(wxr([entry('page', 20, 'Gallery', 'gallery', body)], files), edited), 'update');
    // The call to action's heading heads its text section (#2773).
    expect(
      sections(after, '/gallery/').flatMap((x) =>
        x.componentId === 'content.text' ? [[x.props.heading, ...text(x.props.body as RichText)]] : []
      )
    ).toEqual([
      ['Offer', 'p:Go'],
      ['', 'p:Text B'],
      ['', 'p:Text C']
    ]);
    expect(plan.pages[0].notes.join(' ')).not.toContain('left as it is');
  });

  it('shows a footnote numbered before a section under the text that numbers it', async () => {
    const notes = JSON.stringify([{ id: 'n1', content: 'Baked at dawn.' }]);
    const body = `<!-- wp:paragraph --><p>Before<sup data-fn="n1" class="fn"><a href="#n1" id="n1-link">1</a></sup></p><!-- /wp:paragraph -->${layoutBlock(layout(['SiteOrigin_Widget_Cta_Widget', { title: 'Hungry?' }]))}`;
    const source = await read(wxr([entry('page', 20, 'Notes', 'notes', body, meta('footnotes', notes))]), site());
    expect(JSON.stringify(source.pages![0].body)).toContain('Baked at dawn.');
    expect(source.pages![0].notes).toEqual(['Its footnote is under a Footnotes heading, and its number no longer links to it.']);
  });

  it('links a self-hosted video to its own file when the export lists it, else to its address', async () => {
    const video = layout([
      'SiteOrigin_Widget_Video_Widget',
      {
        title: 'Tour',
        host_type: 'self',
        video: { self_sources: [{ self_video: 50 }, { self_video_fallback: 'https://stale.example/tour.mp4' }] }
      }
    ]);
    const listed = await read(
      wxr([entry('post', 1, 'Tour', 'tour', '', meta('panels_data', ser(video))), attachment(50, '2020/01/tour.mp4', '')]),
      site()
    );
    // The site's own file comes into the library with the post (#3876), its link keeping the address until it does.
    const file = listed.media.find((m) => m.fallback === 'https://old.example/wp-content/uploads/2020/01/tour.mp4')!;
    expect(file).toMatchObject({ file: true });
    expect(JSON.stringify(listed.posts[0].body)).toContain(`{"type":"document","target":"${file.key}","open":true}`);
    const unlisted = await read(wxr([entry('post', 1, 'Tour', 'tour', '', meta('panels_data', ser(video)))]), site());
    expect(JSON.stringify(unlisted.posts[0].body)).toContain('https://stale.example/tour.mp4');
  });

  it('keeps a video only its address can show, and words in brackets, as text', async () => {
    const data = layout(
      [
        'SiteOrigin_Widget_Video_Widget',
        { title: 'Tour', host_type: 'external', video: { external_video: 'https://www.dailymotion.com/video/x7tgad0' } }
      ],
      ['SiteOrigin_Widget_Headline_Widget', { headline: { text: 'Literal [gallery ids=50]' } }]
    );
    const source = await read(
      wxr(
        [entry('page', 20, 'Tour', 'tour', '', meta('panels_data', ser(data))), attachment(50, '2020/01/oven.jpg', 'The oven')],
        ['2020/01/oven.jpg']
      ),
      site()
    );
    const page = source.pages![0];
    expect(page.widgets).toBeUndefined();
    expect(text(page.body)).toEqual(['p:Tour', 'h2:Literal [gallery ids=50]']);
  });

  it('keeps a Custom HTML widget’s link whole in a classic post, and notes the widgets a layout had too many of', async () => {
    const many = layout(
      ['WP_Widget_Custom_HTML', { content: '<a href="https://example.test/">one\n\ntwo</a>' }],
      ['SiteOrigin_Widget_Editor_Widget', { text: 'Before [contact-form-7 id="1"] after' }],
      ...Array.from({ length: 400 }, (): [string, Record<string, unknown>] => ['SiteOrigin_Widget_Editor_Widget', { text: 'More' }])
    );
    const source = await read(wxr([entry('post', 1, 'Links', 'links', '', meta('panels_data', ser(many)))]), site());
    const first = source.posts[0].body[0];
    expect(first.type).toBe('p');
    expect('spans' in first && first.spans.every((x) => x.link?.target === 'https://example.test/')).toBe(true);
    expect(source.posts[0].notes).toContain(
      'Its Page Builder layout has more widgets than an import brings (400): the rest were left out.'
    );
    // A widget's own shortcodes are read as the post's are, named in its notes.
    expect(text(source.posts[0].body)[1]).toBe('p:Before after');
    expect(source.posts[0].notes.join(' ')).toContain('contact-form-7');
  });

  it('leaves a widget whose sections don’t all fit out whole, and again when the page is updated, so it stays a draft', async () => {
    const s = site();
    const cta = (n: number): [string, Record<string, unknown>] => [
      'SiteOrigin_Widget_Cta_Widget',
      { title: `Offer ${n}`, button: { text: 'Go', url: 'https://shop.example/' } }
    ];
    const hero: [string, Record<string, unknown>] = [
      'SiteOrigin_Widget_Hero_Widget',
      { frames: [{ content: '<h2>One</h2>' }, { content: '<h2>Two</h2>' }] }
    ];
    const data = layout(...Array.from({ length: 23 }, (_, i) => cta(i)), hero, cta(23));
    const items = () => wxr([entry('page', 20, 'Offers', 'offers', '', meta('panels_data', ser(data)))]);
    const { plan, after: first } = commit(s, await read(items(), s));
    expect(sections(first, '/offers/').filter((x) => x.componentId.startsWith('hero.'))).toEqual([]);
    expect(sections(first, '/offers/').filter((x) => x.componentId === 'cta.banner').length).toBe(24);
    expect(plan.pages[0]).toMatchObject({
      draft: true,
      draftReason: 'it has more Page Builder sections than a page is given, so some were left out'
    });
    const { plan: again } = commit(first, await read(items(), first), 'update');
    expect(again.pages[0].draft).toBe(true);
    expect(again.pages[0].notes).toContain('2 Page Builder sections past the 24 a page is given were left out.');
  });

  it('keeps a linked testimonial’s quote and portrait in the last section a page is given, its link named in the notes (#6254)', async () => {
    const s = site();
    const cta = (n: number): [string, Record<string, unknown>] => [
      'SiteOrigin_Widget_Cta_Widget',
      { title: `Offer ${n}`, button: { text: 'Go', url: 'https://shop.example/' } }
    ];
    const quotes: [string, Record<string, unknown>] = [
      'SiteOrigin_Widgets_Testimonials_Widget',
      { testimonials: [{ name: 'Dev Nolan', location: 'Tutor', text: 'Come and play.', image: 51, url: 'https://tutors.example/dev' }] }
    ];
    const data = layout(...Array.from({ length: 23 }, (_, i) => cta(i)), quotes);
    const items = () =>
      wxr(
        [entry('page', 20, 'Offers', 'offers', '', meta('panels_data', ser(data))), attachment(51, '2020/01/dev.jpg', 'Dev')],
        ['2020/01/dev.jpg']
      );
    const { plan, after: first } = commit(s, await read(items(), s));
    const shown = sections(first, '/offers/');
    expect(shown.filter((x) => x.componentId === 'cta.banner').length).toBe(23);
    const grid = shown.find((x) => x.componentId === 'testimonials.grid')!;
    expect(grid.props.items).toMatchObject([
      { quote: 'Come and play.', name: 'Dev Nolan', portrait: { assetId: expect.stringMatching(/^a_so/) } }
    ]);
    // Its link under it had no room: it is named.
    expect(shown.indexOf(grid)).toBe(shown.length - 1);
    expect(plan.pages[0].notes).toContain(
      'A link under its testimonials was left out, past the 24 sections a page is given: “Dev Nolan, Tutor”.'
    );
    expect(plan.pages[0]).toMatchObject({
      draft: true,
      draftReason: 'it has more Page Builder sections than a page is given, so some were left out'
    });
    // Updated, the sections it made are kept as they are.
    const { after: second } = commit(first, await read(items(), first), 'update');
    expect(sections(second, '/offers/').find((x) => x.componentId === 'testimonials.grid')?.id).toBe(grid.id);
  });

  it('reads a classic post’s captions beside a widget’s shortcode as its own reader does', async () => {
    const settings = JSON.stringify({ instance: { text: 'Order', url: 'https://shop.example/' } }).replace(/"/g, '&quot;');
    const body = `[caption caption="Fresh loaves"]\n\n<img src="https://old.example/wp-content/uploads/2020/01/oven.jpg" alt="Oven">\n\n[/caption]\n\n[siteorigin_widget class="SiteOrigin_Widget_Button_Widget"]<input type="hidden" value="${settings}" />[/siteorigin_widget]`;
    const source = await read(wxr([entry('post', 1, 'Loaves', 'loaves', body)], ['2020/01/oven.jpg']), site());
    expect(source.posts[0].body).toEqual([
      expect.objectContaining({ type: 'image', caption: 'Fresh loaves' }),
      expect.objectContaining({ type: 'p' })
    ]);
  });

  it('reads a classic post with only [siteorigin_widget] shortcodes, its other text given its paragraphs', async () => {
    const settings = JSON.stringify({ instance: { headline: { text: 'Hours' }, sub_headline: { text: 'Seven to two' } } }).replace(
      /"/g,
      '&quot;'
    );
    const source = await read(
      wxr([
        entry(
          'post',
          1,
          'Hours',
          'hours',
          `Line one\n\nLine two\n[siteorigin_widget class="SiteOrigin_Widget_Headline_Widget"]<input type="hidden" value="${settings}" />[/siteorigin_widget]`
        )
      ]),
      site()
    );
    expect(text(source.posts[0].body)).toEqual(['p:Line one', 'p:Line two', 'h2:Hours', 'p:Seven to two']);
  });
});

describe('importing a SiteOrigin Image Grid (#6255)', () => {
  const grid = (images: Array<Record<string, unknown>>, titles = true): [string, Record<string, unknown>] => [
    'SiteOrigin_Widgets_ImageGrid_Widget',
    { images, display: { title_display: titles, title_position: 'below' } }
  ];
  const dates = [
    { image: 50, title: '5 February, Winter strings', alt: 'A string quartet', url: 'post: 21' },
    { image: 51, title: '12 February, Songs over supper', alt: 'A singer', url: 'https://tickets.example/supper', new_window: true },
    { image: 52, title: '19 February, <em>Piano</em> &amp; wind', alt: '', url: 'https://tickets.example/piano' }
  ];
  const items = (widget: [string, Record<string, unknown>], type: 'page' | 'post' = 'page') => [
    entry(type, 20, 'Concerts', 'concerts', '', meta('panels_data', ser(layout(widget)))),
    entry('page', 21, 'Strings', 'strings', '<p>Programme.</p>'),
    attachment(50, '2020/01/strings.jpg', ''),
    attachment(51, '2020/01/supper.jpg', ''),
    attachment(52, '2020/01/piano.jpg', 'A piano')
  ];
  const files = ['2020/01/strings.jpg', '2020/01/supper.jpg', '2020/01/piano.jpg'];
  const galleryImages = (s: ProjectState) =>
    sections(s, '/concerts/')
      .filter((x) => x.componentId === 'media.gallery')
      .flatMap((x) => x.props.images as Array<Record<string, unknown>>);

  it('brings a page’s grid as a gallery, each photo with its title, alt text and destination, in order', async () => {
    const s = site();
    const source = await read(wxr(items(grid(dates)), files), s);
    const { plan, after } = commit(s, source);
    const strings = pageAt(after, '/strings/');
    expect(galleryImages(after)).toMatchObject([
      {
        image: { alt: 'A string quartet' },
        caption: '5 February, Winter strings',
        action: 'link',
        link: { type: 'page', target: strings.id }
      },
      {
        image: { alt: 'A singer' },
        caption: '12 February, Songs over supper',
        action: 'link',
        link: { type: 'url', target: 'https://tickets.example/supper', newTab: true }
      },
      {
        image: { alt: 'A piano' },
        caption: '19 February, Piano & wind',
        action: 'link',
        link: { type: 'url', target: 'https://tickets.example/piano' }
      }
    ]);
    expect(plan.pages[0].notes.join(' ')).not.toContain('ImageGrid');
    expect(new Set(galleryImages(after).map((i) => (i.image as { assetId: string }).assetId)).size).toBe(3);
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('brings the titles of a grid that showed none, and describes a photo with no alt text by its title', async () => {
    const s = site();
    const source = await read(wxr(items(grid([{ image: 50, title: 'Winter strings', url: 'post: 21' }], false)), files), s);
    const { after } = commit(s, source);
    expect(galleryImages(after)).toMatchObject([{ image: { alt: 'Winter strings' }, caption: 'Winter strings', action: 'link' }]);
    // With alt text too, the title is still its caption.
    const other = site();
    const described = commit(other, await read(wxr(items(grid([dates[0]], false)), files), other)).after;
    expect(galleryImages(described)).toMatchObject([{ image: { alt: 'A string quartet' }, caption: '5 February, Winter strings' }]);
  });

  it('leaves a text link after the gallery for a photo whose file or library entry is missing', async () => {
    const s = site();
    const images = [dates[0], dates[1], { image: 99, title: '26 February, Brass', url: 'https://tickets.example/brass' }, dates[2]];
    // The second photo is listed in the export, its file not in the folder; the third is not listed at all.
    const source = await read(wxr(items(grid(images)), [files[0], files[2]]), s);
    const { plan, after } = commit(s, source);
    const shown = sections(after, '/concerts/').slice(1);
    expect(shown.map((x) => x.componentId)).toEqual(['media.gallery', 'content.text']);
    expect(galleryImages(after).map((i) => i.caption)).toEqual(['5 February, Winter strings', '19 February, Piano & wind']);
    const body = shown[1].props.body as RichText;
    expect(body).toMatchObject([
      { spans: [{ text: '12 February, Songs over supper', link: { target: 'https://tickets.example/supper', newTab: true } }] },
      { spans: [{ text: '26 February, Brass', link: { target: 'https://tickets.example/brass' } }] }
    ]);
    expect(plan.pages[0].notes).toContain('A picture it shows was not found in the chosen folder, so it was left out.');
    expect(plan.pages[0].notes.join(' ')).not.toContain('was dropped from its picture');
  });

  it('puts the same words between the same galleries when a page is updated', async () => {
    const s = site();
    const images = [dates[0], dates[1], dates[2]];
    const file = () => wxr(items(grid(images)), [files[0], files[2]]);
    const { after } = commit(s, await read(file(), s));
    const { after: again } = commit(after, await read(file(), after), 'update');
    const shown = (state: ProjectState) =>
      sections(state, '/concerts/').map((x) => [x.componentId, x.componentId === 'content.text' ? x.props.body : null]);
    expect(shown(again)).toEqual(shown(after));
  });

  it('keeps later text whole however many missing photos are among a gallery’s', async () => {
    const s = site();
    const images = Array.from({ length: 15 }, (_, i) => ({ image: i % 2 ? 51 : 50, title: `Evening ${i}`, url: 'post: 21' }));
    const source = await read(wxr(items(grid(images)), [files[0]]), s);
    const { plan, after } = commit(s, source);
    expect(sections(after, '/concerts/').map((x) => x.componentId)).toEqual(['intro.page', 'media.gallery', 'content.text']);
    expect(galleryImages(after)).toHaveLength(8);
    expect(plan.pages[0].draft).toBeFalsy();
  });

  it('parts no gallery at a dividing line the page drops, and moves no links below a later grid', async () => {
    const s = site();
    const def = catalogueComponent(s, 'media.gallery')!;
    const list = def.properties.images as ListProp;
    s.components[def.id] = { ...def, properties: { ...def.properties, images: { ...list, min: 2 } } };
    const page = (...widgets: Array<[string, Record<string, unknown>]>) =>
      wxr(
        [entry('page', 20, 'Concerts', 'concerts', '', meta('panels_data', ser(layout(...widgets)))), ...items(grid([])).slice(1)],
        [files[0], files[2]]
      );
    const rule: [string, Record<string, unknown>] = ['SiteOrigin_Widget_Editor_Widget', { text: '<hr>' }];
    const divided = commit(s, await read(page(grid([dates[0], dates[1]]), rule, grid([dates[2]])), s)).after;
    expect(galleryImages(divided)).toHaveLength(2);
    const other = site();
    const later = commit(other, await read(page(grid([dates[1]]), grid([dates[0], dates[2]])), other)).after;
    expect(sections(later, '/concerts/').map((x) => x.componentId)).toEqual(['intro.page', 'content.text', 'media.gallery']);
  });

  it('keeps the pictures either side of a missing one in a gallery that shows two or more', async () => {
    const s = site();
    const def = catalogueComponent(s, 'media.gallery')!;
    const list = def.properties.images as ListProp;
    s.components[def.id] = { ...def, properties: { ...def.properties, images: { ...list, min: 2 } } };
    const source = await read(wxr(items(grid(dates)), [files[0], files[2]]), s);
    const { after } = commit(s, source);
    expect(galleryImages(after).map((i) => i.caption)).toEqual(['5 February, Winter strings', '19 February, Piano & wind']);
    expect(sections(after, '/concerts/').map((x) => x.componentId)).toEqual(['intro.page', 'media.gallery', 'content.text']);
  });

  it('links a missing photo’s words to the file it went to, which comes in', async () => {
    const s = site();
    const sheet = 'https://old.example/wp-content/uploads/2020/01/programme.pdf';
    const images = [{ image: 51, title: 'Programme', url: sheet }];
    const source = await read(wxr(items(grid(images)), ['2020/01/programme.pdf']), s);
    const { after } = commit(s, source);
    const body = sections(after, '/concerts/')[1].props.body as RichText;
    expect(body).toMatchObject([{ spans: [{ text: 'Programme', link: { type: 'document', target: expect.stringMatching(/^a_so/) } }] }]);
  });

  it('gives a post’s grid a text link under each photo, a post’s pictures holding none', async () => {
    const s = site();
    const source = await read(wxr(items(grid(dates.slice(0, 2)), 'post'), [files[0]]), s);
    const { plan, after } = commit(s, source);
    const story = Object.values(after.collections.posts.entries).find((e) => e.title === 'Concerts')!;
    const body = story.body as RichText;
    expect(body.map((b) => ('spans' in b ? b.spans.map((x) => x.text).join('') : b.type))).toEqual([
      'image',
      '5 February, Winter strings',
      '12 February, Songs over supper'
    ]);
    const links = body.flatMap((b) => ('spans' in b ? b.spans.flatMap((x) => (x.link ? [x.link] : [])) : []));
    expect(links).toMatchObject([
      { type: 'page', target: pageAt(after, '/strings/').id },
      { type: 'url', target: 'https://tickets.example/supper', newTab: true }
    ]);
    expect(plan.posts[0].notes.join(' ')).not.toContain('pictures hold no links');
  });
});
