/**
 * Sanity's Portable Text, Strapi 5's Blocks and Storyblok's rich text read as an entry's text (#2169, #5597): a source that sends its article as one
 * of them has its text synced, never dropped as something that is not text.
 */
import { describe, expect, it } from 'vitest';
import {
  htmlRichText,
  isPortableText,
  isStoryblokRichText,
  isStrapiBlocks,
  portableText,
  storyblokRichText,
  strapiBlocks,
  type LinkRead
} from '../../src/main/sources/richtext';
import { richTextOf } from '../../src/main/sources/mapping';
import { flattenStrapi, sanityImageUrls, wordpressView } from '../../src/main/sources/adapters';

const PORTABLE = [
  { _type: 'block', _key: 'a', style: 'h1', children: [{ _type: 'span', text: 'Spring planting', marks: [] }], markDefs: [] },
  {
    _type: 'block',
    _key: 'b',
    style: 'normal',
    markDefs: [
      { _key: 'l1', _type: 'link', href: 'https://example.com/seeds' },
      { _key: 'l2', _type: 'internalLink', reference: { _ref: 'doc-1' } }
    ],
    children: [
      { _type: 'span', text: 'Sow ', marks: [] },
      { _type: 'span', text: 'early', marks: ['strong', 'em'] },
      { _type: 'span', text: ' with ', marks: [] },
      { _type: 'span', text: 'these seeds', marks: ['l1'] },
      { _type: 'span', text: ' and ', marks: [] },
      { _type: 'span', text: 'our guide', marks: ['l2'] },
      { _type: 'span', text: ', then run ', marks: [] },
      { _type: 'span', text: 'water()', marks: ['code'] }
    ]
  },
  { _type: 'block', _key: 'c', style: 'normal', listItem: 'bullet', level: 1, children: [{ _type: 'span', text: 'Beans' }], markDefs: [] },
  { _type: 'block', _key: 'd', style: 'normal', listItem: 'bullet', level: 2, children: [{ _type: 'span', text: 'Runner' }], markDefs: [] },
  { _type: 'block', _key: 'e', style: 'normal', listItem: 'bullet', level: 1, children: [{ _type: 'span', text: 'Peas' }], markDefs: [] },
  { _type: 'block', _key: 'f', style: 'normal', listItem: 'number', level: 1, children: [{ _type: 'span', text: 'Dig' }], markDefs: [] },
  { _type: 'block', _key: 'g', style: 'normal', listItem: 'number', level: 1, children: [{ _type: 'span', text: 'Plant' }], markDefs: [] },
  { _type: 'block', _key: 'h', style: 'blockquote', children: [{ _type: 'span', text: 'Patience.' }], markDefs: [] },
  { _type: 'image', _key: 'i', asset: { url: 'https://cdn.sanity.io/images/p/d/bed.jpg' }, alt: 'A raised bed' },
  // An asset named only by its ID: there is no address to fetch it from.
  { _type: 'image', _key: 'j', asset: { _ref: 'image-abc-200x200-jpg', _type: 'reference' } },
  { _type: 'code', _key: 'k', code: 'plant(beans)\n  .water()', language: 'js' },
  { _type: 'youtube', _key: 'l', url: 'https://youtube.com/x' },
  { _type: 'block', _key: 'm', style: 'h4', children: [{ _type: 'span', text: 'Later' }], markDefs: [] }
];

