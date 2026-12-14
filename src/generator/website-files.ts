/**
 * The files the generator writes for the website at an address of their own beside its pages (#5727): the crawler rules,
 * the sitemap, the feeds, the files for AI agents, the home-screen icons and the font licenses. Worked out from the same
 * rules the generator writes them by (./index.ts), without writing any, so Test an address can say a visitor gets one.
 */
import type { ProjectState } from '@shared/types';
import { siteNoindex } from '@shared/seo';
import { agentDiscovery, LLMS_FULL_FILE, LLMS_TXT_FILE, MARKDOWN_MIRROR_FILE, markdownMirrorRoute, oneLine } from '@shared/llms';
import { COLLECTION_FEEDS_DIR } from '@shared/rss-files';
import { DRAWN_ICON_FILES, FAVICON_ICO, WEB_MANIFEST } from '@shared/site-icons';
import { FONT_LICENSES_FILE } from '@shared/fonts';
import { DEFAULT_FAVICON, writesDefaultFavicon } from './routes';
import { collectionFeedLink } from './rss';
import { listedDocuments } from './llms';
import { writesSitemap } from './sitemap';
import { listsStorefront, STOREFRONT_SITEMAP } from './storefront';
import { generateFontLicenses } from './tokens';

/**
 * A file the website has at an address: a collection's own feed (`feed`, titled as the tester names a feed), or another
 * file (`file`), titled in words that follow "The website has its …".
 */
export type WebsiteFile = { kind: 'file' | 'feed'; title: string };

/**
 * The file the generator writes at `path` (an address of the website, as spelled: "/sitemap.xml"), or null when it
 * writes none there. `state` is the website's, its drafts left out (publishedState), held as its holding page while the
 * site is in Coming soon or Maintenance (holdingState). The drawn icons are those the editor draws for every site. The site's own feed at /rss.xml is
 * answered beside its pages (shared/redirects.ts), and files the project adds itself (its own static/ folder, its own
 * routes) are not the generator's to know.
 */
export function websiteFileAt(state: ProjectState, path: string): WebsiteFile | null {
  if (!path.startsWith('/') || path.endsWith('/')) return null;
  const name = path.slice(1);
  switch (name) {
    case 'robots.txt':
      return { kind: 'file', title: 'crawler rules (robots.txt)' };
    case 'sitemap.xml':
      return writesSitemap(state) ? { kind: 'file', title: 'sitemap' } : null;
    case STOREFRONT_SITEMAP:
      return listsStorefront(state) ? { kind: 'file', title: 'storefront sitemap' } : null;
    case WEB_MANIFEST:
      return { kind: 'file', title: 'web app manifest' };
    case DEFAULT_FAVICON:
      return writesDefaultFavicon(state) ? { kind: 'file', title: 'generated favicon' } : null;
    case FONT_LICENSES_FILE.replace(/^static\//, ''):
      return generateFontLicenses(state) !== null ? { kind: 'file', title: 'font licenses' } : null;
    case LLMS_TXT_FILE:
      return !siteNoindex(state.site) && agentDiscovery(state.site).llmsTxt
        ? { kind: 'file', title: 'index for AI agents (llms.txt)' }
        : null;
    case LLMS_FULL_FILE:
      return !siteNoindex(state.site) && agentDiscovery(state.site).llmsFull
        ? { kind: 'file', title: 'full text for AI agents (llms-full.txt)' }
        : null;
  }
  if (DRAWN_ICON_FILES.includes(name)) return { kind: 'file', title: name === FAVICON_ICO ? 'favicon (favicon.ico)' : 'home-screen icon' };
  const feed = new RegExp(`^${COLLECTION_FEEDS_DIR}/([^/]+)\\.xml$`).exec(name);
  if (feed) {
    const link = collectionFeedLink(state, feed[1]);
    return link ? { kind: 'feed', title: `${oneLine(state.collections[feed[1]]?.settings.name) || feed[1]} RSS feed` } : null;
  }
  if (name === MARKDOWN_MIRROR_FILE || name.endsWith(`/${MARKDOWN_MIRROR_FILE}`)) {
    const { markdownMirrors } = agentDiscovery(state.site);
    if (!markdownMirrors || siteNoindex(state.site)) return null;
    const doc = listedDocuments(state).find((d) => markdownMirrorRoute(d.route) === path);
    return doc ? { kind: 'file', title: `Markdown copy of ${doc.route}` } : null;
  }
  return null;
}
