/**
 * What the header menu's rows say while closed (#5926): where a link goes when its label doesn't already say it, so a
 * link to another site, a section or a renamed page is told from a page link without opening it, and a change of
 * destination shows on the row. A link whose label is its page's title says nothing more: the menu stays its names.
 */
import type { LinkValue, ListItem, ProjectState } from '@shared/types';
import { pageSections } from '@generator/checks';

/** An address as a reader says it: without its scheme, a leading "www." or a trailing slash. */
export function shortAddress(href: string): string {
  return href
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/(.)\/$/, '$1');
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** A section's name as a closed row quotes it: whole up to about 32 characters, then cut at a word. */
function sectionName(label: string): string {
  const t = label.trim().replace(/\s+/g, ' ');
  if (t.length <= 32) return t;
  const cut = t.slice(0, 32);
  return `${(cut.lastIndexOf(' ') > 16 ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

/**
 * Where a header menu link goes, as the quiet line under its name, when its label doesn't say it; undefined when it
 * does. Said as the place itself, the way a visitor would name it: "journal.formaeditions.com", "Home, the “Our
 * approach” section", "Hospitality page" (or "The page at /work/overview/" when another page has its title), with ", in
 * a new tab" when it opens one. A link that goes nowhere says so.
 */
export function menuLinkSummary(state: ProjectState, item: ListItem): string | undefined {
  const link = item.link as LinkValue | undefined;
  const label = typeof item.label === 'string' ? item.label : '';
  if (!link || typeof link !== 'object' || typeof link.type !== 'string') return undefined;
  const target = typeof link.target === 'string' ? link.target.trim() : '';
  const tab = link.newTab ? ', in a new tab' : '';
  const nowhere = 'Goes nowhere yet';
  switch (link.type) {
    case 'page': {
      if (!target) return nowhere;
      const page = Object.hasOwn(state.pages, target) ? state.pages[target] : undefined;
      if (!page) return 'A page no longer in the site';
      // A title another page has too says which of them by its address.
      const shared = Object.values(state.pages).some((p) => p.id !== page.id && same(p.title, page.title));
      const named = shared ? `The page at ${page.route}` : `${page.title} page`;
      if (link.anchor) {
        const sections = pageSections(state, target);
        const found = sections.find((s) => s.anchor === link.anchor)?.label;
        // A name another section of the page shares, as shortened, says which by its ID instead.
        const section =
          found && sections.filter((s) => s.label && sectionName(s.label) === sectionName(found)).length < 2 ? found : undefined;
        return `${shared ? page.route : page.title}, ${section ? `the “${sectionName(section)}” section` : `the #${link.anchor} section`}${tab}`;
      }
      if (same(label, page.title) && !shared) return tab ? 'Opens in a new tab' : undefined;
      return `${named}${tab}`;
    }
    case 'url':
      return target ? `${shortAddress(target) || target}${tab}` : nowhere;
    case 'email':
      return target ? `Email to ${target.replace(/^mailto:/i, '')}` : nowhere;
    case 'tel':
      return target ? `Call ${target.replace(/^tel:/i, '')}` : nowhere;
    case 'anchor':
      return target ? `The #${target.replace(/^#/, '')} section of the page it is on` : nowhere;
    case 'collection': {
      const c = target && Object.hasOwn(state.collections ?? {}, target) ? state.collections[target] : undefined;
      if (!c) return target ? 'A list no longer in the site' : nowhere;
      return same(label, c.settings.name) ? (tab ? 'Opens in a new tab' : undefined) : `${c.settings.name} list${tab}`;
    }
    case 'document': {
      const doc = target && Object.hasOwn(state.assets.assets, target) ? state.assets.assets[target] : undefined;
      return doc ? `${doc.name.trim() || 'A document'}${tab}` : target ? 'A document no longer in the site' : nowhere;
    }
    case 'feed':
      return `The site’s feed${tab}`;
    case 'none':
      return nowhere;
    default:
      return undefined;
  }
}