const STRAPI = [
  { type: 'heading', level: 1, children: [{ type: 'text', text: 'Spring planting' }] },
  {
    type: 'paragraph',
    children: [
      { type: 'text', text: 'Sow ' },
      { type: 'text', text: 'early', bold: true, italic: true },
      { type: 'text', text: ' with ' },
      { type: 'link', url: 'https://example.com/seeds', children: [{ type: 'text', text: 'these seeds' }] },
      { type: 'text', text: ' and ' },
      { type: 'link', url: 'javascript:alert(1)', children: [{ type: 'text', text: 'this' }] },
      { type: 'text', text: ', then run ' },
      { type: 'text', text: 'water()', code: true }
    ]
  },
  {
    type: 'list',
    format: 'unordered',
    children: [
      { type: 'list-item', children: [{ type: 'text', text: 'Beans' }] },
      { type: 'list', format: 'ordered', indentLevel: 1, children: [{ type: 'list-item', children: [{ type: 'text', text: 'Runner' }] }] },
      { type: 'list-item', children: [{ type: 'text', text: 'Peas' }] }
    ]
  },
  { type: 'quote', children: [{ type: 'text', text: 'Patience.' }] },
  { type: 'code', language: 'js', children: [{ type: 'text', text: 'plant(beans)\n  .water()' }] },
  {
    type: 'image',
    image: { url: 'https://cms.example/uploads/bed.jpg', alternativeText: 'A raised bed', caption: 'Our bed' },
    children: [{ type: 'text', text: '' }]
  },
  { type: 'heading', level: 3, children: [{ type: 'text', text: 'Later' }] }
];

describe('Portable Text', () => {
  it('reads blocks, marks, links, lists, quotes, pictures and code', () => {
    const read: LinkRead = { dropped: 0 };
    expect(portableText(PORTABLE, read)).toEqual([
      { type: 'h2', spans: [{ text: 'Spring planting' }] },
      {
        type: 'p',
        spans: [
          { text: 'Sow ' },
          { text: 'early', strong: true, em: true },
          { text: ' with ' },
          { text: 'these seeds', link: { type: 'url', target: 'https://example.com/seeds' } },
          { text: ' and our guide, then run ' },
          { text: 'water()', code: true }
        ]
      },
      { type: 'ul', items: [[{ text: 'Beans' }]] },
      { type: 'ul', items: [[{ text: 'Runner' }]], depth: 1 },
      { type: 'ul', items: [[{ text: 'Peas' }]] },
      { type: 'ol', items: [[{ text: 'Dig' }], [{ text: 'Plant' }]] },
      { type: 'blockquote', spans: [{ text: 'Patience.' }] },
      { type: 'image', assetId: '$image:https://cdn.sanity.io/images/p/d/bed.jpg', alt: 'A raised bed' },
      { type: 'pre', spans: [{ text: 'plant(beans)\n  .water()' }], lang: 'js' },
      { type: 'h4', spans: [{ text: 'Later' }] }
    ]);
    // The link to another document keeps its words, and is counted.
    expect(read.dropped).toBe(1);
  });

  it('reads a relative link from the page it was shown on', () => {
    const doc = [
      {
        _type: 'block',
        style: 'normal',
        markDefs: [{ _key: 'x', _type: 'link', href: '/visit/' }],
        children: [{ _type: 'span', text: 'Visit', marks: ['x'] }]
      }
    ];
    expect(portableText(doc, { base: 'https://old.example/blog/post/', dropped: 0 })).toEqual([
      { type: 'p', spans: [{ text: 'Visit', link: { type: 'url', target: 'https://old.example/visit/' } }] }
    ]);
  });

  it('counts a link it cannot keep once, however many runs of text it marks, and an annotation that is no link never', () => {
    const read: LinkRead = { dropped: 0 };
    const doc = [
      {
        _type: 'block',
        markDefs: [
          { _key: 'bad', _type: 'link', href: 'javascript:alert(1)' },
          { _key: 'hi', _type: 'highlight', colour: 'yellow' }
        ],
        children: [
          { _type: 'span', text: 'one ', marks: ['bad', 'strong'] },
          { _type: 'span', text: 'link', marks: ['bad'] },
          { _type: 'span', text: ' and ', marks: [] },
          { _type: 'span', text: 'again', marks: ['bad'] },
          { _type: 'span', text: ' bright', marks: ['hi'] }
        ]
      }
    ];
    expect(portableText(doc, read)).toEqual([{ type: 'p', spans: [{ text: 'one', strong: true }, { text: ' link and again bright' }] }]);
    expect(read.dropped).toBe(2);
  });

  it('is told apart from Strapi Blocks and other lists', () => {
    expect(isPortableText(PORTABLE)).toBe(true);
    expect(isPortableText(STRAPI)).toBe(false);
    expect(isPortableText([{ _type: 'image' }])).toBe(false);
    expect(isPortableText(['a', 'b'])).toBe(false);
    expect(isPortableText([])).toBe(false);
    // One block among things that are none is no Portable Text.
    expect(isPortableText([PORTABLE[0], { title: 'x' }])).toBe(false);
    expect(isPortableText([PORTABLE[0], 'text'])).toBe(false);
  });

  it('reads a span whose annotation has a type that cannot be read as text (#5580)', () => {
    const doc = JSON.parse(
      '[{"_type":"block","children":[{"_type":"span","text":"a","marks":["m"]}],"markDefs":[{"_key":"m","_type":{"toString":null}}]}]'
    ) as unknown;
    expect(portableText(doc, { dropped: 0 })).toEqual([{ type: 'p', spans: [{ text: 'a' }] }]);
  });

  it('reads a list item whose level is an object with no usable toString as level 1 (#5580)', () => {
    const doc = JSON.parse('[{"_type":"block","listItem":"bullet","children":[{"text":"a"}],"level":{"toString":null}}]') as unknown;
    expect(portableText(doc, { dropped: 0 })).toEqual([{ type: 'ul', items: [[{ text: 'a' }]] }]);
  });
});

