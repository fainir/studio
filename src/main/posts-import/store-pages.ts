/**
 * The pages of a WooCommerce shop on a WordPress site (#6177): the shop's product list, its cart, its checkout and its
 * customers' accounts. WooCommerce draws each of them itself, so all that an import can bring of one is its title,
 * which would be published as a page with nothing on it, and a menu link to it would lead there. Each is told apart
 * here so the import keeps it as a draft that says what it was, and the review can offer to keep the menu links to it
 * going to the old shop instead.
 *
 * A database names the four pages in WooCommerce's options. An export doesn't, so its pages are told by what they hold:
 * the Cart and Checkout blocks, the Classic Shortcode block, and the shortcodes of the classic editor. The shop's list
 * holds none of those (WooCommerce draws it in the page's place), so an export's is recognised only by its usual
 * address, empty, at the site's top level, in an export that holds products.
 */

/** What a page of the shop was. */
export type StorePage = 'shop' | 'cart' | 'checkout' | 'account';

/** WooCommerce's options naming each page of the shop by its post ID, as a database keeps them. */
export const STORE_PAGE_OPTIONS: ReadonlyArray<readonly [string, StorePage]> = [
  ['woocommerce_shop_page_id', 'shop'],
  ['woocommerce_cart_page_id', 'cart'],
  ['woocommerce_checkout_page_id', 'checkout'],
  ['woocommerce_myaccount_page_id', 'account']
];

/** Each page of the shop as the import's words name it. */
const NAMED: Record<StorePage, string> = {
  shop: 'product list',
  cart: 'cart',
  checkout: 'checkout',
  account: 'customer account page'
};

/** The Cart and Checkout blocks, by their names in the page's block comments. */
const BLOCK = /<!--\s*wp:woocommerce\/(cart|checkout)(?=[\s/]|-->)/gi;
/** The Classic Shortcode block, which shows the cart unless its settings name the checkout. */
const CLASSIC_BLOCK = /<!--\s*wp:woocommerce\/classic-shortcode(?:\s+(\{[^{}]{0,200}\}))?\s*\/?-->/gi;
/** The classic editor's shortcodes for the cart, the checkout and the account page. */
const SHORTCODE = /\[woocommerce_(cart|checkout|my_account)(?=[\s\]/])/gi;
/** Code shown on a page: a shortcode written there is an example, which WordPress never runs. */
const CODE = /<(pre|code)\b[\s\S]*?<\/\1\s*>/gi;
/** Any of WooCommerce's blocks, by its name, as it opens. */
const WOO_BLOCK = /<!--\s*wp:woocommerce\/([a-z][a-z0-9-]*)(?=[\s/]|-->)/gi;

/** Which page of the shop a page's text makes it, if any: the checkout first, as a checkout may also show the cart. */
export function storePageOfText(content: string): StorePage | null {
  const found = new Set<StorePage>();
  for (const m of content.matchAll(BLOCK)) found.add(m[1].toLowerCase() as StorePage);
  for (const m of content.matchAll(CLASSIC_BLOCK)) {
    let shortcode: unknown;
    try {
      shortcode = m[1] ? (JSON.parse(m[1]) as { shortcode?: unknown }).shortcode : undefined;
    } catch {
      shortcode = undefined;
    }
    found.add(shortcode === 'checkout' ? 'checkout' : 'cart');
  }
  for (const m of content.replace(CODE, '').matchAll(SHORTCODE)) {
    const name = m[1].toLowerCase();
    found.add(name === 'my_account' ? 'account' : (name as StorePage));
  }
  return found.has('checkout') ? 'checkout' : found.has('cart') ? 'cart' : found.has('account') ? 'account' : null;
}

/** The most of WooCommerce's blocks a note names; the rest are counted. */
const WOO_NAMED = 3;

/**
 * What a page or post that is no page of the shop says of WooCommerce's blocks in it (#6177): a product grid, a
 * featured product, a mini cart. WooCommerce draws each, so none comes: the note names them, the outermost of each
 * kind (a product grid's own image and price blocks are part of it), so the author can put back what they showed.
 */
export function wooBlocksNote(content: string): string[] {
  if (!content.includes('wp:woocommerce/')) return [];
  const names: string[] = [];
  // Each block once, by its name; the blocks inside one of WooCommerce's are its own, never named apart.
  let depth = 0;
  const closer = /<!--\s*\/wp:woocommerce\/[a-z][a-z0-9-]*\s*-->/gi;
  const events = [
    ...[...content.matchAll(WOO_BLOCK)].map((m) => ({
      at: m.index,
      name: m[1].toLowerCase(),
      self: /\/-->$/.test(lineEnd(content, m.index))
    })),
    ...[...content.matchAll(closer)].map((m) => ({ at: m.index, name: '', self: false }))
  ].sort((a, b) => a.at - b.at);
  for (const e of events) {
    if (!e.name) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (!depth && !names.includes(e.name)) names.push(e.name);
    if (!e.self) depth++;
  }
  if (!names.length) return [];
  const said = names.slice(0, WOO_NAMED).map((n) => `“${n.replace(/-/g, ' ')}”`);
  const more = names.length - said.length;
  const list = more
    ? `${said.join(', ')} and ${more} more`
    : said.length > 1
      ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`
      : said[0];
  return [
    `Left out WooCommerce’s ${list} ${names.length === 1 ? 'block' : 'blocks'}: only the old site’s shop can show ${names.length === 1 ? 'it' : 'them'}. Put back what ${names.length === 1 ? 'it' : 'they'} showed, or link to the old shop, before publishing.`
  ];
}

/** The rest of a block comment from `at`: where it closes, to tell a block standing alone (`/-->`). */
function lineEnd(content: string, at: number): string {
  const close = content.indexOf('-->', at);
  return close < 0 ? '' : content.slice(Math.max(at, close - 1), close + 3);
}

/** Whether a page's text shows nothing of its own: no words, picture or embed between its comments and tags. */
export function emptyText(content: string): boolean {
  if (/<(?:img|iframe|video|audio|object|embed|svg)\b/i.test(content)) return false;
  return (
    content
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;|&#160;|\s/g, '') === ''
  );
}

/** Why a page of the shop arrives as a draft, as the review says it after "Kept as a draft:". */
export function storeDraftReason(page: StorePage): string {
  return `it was the WooCommerce ${NAMED[page]}, which only the old site’s shop can show`;
}

/** What the review says to do with a page of the shop before publishing it. `guessed`: told by its address alone. */
export function storeNote(page: StorePage, guessed = false): string {
  const was = guessed
    ? 'This looks like the old site’s WooCommerce product list: it is at the shop’s usual address, with nothing of its own on it.'
    : `This was the old site’s WooCommerce ${NAMED[page]}.`;
  return `${was} Only its title comes, so it stays a draft. Replace it with a page of your own, or keep the menu links to it going to the old shop, before publishing.`;
}

/** Why a menu link to a page of the shop is left out, as the review says it after "left out:". */
export function storeMenuWhy(page: StorePage): string {
  return `it went to the WooCommerce ${NAMED[page]}, which this site can’t show`;
}
