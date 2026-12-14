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

/** A block theme's navigation menu (#6220) as an export writes it: a `wp_navigation` post whose blocks are its links. */
export function navigation(id: number, title: string, content: string, status = 'publish'): string {
  return [
    '<item>',
    `<title>${cdata(title)}</title>`,
    `<content:encoded>${cdata(content)}</content:encoded>`,
    `<wp:post_id>${id}</wp:post_id>`,
    `<wp:status>${cdata(status)}</wp:status>`,
    `<wp:post_type>${cdata('wp_navigation')}</wp:post_type>`,
    '</item>'
  ].join('');
}

/**
 * The block menu a block theme's header shows (#6220): the old posts page (23) under its own words, a post (Kiln day,
 * 15), a submenu headed by a page (About us, 2) holding another page (Notes, 24) and a category (News, 2), the site's
 * Home, the pages WordPress lists itself, and another site in a new tab.
 */
export const BLOCK_MENU = [
  '<!-- wp:navigation-link {"label":"Our notebook","type":"page","id":23,"url":"https://riverside.example/journal/","kind":"post-type"} /-->',
  '<!-- wp:navigation-link {"label":"Breakfast \\u003cem\\u003eplan\\u003c/em\\u003e","type":"post","id":15,"url":"https://riverside.example/2019/05/kiln-day/","kind":"post-type"} /-->',
  '<!-- wp:navigation-submenu {"label":"About","type":"page","id":2,"url":"https://riverside.example/about/","kind":"post-type"} -->',
  '<!-- wp:navigation-link {"label":"Bread recipe","type":"page","id":24,"url":"https://riverside.example/notes/","kind":"post-type"} /-->',
  '<!-- wp:navigation-link {"label":"News","type":"category","id":2,"url":"https://riverside.example/category/news/","kind":"taxonomy"} /-->',
  '<!-- /wp:navigation-submenu -->',
  '<!-- wp:home-link {"label":"Start"} /-->',
  '<!-- wp:page-list /-->',
  '<!-- wp:navigation-link {"label":"Elsewhere","url":"https://shop.example/","kind":"custom","opensInNewTab":true} /-->'
].join('\n');

/**
 * The posts page export (above) of a site that moved to a block theme (#6220): its classic menus are still there, beside
 * the block menu it shows (Header navigation, 40), one it never published (41), and one that holds no link (42).
 */
export function blockMenuExport(): string {
  return postsPageExport().replace(
    '</channel>',
    [
      navigation(40, 'Header navigation', BLOCK_MENU),
      navigation(41, 'Draft navigation', '<!-- wp:home-link /-->', 'draft'),
      navigation(42, 'Spacer only', '<!-- wp:spacer /-->'),
      '</channel>'
    ].join('')
  );
}
