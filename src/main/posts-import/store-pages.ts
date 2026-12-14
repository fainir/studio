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
const BLOCK = /<!--\s*wp:woocommerce\/(cart|checkout)(?=[\s/]|-->)/i;
/** The Classic Shortcode block, which shows the cart unless its settings name the checkout. */
const CLASSIC_BLOCK = /<!--\s*wp:woocommerce\/classic-shortcode(?:\s+(\{[^{}]{0,200}\}))?\s*\/?-->/i;
/** The classic editor's shortcodes for the cart, the checkout and the account page. */
const SHORTCODE = /\[woocommerce_(cart|checkout|my_account)(?=[\s\]/])/i;

/** Which page of the shop a page's text makes it, if any: the checkout first, as a checkout may also show the cart. */
export function storePageOfText(content: string): StorePage | null {
  const found = new Set<StorePage>();
  const block = BLOCK.exec(content);
  if (block) found.add(block[1].toLowerCase() as StorePage);
  const classic = CLASSIC_BLOCK.exec(content);
  if (classic) {
    let shortcode: unknown;
    try {
      shortcode = classic[1] ? (JSON.parse(classic[1]) as { shortcode?: unknown }).shortcode : undefined;
    } catch {
      shortcode = undefined;
    }
    found.add(shortcode === 'checkout' ? 'checkout' : 'cart');
  }
  const code = SHORTCODE.exec(content);
  if (code) found.add(code[1].toLowerCase() === 'my_account' ? 'account' : (code[1].toLowerCase() as StorePage));
  return found.has('checkout') ? 'checkout' : found.has('cart') ? 'cart' : found.has('account') ? 'account' : null;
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