describe('Strapi Blocks', () => {
  it('reads paragraphs, headings, links, lists inside lists, quotes, code and pictures', () => {
    const read: LinkRead = { dropped: 0 };
    expect(strapiBlocks(STRAPI, read)).toEqual([
      { type: 'h2', spans: [{ text: 'Spring planting' }] },
      {
        type: 'p',
        spans: [
          { text: 'Sow ' },
          { text: 'early', strong: true, em: true },
          { text: ' with ' },
          { text: 'these seeds', link: { type: 'url', target: 'https://example.com/seeds' } },
          { text: ' and this, then run ' },
          { text: 'water()', code: true }
        ]
      },
      { type: 'ul', items: [[{ text: 'Beans' }]] },
      { type: 'ol', items: [[{ text: 'Runner' }]], depth: 1 },
      { type: 'ul', items: [[{ text: 'Peas' }]] },
      { type: 'blockquote', spans: [{ text: 'Patience.' }] },
      { type: 'pre', spans: [{ text: 'plant(beans)\n  .water()' }], lang: 'js' },
      { type: 'image', assetId: '$image:https://cms.example/uploads/bed.jpg', alt: 'A raised bed', caption: 'Our bed' },
      { type: 'h3', spans: [{ text: 'Later' }] }
    ]);
    // A script link keeps its words, and is counted.
    expect(read.dropped).toBe(1);
  });

  it('is told apart from Portable Text and other lists', () => {
    expect(isStrapiBlocks(STRAPI)).toBe(true);
    expect(isStrapiBlocks(PORTABLE)).toBe(false);
    expect(isStrapiBlocks([{ type: 'paragraph' }])).toBe(false);
    expect(isStrapiBlocks([{ type: 'video', children: [] }])).toBe(false);
    expect(isStrapiBlocks([])).toBe(false);
    expect(isStrapiBlocks([STRAPI[0], { type: 'video', children: [] }])).toBe(false);
  });

  it('is not thrown by a block type that cannot be read as text (#5580)', () => {
    const doc = JSON.parse('[{"type":"heading","children":[]},{"type":{"toString":null},"children":[]}]') as unknown;
    expect(isStrapiBlocks(doc)).toBe(false);
  });

  it('reads a heading whose level is an object with no usable toString as level 2 (#5580)', () => {
    const doc = JSON.parse('[{"type":"heading","level":{"toString":null},"children":[{"type":"text","text":"h"}]}]') as unknown;
    expect(strapiBlocks(doc, { dropped: 0 })).toEqual([{ type: 'h2', spans: [{ text: 'h' }] }]);
  });
});

