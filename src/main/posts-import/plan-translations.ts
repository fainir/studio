/**
 * The languages a WordPress site's translation plugin (Polylang) gives an import's pages and posts (#6173), and the links
 * that make the pages of each of its sets of versions translations of each other here: only the versions the import
 * brings, never one made up for a language a set doesn't have. A set whose versions can't all be linked (two would be in
 * one language, or some are already translations of other pages) is left unlinked, and each of its pages says why. A
 * post is in its collection's language, so one in another language says that it isn't kept.
 */
import {
  collectionLanguage,
  collectionTranslationClashes,
  languageKey,
  linkedGroup,
  pageLanguage,
  translationGroup,
  translationMembers
} from '@shared/languages';
import { languageName } from '@shared/translation-copy';
import type { PageDoc, ProjectState } from '@shared/types';
import type { SourcePage, SourcePost } from './source';
import type { PlannedPage, PlannedPost } from './plan';
import { writtenIn } from './plan-editions';

/** What a translation plugin says of an import's pages and posts, as the review shows it and the import links them. */
export interface PlannedTranslations {
  /** The languages its pages and posts are in, as the plugin gives them (`fr-FR`), with how many of each, in the order met. */
  languages: Array<{ language: string; pages: number; posts: number }>;
  /**
   * The links that make each set's pages translations of each other, in order: page `pageId` joins `to`'s translations.
   * None when they aren't `linked`.
   */
  links: Array<{ pageId: string; to: string }>;
  /** Whether the sets are linked: the author may leave them apart, and Content mode always does. */
  linked: boolean;
  /** How many sets can be linked, made or joined, and how many of the import's pages are in them. */
  sets: number;
  pages: number;
  /** The posts in a language other than their collection's, which keep the collection's: each says so in its notes. */
  posts: number;
  /**
   * The language the posts' collection is in once the import is done, with the pages already here left as they are
   * (`skip`) or updated (`update`): what its collections for other languages (#6313) are checked against.
   */
  collection: { skip: string; update: string };
}

/** A language as the review's notes name it: by its name (“French (France)”), or its code where the system has none. */
const named = (code: string) => {
  const name = languageName(code);
  return name === code ? `“${code}”` : name;
};

/**
 * The translations of `planned`, made from `source` against `state`, with the site in language `site` and the posts'
 * collection's settings `collection` (its own language and address) once the import is done: with `link`, the links
 * that make each set's pages translations. Undefined when the plugin gives none of them a language. Notes are added to
 * the planned pages and posts they are about; one of the posts `placed` in a collection of their own language
 * (#6313) is in its language, and has none.
 */
