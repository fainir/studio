/**
 * How the Posts writer reads back the links it shows, apart from its DOM so it can be checked without one.
 */
import type { LinkValue, ProjectState } from '@shared/types';
import { hasStorefront } from '@engine/storefront-templates';
import { ENTRY_LINK_PREFIX, STOREFRONT_LINK_PREFIX, entryTarget, linkFromTarget, type RichRoutes } from '@shared/richtext';
import { findEntry } from '@shared/collections';
import { formerPage } from '@shared/former-pages';
import { isLinkedFileKind } from '@shared/document-files';
import { withRels } from '@shared/link-rel';
import type { ArticleRead } from '@shared/richtext-tree';

/**
 * A link the writer shows carries the destination it was stored with (`data-link`) beside the address it showed for it
 * (`data-href`): a page whose address changes since is still that page, and a link to an address another page has
 * taken since never moves to it. Read back as `so-link:` and the stored link. What a web address says about its
 * site is its anchor's own rel, which the link dialog changes, so that is read from the anchor every time.
 */
export const KEPT_LINK = 'so-link:';

function keptLink(json: string, state: ProjectState): LinkValue | null {
  let l: unknown;
  try {
    l = JSON.parse(json);
  } catch {
    return null;
  }
  if (!l || typeof l !== 'object') return null;
  const { type, target } = l as LinkValue;
  if (typeof target !== 'string') return null;
  // A destination gone since stays with its words until the author replaces or removes it (#5933, #5934): whether the
  // text saved may still hold it is the save's to say (normalizeRichText, withoutUnheldLinks).
  if (type === 'page' || type === 'entry' || type === 'collection') return l as LinkValue;
  if (type === 'document')
    return Object.hasOwn(state.assets.assets, target) && isLinkedFileKind(state.assets.assets[target]?.kind) ? (l as LinkValue) : null;
  return type === 'url' || type === 'email' || type === 'tel' || type === 'anchor' || type === 'feed' || type === 'storefront'
    ? (l as LinkValue)
    : null;
}

/** A web address written without its scheme (example.com/page), given one; anything else as written. */
export const withScheme = (address: string): string =>
  /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(address) ? `https://${address}` : address;

/** The switch a link to a library file offers (LinkValue.open), wherever its destination is chosen. */
export const OPEN_FILE_LABEL = 'Open in the browser instead of downloading';

/** How the writer reads a link it shows: a page or post of this project, or an address of anywhere else. */
export function articleLinks(state: ProjectState): ArticleRead {
  // A page of the storefront by its address, as the store's links are pasted (#3219).
  const routes: RichRoutes = hasStorefront(state.site) ? { [STOREFRONT_LINK_PREFIX]: { type: 'storefront', target: 'shop' } } : {};
  return {
    link: (href, newTab, rel) => {
      const t = href.trim();
      if (t.startsWith(KEPT_LINK)) {
        const kept = keptLink(t.slice(KEPT_LINK.length), state);
        return kept && withRels(kept, rel);
      }
      if (t.startsWith(ENTRY_LINK_PREFIX)) {
        const to = entryTarget(t.slice(ENTRY_LINK_PREFIX.length));
        return findEntry(state, to.target) ? { type: 'entry', ...to, ...(newTab ? { newTab: true } : {}) } : null;
      }
      // A collection's index named by its ID is kept only while the project has that collection.
      const link = linkFromTarget(t, state.pages, newTab, rel, {}, routes);
      // A page of the site this was redesigned from, as the writer shows a link to one: cut or copied words keep it (#5933).
      if (!link) {
        const [id, anchor] = t.split('#', 2);
        return formerPage(state, id)
          ? { type: 'page', target: id, ...(anchor ? { anchor } : {}), ...(newTab ? { newTab: true } : {}) }
          : null;
      }
      if (link?.type === 'collection' && !Object.hasOwn(state.collections ?? {}, link.target)) return null;
      // A download only of a file the library has (#3876).
      if (
        link?.type === 'document' &&
        !(Object.hasOwn(state.assets.assets, link.target) && isLinkedFileKind(state.assets.assets[link.target].kind))
      )
        return null;
      return link;
    }
  };
}