describe('what the CMSs send', () => {
  it('keeps a Strapi Blocks link where the site sends it, making only a file’s address whole', () => {
    const flat = flattenStrapi(
      {
        body: [{ type: 'paragraph', children: [{ type: 'link', url: '/about', children: [{ type: 'text', text: 'About' }] }] }],
        cover: { url: '/uploads/a.jpg' },
        cta: { type: 'link', url: '/files/menu.pdf' }
      },
      'https://cms.example'
    ) as { body: Array<{ children: Array<{ url: string }> }>; cover: { url: string }; cta: { url: string } };
    expect(flat.body[0].children[0].url).toBe('/about');
    expect(flat.cover.url).toBe('https://cms.example/uploads/a.jpg');
    // A component that is no Blocks link (no words in it) is a file's address as before.
    expect(flat.cta.url).toBe('https://cms.example/files/menu.pdf');
    // With no page of the site to read it from, the relative link keeps its words and is counted.
    const read: LinkRead = { dropped: 0 };
    expect(strapiBlocks(flat.body, read)).toEqual([{ type: 'p', spans: [{ text: 'About' }] }]);
    expect(read.dropped).toBe(1);
  });

  it('gives a Sanity picture named by its asset its address on Sanity’s CDN', () => {
    const doc = sanityImageUrls(
      {
        mainImage: { asset: { _ref: 'image-abc123-800x600-jpg', _type: 'reference' } },
        body: [
          { _type: 'image', asset: { _ref: 'image-def456-10x20-png' } },
          { _type: 'image', asset: { _ref: 'file-xyz-pdf' } },
          { _type: 'image', asset: { _ref: 'image-a-1x1-jpg', url: 'https://given.example/a.jpg' } }
        ]
      },
      { projectId: 'p1', dataset: 'production' }
    ) as { mainImage: { asset: { url: string } }; body: Array<{ asset: { url?: string } }> };
    expect(doc.mainImage.asset.url).toBe('https://cdn.sanity.io/images/p1/production/abc123-800x600.jpg');
    expect(doc.body.map((b) => b.asset.url)).toEqual([
      'https://cdn.sanity.io/images/p1/production/def456-10x20.png',
      undefined,
      'https://given.example/a.jpg'
    ]);
    // A file outside a picture (a recording, #4653) is given its address too.
    const withFile = sanityImageUrls(
      { episode: { _type: 'file', asset: { _ref: 'file-f00d-mp3', _type: 'reference' } }, bad: { asset: { _ref: 'file-../x-mp3' } } },
      { projectId: 'p1', dataset: 'production' }
    ) as { episode: { asset: { url?: string } }; bad: { asset: { url?: string } } };
    expect(withFile.episode.asset.url).toBe('https://cdn.sanity.io/files/p1/production/f00d.mp3');
    expect(withFile.bad.asset.url).toBeUndefined();
    // An asset's reference given alone (a query's `"photo": mainImage.asset`) gets its address, in the dataset read.
    const alone = sanityImageUrls(
      { photo: { _ref: 'image-abc123-800x600-jpg', _type: 'reference' }, author: { _ref: 'person-1', _type: 'reference' } },
      { projectId: 'p1', dataset: 'staging' }
    ) as { photo: { url?: string }; author: { url?: string } };
    expect(alone.photo.url).toBe('https://cdn.sanity.io/images/p1/staging/abc123-800x600.jpg');
    expect(alone.author.url).toBeUndefined();
    // Never an SVG drawing's, which a sync cannot take: such a picture is left with none, as before.
    const drawing = sanityImageUrls({ photo: { _ref: 'image-abc123-24x24-svg' } }, { projectId: 'p1', dataset: 'staging' }) as {
      photo: { url?: string };
    };
    expect(drawing.photo.url).toBeUndefined();
    // A detail named "__proto__" stays one of the document's own.
    const odd = sanityImageUrls(JSON.parse('{"__proto__": {"x": 1}, "title": "A"}'), { projectId: 'p1', dataset: 'production' }) as object;
    expect(Object.hasOwn(odd, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(odd)).toBe(Object.prototype);
  });

  it('gives a WordPress post’s terms by grouping, its own included, and what Yoast tells search engines', () => {
    const view = wordpressView({
      id: 1,
      _embedded: {
        'wp:term': [
          [{ taxonomy: 'category', name: 'News' }],
          [{ taxonomy: 'post_tag', name: 'Beans' }],
          [{ taxonomy: 'genre', name: 'Mystery' }]
        ]
      },
      yoast_head_json: { title: 'Beans | Site', robots: { index: 'noindex' } }
    });
    expect(view).toMatchObject({
      categories: ['News'],
      tags: ['Beans'],
      terms: { category: ['News'], post_tag: ['Beans'], genre: ['Mystery'] },
      yoast: { title: 'Beans | Site', robots: { index: 'noindex' } }
    });
  });

  it('reads a WordPress post’s rendered title and excerpt as text once, and Yoast’s with its references read (#5563)', () => {
    const view = wordpressView({
      id: 1,
      title: { rendered: 'Use &lt;br /&gt; for <em>breaks</em> &#8211; now' },
      excerpt: { rendered: '<p>Why x &lt;y&gt; matters</p>' },
      yoast_head_json: {
        title: 'Beans &#8211; Site',
        description: 'Use &lt;y&gt; &amp; more',
        og_description: 'l&rsquo;invitation',
        canonical: 'https://site.example/?a=1&amp;b=2'
      }
    });
    expect(view).toMatchObject({
      title: 'Use <br /> for breaks – now',
      excerpt: 'Why x <y> matters',
      yoast: {
        title: 'Beans – Site',
        description: 'Use <y> & more',
        og_description: 'l’invitation',
        canonical: 'https://site.example/?a=1&amp;b=2'
      }
    });
    // A title given flat is plain text already.
    expect(wordpressView({ id: 1, title: 'Why x <y> matters', excerpt: 'AT&amp;T <b>' })).toMatchObject({
      title: 'Why x <y> matters',
      excerpt: 'AT&amp;T <b>'
    });
  });
});

describe('a connected source’s HTML with a picture in a table (#5300)', () => {
  it('keeps the table’s words and leaves its picture out, so a picture the sync cannot fetch never fails it', () => {
    const text = htmlRichText(
      '<table><tr><td>Hours<img src="https://example.com/old.jpg" alt="Old"></td></tr></table><img src="https://example.com/new.jpg" alt="New">'
    );
    expect(text).toEqual([
      { type: 'table', rows: [[[{ text: 'Hours' }]]] },
      { type: 'image', assetId: '$image:https://example.com/new.jpg', alt: 'New' }
    ]);
    // Nor a picture in a table's caption, or in a table within a list's item.
    const more = htmlRichText(
      '<table><caption><img src="https://example.com/cap.jpg">Open</caption><tr><td>Mon</td></tr></table>' +
        '<ul><li><table><tr><td>Tue<img src="https://example.com/li.jpg"></td></tr></table></li></ul>'
    );
    expect(JSON.stringify(more)).not.toContain('$image:');
    expect(JSON.stringify(more)).toContain('Open');
    // Nor one in a table a figure holds, whose words stay.
    const figure = htmlRichText('<figure><table><tr><td>Hours<img src="https://example.com/fig.jpg"></td></tr></table></figure>');
    expect(JSON.stringify(figure)).not.toContain('$image:');
    expect(JSON.stringify(figure)).toContain('Hours');
    // A picture left in such a figure keeps only its own caption, and code keeps its lines as they were.
    const captioned = htmlRichText(
      '<figure><figure><img src="https://example.com/a.jpg"><figcaption>A</figcaption></figure>' +
        '<table><tr><td><figure><img src="https://example.com/b.jpg"><figcaption>B</figcaption></figure></td></tr></table></figure>'
    );
    expect(captioned.filter((b) => b.type === 'image')).toEqual([
      { type: 'image', assetId: '$image:https://example.com/a.jpg', alt: '', caption: 'A' }
    ]);
    const code = htmlRichText('<pre><table><tr><td>foo<img src="https://example.com/p.jpg">bar</td></tr></table></pre>');
    expect(JSON.stringify(code)).toContain('foobar');
  });
});

const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const link = (href: string, linktype = 'url', extra: Record<string, unknown> = {}) => ({
  type: 'link',
  attrs: { href, uuid: null, anchor: null, target: '_self', linktype, ...extra }
});
const STORYBLOK = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('Spring planting')] },
    {
      type: 'paragraph',
      content: [
        text('Sow '),
        text('early', [{ type: 'bold' }]),
        text(', ', []),
        text('then', [{ type: 'italic' }, { type: 'strike' }]),
        text(' read '),
        text('the guide', [link('https://example.com/seeds')]),
        text(' or '),
        text('our page', [link('home', 'story', { uuid: 'u-1' })]),
        { type: 'hard_break' },
        text('npm i', [{ type: 'code' }])
      ]
    },
    {
      type: 'bullet_list',
      content: [
        {
          type: 'list_item',
          content: [
            { type: 'paragraph', content: [text('Tomatoes')] },
            {
              type: 'ordered_list',
              attrs: { order: 1 },
              content: [{ type: 'list_item', content: [{ type: 'paragraph', content: [text('Cherry')] }] }]
            }
          ]
        },
        { type: 'list_item', content: [{ type: 'paragraph', content: [text('Beans')] }] }
      ]
    },
    {
      type: 'blockquote',
      content: [
        { type: 'paragraph', content: [text('Plant')] },
        { type: 'paragraph', content: [text('again.')] }
      ]
    },
    { type: 'code_block', attrs: { class: 'language-js' }, content: [text('sow();')] },
    {
      type: 'paragraph',
      content: [
        text('Before '),
        { type: 'image', attrs: { id: 1, src: 'https://a.storyblok.com/f/1/800x600/ab/beds.jpg', alt: 'Raised beds', title: 'The beds' } },
        text('after')
      ]
    },
    { type: 'paragraph', content: [{ type: 'image', attrs: { id: null, src: '', alt: 'Nothing chosen' } }] },
    { type: 'horizontal_rule' },
    { type: 'blok', attrs: { body: [{ component: 'cta' }] } },
    { type: 'paragraph' }
  ]
};