export function planTranslations(
  state: ProjectState,
  source: { pages: readonly SourcePage[]; posts: readonly SourcePost[] },
  planned: { pages: readonly PlannedPage[]; posts: readonly PlannedPost[] },
  languages: { site: string; collection: { language?: unknown; route?: unknown } },
  link = true,
  placed: ReadonlySet<string> = new Set()
): PlannedTranslations | undefined {
  const sourcePages = new Map(source.pages.map((p) => [p.key, p]));
  const sourcePosts = new Map(source.posts.map((p) => [p.key, p]));
  const counts = new Map<string, { language: string; pages: number; posts: number }>();
  const count = (language: string, kind: 'pages' | 'posts') => {
    const key = languageKey(language);
    const row = counts.get(key) ?? { language, pages: 0, posts: 0 };
    row[kind]++;
    counts.set(key, row);
  };
  for (const p of planned.pages) {
    const language = sourcePages.get(p.key)?.language;
    if (language) count(language, 'pages');
  }
  for (const p of planned.posts) {
    const language = sourcePosts.get(p.key)?.language;
    if (language) count(language, 'posts');
  }
  if (!counts.size) return undefined;

  // Each page's language once the import is done: the one it is given, else its own, else the site's.
  const site = { language: languages.site };
  const own = (id: string): PageDoc | undefined => (Object.hasOwn(state.pages, id) ? state.pages[id] : undefined);
  const after = new Map<string, string>();
  for (const p of planned.pages) {
    const doc = own(p.pageId);
    after.set(p.pageId, p.existing && doc ? pageLanguage(site, doc) : (p.language ?? (doc ? pageLanguage(site, doc) : languages.site)));
  }
  const languageOf = (id: string) => after.get(id) ?? (own(id) ? pageLanguage(site, own(id)!) : languages.site);
  const title = (id: string) => planned.pages.find((p) => p.pageId === id)?.title ?? own(id)?.title ?? id;

  // The import's pages of each set, in the plan's order.
  const sets = new Map<string, PlannedPage[]>();
  for (const p of planned.pages) {
    const set = sourcePages.get(p.key)?.translationSet;
    if (!set) continue;
    const members = sets.get(set) ?? [];
    if (!members.some((m) => m.pageId === p.pageId)) members.push(p);
    sets.set(set, members);
  }
  const homeId = state.site.homePageId;
  const homeGroup = own(homeId) && linkedGroup(state, own(homeId)!);
  const grouped = hasLinkedCollections(state);
  const links: PlannedTranslations['links'] = [];
  /** The sets linked, each its pages and the group they end up in, which no later set may join or take a page of. */
  const linked: Array<{ ids: string[]; group: string }> = [];
  const claimed = new Set<string>();
  const used = new Set<string>();
  let linkedPages = 0;
  for (const members of sets.values()) {
    // A set whose pages were all imported before is left as it is: linking them would change pages that skipping what is
    // here leaves alone, and they are as the author had them (linked in Page settings, or left apart by an import).
    if (members.length < 2 || members.every((m) => m.existing)) continue;
    const ids = members.map((m) => m.pageId);
    const leftUnlinked = (why: string) => {
      if (!link) return;
      for (const m of members) {
        const others = members.filter((o) => o !== m).map((o) => `“${o.title}”`);
        m.notes.push(
          `Polylang has it as a translation of ${others.join(', ')}, but they aren’t linked as translations here: ${why}. Link them in Page settings once that is sorted out.`
        );
      }
    };
    // The translations some of them already have here: they can join one set, never two, and no set another of the
    // import's sets took (joined, or has a page of), as each is checked against the project before any is linked. A set
    // left unlinked takes none.
    const groups = [...new Set(ids.flatMap((id) => (own(id) ? [linkedGroup(state, own(id)!)] : [])).filter((g): g is string => !!g))];
    if (groups.length > 1 || groups.some((g) => claimed.has(g)) || ids.some((id) => used.has(id))) {
      leftUnlinked('some of them are already translations of other pages');
      continue;
    }
    const group = groups[0];
    const joined = group ? translationMembers(state, group).map((p) => p.id) : [];
    if (group && ids.every((id) => joined.includes(id))) {
      claimed.add(group);
      continue;
    }
    const all = [...new Set([...joined, ...ids])];
    const seen = new Map<string, string>();
    let clash = '';
    for (const id of all) {
      const language = languageOf(id);
      const first = seen.get(languageKey(language));
      if (first !== undefined) {
        clash = `“${title(first)}” and “${title(id)}” would both be in ${named(language)}`;
        break;
      }
      seen.set(languageKey(language), id);
    }
    if (clash) {
      leftUnlinked(clash);
      continue;
    }
    // Versions of Home at their own addresses make language sections, which the collections under them are in: a set
    // that would put two linked collections, or entries, in one language that way is left as it is, whether the import
    // leaves the pages already here as they are or updates them (publishing a draft makes it a section).
    const touchesHome = all.includes(homeId) || (!!homeGroup && homeGroup === group);
    const set = { ids: all, group: group ?? `\0import:${linked.length}` };
    if (
      touchesHome &&
      grouped &&
      [false, true].some((updated) => {
        const base = pagesAfter(state, planned.pages, languages.site, updated);
        const clashes = (pages: Record<string, PageDoc>) =>
          collectionTranslationClashes({ site: base.site, pages, collections: state.collections }).map((c) => c.key);
        const before = new Set(clashes(base.pages));
        return clashes(withGroups(base.pages, [set])).some((k) => !before.has(k));
      })
    ) {
      leftUnlinked('linking them would put two linked collections or posts in the same language');
      continue;
    }
    const anchor = group ? (ids.find((id) => joined.includes(id)) ?? ids[0]) : ids[0];
    if (link) for (const id of ids) if (id !== anchor && !joined.includes(id)) links.push({ pageId: id, to: anchor });
    if (group) claimed.add(group);
    for (const id of all) used.add(id);
    linked.push(set);
    linkedPages += members.length;
  }

  // A post is in its collection's language (#6173), which a linked version of Home may give it (one at /ar/news/ under
  // an Arabic Home at /ar/): one in another keeps the collection's, and no link to its versions. A region doesn't count
  // (an `en-US` post in an `en` collection is in English), but a script does (Traditional Chinese isn't Simplified).
  // Updating the pages already here may publish or draft a version of Home, and so give the collection another.
  const [collection, updated] = [false, true].map((update) => {
    const base = pagesAfter(state, planned.pages, languages.site, update);
    return collectionLanguage({ site: base.site, pages: link ? withGroups(base.pages, linked) : base.pages }, languages.collection);
  });
  const written = writtenIn;
  let posts = 0;
  for (const p of planned.posts) {
    const language = sourcePosts.get(p.key)?.language;
    if (!language || placed.has(p.key) || (written(language) === written(collection) && written(language) === written(updated))) continue;
    posts++;
    const here =
      written(collection) === written(updated)
        ? named(collection)
        : `${named(collection)}, or ${named(updated)} if the pages already here are updated,`;
    p.notes.push(
      `Polylang has it in ${named(language)}, but a post is in its collection’s language, so it is in ${here} here and isn’t linked to its versions in other languages.`
    );
  }
  // One language with nothing to link or call out is nothing to show: each page has its language already.
  if (counts.size < 2 && !posts && !linked.length && !placed.size) return undefined;
  return {
    languages: [...counts.values()],
    links,
    linked: link,
    sets: linked.length,
    pages: linkedPages,
    posts,
    collection: { skip: collection, update: updated }
  };
}

