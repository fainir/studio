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
      wordsDiffer(layout, '<h2>Portrait</h2>studio <p>Book from £45, enter by the oldmill. Don’t be late and bring ID.</p>')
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
      layout: '…filled room for families and pets. Book from £45 a session and enter by the old mill…',
      text: '…filled room for families and pets. Book from £135 a session and enter by the garden entrance…'
    });
    // Nothing of it in the text: the text from its start.
    expect(wordsDiffer('<p>Supper £81, bring crockery.</p>', '<p>Library £39 at 09:30.</p>')).toEqual({
      layout: 'Supper £81, bring crockery',
      text: 'Library £39 at 09:30'
    });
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
