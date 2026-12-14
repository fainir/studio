/**
 * The Riverside Bakery export with menus (wordpress-menus.ts), and a site whose front page is a page and whose latest
 * posts were listed on "Clay journal" at /journal/ (#6127), which an export, unlike a database, never names: Home (page
 * 25, at the site's own address), Clay journal (page 23, empty, as a posts page is) and Notes (page 24, empty too, and no
 * posts page), Coming soon (page 26, a draft), Journal in the main menu by its page (item 109) and in the footer as a custom
 * link to its old address (item 110), and a post that links to it by its address and by its ID.
 */
import { MENU_ITEMS, menuExport } from './wordpress-menus';

const cdata = (s: string) => `<![CDATA[${s}]]>`;

export function page(id: number, title: string, link: string, content = '', status = 'publish'): string {
  return [
    '<item>',
    `<title>${cdata(title)}</title>`,
    `<link>${link}</link>`,
    `<content:encoded>${cdata(content)}</content:encoded>`,
    `<wp:post_id>${id}</wp:post_id>`,
    `<wp:status>${cdata(status)}</wp:status>`,
    `<wp:post_type>${cdata('page')}</wp:post_type>`,
    '</item>'
  ].join('');
}

const KILN_DAY = [
  '<item>',
  `<title>${cdata('Kiln day')}</title>`,
  '<link>https://riverside.example/2019/05/kiln-day/</link>',
  `<dc:creator>${cdata('sam')}</dc:creator>`,
  `<content:encoded>${cdata(
    '<p>Read <a href="https://riverside.example/journal/">the journal</a> or <a href="https://riverside.example/?page_id=23">every post</a>.</p>'
  )}</content:encoded>`,
  '<wp:post_id>15</wp:post_id>',
  `<wp:post_date>${cdata('2019-05-01 09:00:00')}</wp:post_date>`,
  `<wp:post_name>${cdata('kiln-day')}</wp:post_name>`,
  `<wp:status>${cdata('publish')}</wp:status>`,
  `<wp:post_type>${cdata('post')}</wp:post_type>`,
  '</item>'
].join('');

/** The export's text. */
export function postsPageExport(): string {
  return menuExport([
    ...MENU_ITEMS,
    { id: 109, menu: 'main', order: 9, type: 'post_type', object: 'page', objectId: 23 },
    { id: 110, menu: 'footer', order: 3, title: 'Journal', type: 'custom', object: 'custom', url: 'https://riverside.example/journal/' }
  ]).replace(
    '</channel>',
    [
      page(25, 'Home', 'https://riverside.example/', '<p>Welcome.</p>'),
      page(23, 'Clay journal', 'https://riverside.example/journal/'),
      page(24, 'Notes', 'https://riverside.example/notes/'),
      page(26, 'Coming soon', 'https://riverside.example/?page_id=26', '<p>Soon.</p>', 'draft'),
      KILN_DAY,
      '</channel>'
    ].join('')
  );
}