/** Whether any collection or entry is linked to a version of itself in another language: only then can a section clash. */
export function hasLinkedCollections(state: Pick<ProjectState, 'collections'>): boolean {
  return Object.values(state.collections ?? {}).some(
    (c) =>
      !!c?.settings &&
      (!!translationGroup(c.settings) || Object.values(c.entries ?? {}).some((e) => !!e && typeof e === 'object' && !!translationGroup(e)))
  );
}

/**
 * The site and its pages as the import leaves them before any link: each planned page in the language the plan gives
 * it, new ones listed, and one already here published as updating it would leave it (`updated`) or as it is.
 */
function pagesAfter(
  state: ProjectState,
  pages: readonly PlannedPage[],
  language: string,
  updated: boolean
): { site: ProjectState['site']; pages: Record<string, PageDoc> } {
  const docs: Record<string, PageDoc> = { ...state.pages };
  const order = [...state.site.pageOrder];
  for (const p of pages) {
    const doc = Object.hasOwn(state.pages, p.pageId) ? state.pages[p.pageId] : undefined;
    if (p.existing && doc) {
      if (updated && !doc.draft !== !p.draft) docs[p.pageId] = { ...doc, draft: p.draft } as PageDoc;
      continue;
    }
    const own = p.language ?? doc?.language;
    docs[p.pageId] = {
      ...(doc ?? ({ id: p.pageId, title: p.title, route: p.route } as PageDoc)),
      ...(doc ? {} : { draft: p.draft }),
      ...(own ? { language: own } : {})
    } as PageDoc;
    if (!doc) order.push(p.pageId);
  }
  return { site: { ...state.site, language, pageOrder: order }, pages: docs };
}

/** Pages `docs` with each of `sets` linked: every page of one in its group. */
function withGroups(
  docs: Record<string, PageDoc>,
  sets: ReadonlyArray<{ ids: readonly string[]; group: string }>
): Record<string, PageDoc> {
  if (!sets.length) return docs;
  const out = { ...docs };
  for (const { ids, group } of sets) for (const id of ids) if (out[id]) out[id] = { ...out[id], translationGroup: group };
  return out;
}