describe('Storyblok rich text', () => {
  it('reads headings, marks, web links, breaks, lists inside lists, quotes, code and pictures inside paragraphs', () => {
    const read: LinkRead = { dropped: 0 };
    expect(storyblokRichText(STORYBLOK, read)).toEqual([
      { type: 'h2', spans: [{ text: 'Spring planting' }] },
      {
        type: 'p',
        spans: [
          { text: 'Sow ' },
          { text: 'early', strong: true },
          { text: ', ' },
          { text: 'then', em: true },
          { text: ' read ' },
          { text: 'the guide', link: { type: 'url', target: 'https://example.com/seeds' } },
          { text: ' or our page\n' },
          { text: 'npm i', code: true }
        ]
      },
      { type: 'ul', items: [[{ text: 'Tomatoes' }]] },
      { type: 'ol', items: [[{ text: 'Cherry' }]], depth: 1 },
      { type: 'ul', items: [[{ text: 'Beans' }]] },
      { type: 'blockquote', spans: [{ text: 'Plant again.' }] },
      { type: 'pre', spans: [{ text: 'sow();' }], lang: 'js' },
      { type: 'p', spans: [{ text: 'Before' }] },
      { type: 'image', assetId: '$image:https://a.storyblok.com/f/1/800x600/ab/beds.jpg', alt: 'Raised beds', caption: 'The beds' },
      { type: 'p', spans: [{ text: 'after' }] }
    ]);
    // The link to another story keeps its words, and is counted.
    expect(read.dropped).toBe(1);
  });

  it('counts a link that cannot be kept once across the runs it marks, and keeps an email link', () => {
    const read: LinkRead = { dropped: 0 };
    const story = link('about', 'story', { uuid: 'u-2' });
    const out = storyblokRichText(
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              text('About ', [story]),
              text('us', [story, { type: 'bold' }]),
              text(' or '),
              text('write', [link('a@example.com', 'email')])
            ]
          }
        ]
      },
      read
    );
    expect(read.dropped).toBe(1);
    expect(out).toEqual([
      {
        type: 'p',
        spans: [
          { text: 'About ' },
          { text: 'us', strong: true },
          { text: ' or ' },
          { text: 'write', link: { type: 'email', target: 'a@example.com' } }
        ]
      }
    ]);
  });

  it('keeps a web link’s anchor, and an email link stored with its mailto: (#5597)', () => {
    const read: LinkRead = { dropped: 0 };
    const out = storyblokRichText(
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              text('Spacing', [link('https://example.com/guide', 'url', { anchor: 'spacing' })]),
              text('Top', [link('https://example.com/guide#top', 'url', { anchor: 'spacing' })]),
              text('Mail', [link('mailto:a@example.com', 'email')]),
              text(' Write', [link(' MAILTO:b@example.com ', 'email')])
            ]
          }
        ]
      },
      read
    );
    expect(read.dropped).toBe(0);
    expect(out).toEqual([
      {
        type: 'p',
        spans: [
          { text: 'Spacing', link: { type: 'url', target: 'https://example.com/guide#spacing' } },
          { text: 'Top', link: { type: 'url', target: 'https://example.com/guide#top' } },
          { text: 'Mail', link: { type: 'email', target: 'a@example.com' } },
          { text: ' ' },
          { text: 'Write', link: { type: 'email', target: 'b@example.com' } }
        ]
      }
    ]);
  });

  it('reads a table as a line a row, and a doc with nothing in it as no text', () => {
    const cell = (t: string) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [text(t)] }] });
    const table = { type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell('Crop'), cell('Spacing')] }] }] };
    expect(storyblokRichText(table)).toEqual([{ type: 'p', spans: [{ text: 'Crop · Spacing' }] }]);
    // A cell's paragraphs keep a space between them, a row with nothing in it is no line, and a row that is no object
    // is passed over rather than stopping the sync.
    const twoLines = {
      type: 'tableCell',
      content: [
        { type: 'paragraph', content: [text('Beans')] },
        { type: 'paragraph', content: [text('Peas')] }
      ]
    };
    const blank = { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }, { type: 'tableCell' }] };
    const odd = {
      type: 'doc',
      content: [{ type: 'table', content: [null, blank, { type: 'tableRow', content: [twoLines, cell('30cm')] }] }]
    };
    expect(storyblokRichText(odd)).toEqual([{ type: 'p', spans: [{ text: 'Beans Peas · 30cm' }] }]);
    expect(storyblokRichText({ type: 'doc', content: [] })).toEqual([]);
  });

  it('keeps a list under an item with no words, and a picture inside a quote where it stands', () => {
    const p = (...content: unknown[]) => ({ type: 'paragraph', content });
    const item = (...content: unknown[]) => ({ type: 'list_item', content });
    const out = storyblokRichText({
      type: 'doc',
      content: [
        {
          type: 'bullet_list',
          content: [item(p(text('First'))), item(p(), { type: 'ordered_list', content: [item(p(text('Child')))] }), item(p(text('Third')))]
        },
        {
          type: 'blockquote',
          content: [p(text('Before'), { type: 'image', attrs: { src: 'https://a.storyblok.com/f/1/q.jpg', alt: 'Q' } }, text('after'))]
        }
      ]
    });
    expect(out).toEqual([
      { type: 'ul', items: [[{ text: 'First' }], []] },
      { type: 'ol', items: [[{ text: 'Child' }]], depth: 1 },
      { type: 'ul', items: [[{ text: 'Third' }]] },
      { type: 'blockquote', spans: [{ text: 'Before' }] },
      { type: 'image', assetId: '$image:https://a.storyblok.com/f/1/q.jpg', alt: 'Q' },
      { type: 'blockquote', spans: [{ text: 'after' }] }
    ]);
  });

  it('reads a Tiptap document’s own names as Storyblok’s, and a link’s odd attributes without stopping', () => {
    const read: LinkRead = { dropped: 0 };
    let deep: unknown = 'x';
    for (let i = 0; i < 20000; i++) deep = [deep];
    const out = storyblokRichText(
      {
        type: 'doc',
        content: [
          { type: 'codeBlock', attrs: { class: 'language-ts' }, content: [text('a'), { type: 'hardBreak' }, text('b')] },
          { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('One')] }] }] },
          {
            type: 'paragraph',
            content: [
              text('Odd', [link('home', 'story', { uuid: deep })]),
              text(' guide', [link(' https://example.com/guide ', 'url', { anchor: 'top' })])
            ]
          },
          { type: 'horizontalRule', content: [text('never')] }
        ]
      },
      read
    );
    expect(read.dropped).toBe(1);
    expect(out).toEqual([
      { type: 'pre', spans: [{ text: 'a\nb' }], lang: 'ts' },
      { type: 'ul', items: [[{ text: 'One' }]] },
      { type: 'p', spans: [{ text: 'Odd ' }, { text: 'guide', link: { type: 'url', target: 'https://example.com/guide#top' } }] }
    ]);
  });

  it('is what a mapped body reads a Storyblok document as, never refused as no text (#5597)', () => {
    expect(isStoryblokRichText(STORYBLOK)).toBe(true);
    expect(isStoryblokRichText({ type: 'doc' })).toBe(false);
    expect(isStoryblokRichText([STORYBLOK])).toBe(false);
    expect(richTextOf(STORYBLOK, undefined)).toEqual(storyblokRichText(STORYBLOK));
    expect(richTextOf(STORYBLOK, 'html')?.[0]).toEqual({ type: 'h2', spans: [{ text: 'Spring planting' }] });
  });
});

