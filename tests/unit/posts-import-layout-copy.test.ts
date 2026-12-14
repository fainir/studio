/**
 * Whether an item's text is still the copy a page builder writes of its layout (#6319): text that lacks a word the
 * layout shows was written since, by something else.
 */
import { describe, expect, it } from 'vitest';
import { layoutCopyDiffers, wordsDiffer } from '../../src/main/posts-import/layout-copy';
import type { SoPart } from '../../src/main/posts-import/siteorigin';

describe('a page builder’s layout beside the copy of it in an item’s text (#6319)', () => {
  it('finds a copy holding every word of the layout the same, however its marks, case and tags differ', () => {
    const layout =
      '<h2>Portrait studio</h2><p>Book from <strong>£45</strong>, enter by the old mill.</p><p>Don’t be late &amp; bring ID.</p>';
    // Elementor takes a layout's `<div>`s and `<span>`s out of its copy, running words together; another copy splits one.
    expect(wordsDiffer(layout, 'PORTRAIT STUDIO book from £45 &mdash; enter by the old mill! Don&#8217;t be late & bring ID.')).toBeNull();
    expect(
      wordsDiffer(layout, '<h2>Portrait</h2>studio <p>Book from £45, enter by the oldmill. Don’t be late &amp; bring ID.</p>')
    ).toBeNull();
    expect(wordsDiffer('<p>Wheelchair access</p>', '<p>Wheel<span>chair</span> access</p>')).toBeNull();
    // More in the copy than the layout brings (a widget the import can't read, a hidden one) is still its copy.
    expect(wordsDiffer(layout, `${layout}<form><label>Your name</label></form><p>Hidden on every screen.</p>`)).toBeNull();
    // What scripts and styles hold, comments, and a link showing only its address are no words a copy has.
    expect(
      wordsDiffer(
        `${layout}<style>.x{color:red}</style><script>track()</script><!-- note --><a href="https://x.example/a">https://x.example/a</a>`,
        layout
      )
    ).toBeNull();
  });

  it('finds a copy whose blocks come in another order, and a button’s label the text no longer gives', () => {
    // Elementor's tabs write every label, then each label again above its panel.
    expect(
      wordsDiffer('<h3>Bread</h3><p>Sourdough.</p><h3>Cakes</h3><p>On Fridays.</p>', 'Bread Cakes Bread Sourdough. Cakes On Fridays.')
    ).toBeNull();
    // A button's label is words like any other: a booking link written over says what the layout no longer does. A
    // button Elementor leaves at its default, which a German site shows in German, is asked about too.
    expect(
      wordsDiffer('<h2>Kitchen</h2><p><a href="/book/">Click here</a></p>', '<h2>Kitchen</h2><p><a href="/book/">Sold out</a></p>')
    ).toEqual({
      layout: 'Kitchen Click here',
      text: 'Kitchen Sold out'
    });
    expect(
      wordsDiffer('<p>Kitchen</p><p><a href="/book/">Click here</a></p>', '<p>Kitchen</p><a href="#" role="button">Hier klicken</a>')
    ).not.toBeNull();
    expect(wordsDiffer('<p>Kitchen</p><p><a href="/book/">Click here</a></p>', '<p>Kitchen</p><a href="#">Click here</a>')).toBeNull();
  });

  it('finds text that says the layout’s words in another order within a line, or another currency, or shows only a picture', () => {
    expect(wordsDiffer('<p>Adults £45, children £15.</p>', '<p>Adults £15, children £45.</p>')).toEqual({
      layout: 'Adults £45, children £15',
      text: 'Adults £15, children £45'
    });
    expect(wordsDiffer('<p>Supper £45 a head.</p>', '<p>Supper $45 a head.</p>')).toEqual({
      layout: 'Supper £45 a head',
      text: 'Supper $45 a head'
    });
    expect(wordsDiffer('<p>Supper £45 a head.</p>', '<p><img src="prices.png" alt="Supper £45 a head"></p>')).toEqual({
      layout: 'Supper £45 a head',
      text: ''
    });
  });

  it('finds figures the text gives in another order, however the layout parts them, and keeps a shortcode’s words apart', () => {
    expect(
      wordsDiffer('<h3>Adults</h3><p>£45</p><h3>Children</h3><p>£15</p>', '<h3>Adults</h3><p>£15</p><h3>Children</h3><p>£45</p>')
    ).toEqual({
      layout: 'Adults £45 Children £15',
      text: 'Adults £15 Children £45'
    });
    expect(
      wordsDiffer('<p>Adults <a href="/a">£45</a>, children <a href="/c">£15</a></p>', '<p>Adults £15, children £45</p>')
    ).not.toBeNull();
    expect(wordsDiffer('<p>Adults</p><p>45 €</p><p>Children</p><p>15 €</p>', '<p>Adults 15 €</p><p>Children 45 €</p>')).not.toBeNull();
    // Nested tabs writing every label before the panels: only prices keep their order.
    expect(wordsDiffer('<h3>Day 1</h3><p>£45</p><h3>Day 2</h3><p>£50</p>', '<p>Day 1 Day 2</p><p>£45</p><p>£50</p>')).toBeNull();
    // Tabs writing their labels twice keep every figure in its order.
    expect(wordsDiffer('<h3>2024</h3><p>£45</p><h3>2025</h3><p>£50</p>', '<p>2024 2025</p><p>2024 £45</p><p>2025 £50</p>')).toBeNull();
    // A shortcode Elementor's copy keeps as written, which the import leaves out of the layout.
    expect(wordsDiffer('<p>Book today</p>', '<p>Book [availability days="7"] today</p>')).toBeNull();
  });

  it('reads a link whose address is only spaces in time however many spaces follow it', () => {
    const html = `<p>Kitchen</p><a href=" ">${' '.repeat(100_000)}x</a>`;
    const started = performance.now();
    expect(wordsDiffer(html, html)).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('says nothing of text left empty, or a layout with no words, as neither is a copy to differ from', () => {
    expect(wordsDiffer('<p>Kitchen £34</p>', '')).toBeNull();
    expect(wordsDiffer('<p>Kitchen £34</p>', '<p>&nbsp;</p><!-- wp:spacer /-->')).toBeNull();
    expect(wordsDiffer('<img src="a.jpg" alt="Kitchen">', '<p>Kitchen £96</p>')).toBeNull();
  });

  it('quotes where the layout says what its text doesn’t, and the text from where it says it instead', () => {
    const layout =
      '<h2>Portrait studio</h2><p>Our light-filled room for families and pets. Book from £45 a session and enter by the old mill entrance on Water Lane.</p>';
    const text =
      '<h2>Portrait studio</h2><p>Our light-filled room for families and pets. Book from £135 a session and enter by the garden entrance on Water Lane.</p>';
    expect(wordsDiffer(layout, text)).toEqual({
      layout: '…room for families and pets. Book from £45 a session and enter by the old mill…',
      text: '…room for families and pets. Book from £135 a session and enter by the garden entrance…'
    });
    // Nothing of it in the text: the text from its start.
    expect(wordsDiffer('<p>Supper £81, bring crockery.</p>', '<p>Library £39 at 09:30.</p>')).toEqual({
      layout: 'Supper £81, bring crockery',
      text: 'Library £39 at 09:30'
    });
  });

  it('quotes the word the text lacks however long the words before it are', () => {
    const long = Array.from({ length: 12 }, (_, i) => `extraordinarilylongwordnumber${i}`).join(' ');
    const said = wordsDiffer(`<p>${long} £45 a head.</p>`, `<p>${long} £96 a head.</p>`)!;
    expect(said.layout).toMatch(/^….*£45 a head$/);
    expect(said.text).toMatch(/^….*£96 a head$/);
    expect(said.layout.length).toBeLessThanOrEqual(202);
  });

  it('never takes the words the import gives a picture in its place for words the layout shows', () => {
    const layout: SoPart[] = [
      { widgets: [{ kind: 'text', title: '', html: '<p>Welcome</p>', autop: false }] },
      {
        widgets: [
          {
            kind: 'gallery',
            heading: '',
            pictures: [
              {
                kind: 'image',
                title: '',
                picture: { id: '', url: 'team.jpg', alt: 'Our team' },
                href: '',
                newTab: false,
                words: 'Our team'
              }
            ]
          }
        ]
      }
    ];
    expect(layoutCopyDiffers(layout, '<p>Welcome</p><img src="team.jpg" alt="Our team">')).toBeNull();
  });

  it('reads Page Builder widgets in the text from the settings Page Builder writes into its copy', () => {
    const layout: SoPart[] = [{ widgets: [{ kind: 'text', title: 'Library', html: '<p>£12 at 06:00</p>', autop: true }] }];
    const widget = (text: string) =>
      `<div class="panel-layout">[siteorigin_widget class="SiteOrigin_Widget_Editor_Widget"]<input type="hidden" value="${JSON.stringify({
        instance: { title: 'Library', text }
      })
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}" />[/siteorigin_widget]</div>`;
    expect(layoutCopyDiffers(layout, widget('<p>£12 at 06:00</p>'))).toBeNull();
    expect(layoutCopyDiffers(layout, widget('<p>£39 at 09:30</p>'))).toEqual({
      layout: 'Library £12 at 06:00',
      text: 'Library £39 at 09:30'
    });
  });
});