describe('a Ghost gallery card', () => {
  const picture = (src: string, alt: string) => `<div class="kg-gallery-image"><img alt="${alt}" src="https://ghost.example/${src}"></div>`;
  const gallery = (caption: string) =>
    `<figure class="kg-card kg-gallery-card"><div class="kg-gallery-container"><div class="kg-gallery-row">${picture('kitchen.jpg', 'Assembly area, kitchen')}${picture('dining.jpg', 'Assembly area, dining')}${picture('studio.jpg', 'Assembly area, studio')}</div></div><figcaption>${caption}</figcaption></figure>`;
  const single =
    '<figure class="kg-card kg-image-card kg-card-hascaption"><img alt="Gate" src="https://ghost.example/gate.jpg"><figcaption>The north gate</figcaption></figure>';

  it('keeps the caption its pictures share once, after them, with its links (#6240)', () => {
    const read: LinkRead = { dropped: 0 };
    const blocks = htmlRichText(
      gallery(
        '<p dir="ltr"><span style="white-space: pre-wrap;">Meet us at the </span><a href="https://ghost.example/map">gate nearest the kitchen</a>.</p>'
      ) + single,
      read
    );
    expect(blocks).toMatchObject([
      { type: 'image', alt: 'Assembly area, kitchen' },
      { type: 'image', alt: 'Assembly area, dining' },
      { type: 'image', alt: 'Assembly area, studio' },
      {
        type: 'p',
        spans: [
          { text: 'Meet us at the ' },
          { text: 'gate nearest the kitchen', link: { type: 'url', target: 'https://ghost.example/map' } },
          { text: '.' }
        ]
      },
      { type: 'image', alt: 'Gate', caption: 'The north gate' }
    ]);
    expect(blocks).toHaveLength(5);
    for (const b of blocks.slice(0, 3)) expect(b).not.toHaveProperty('caption');
    expect(read.dropped).toBe(0);
  });

  it('adds nothing after pictures whose shared caption holds no words', () => {
    expect(htmlRichText(gallery('<p><br></p>')).map((b) => b.type)).toEqual(['image', 'image', 'image']);
  });
});
