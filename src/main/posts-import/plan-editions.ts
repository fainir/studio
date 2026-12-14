/**
 * The collections of their own a WordPress import gives the posts a translation plugin (Polylang) files under another
 * language than their collection's (#6313): one for each language, linked to the posts' collection as its version in
 * that language, so each post keeps its language and the way it is written, and the versions of each post are linked as
 * translations of each other. A version of the collection already in that language (an earlier import's, or the
 * author's) takes that language's posts instead of a new one.
 */
import {
  collectionLanguage,
  collectionTranslationMembers,
  entryTranslationMembers,
  languageKey,
  translationGroup
} from '@shared/languages';
import {
  archiveRouteOwner,
  findEntry,
  isCollectionId,
  pagesPrefix,
  postImportTargetProblem,
  underArchiveFolder,
  type RouteOwner
} from '@shared/collections';
import { validateRoute } from '@shared/routes';
import { languageName } from '@shared/translation-copy';
import type { CollectionDoc, CollectionTaxonomy, ProjectState } from '@shared/types';
import type { SourcePost } from './source';
import type { PlannedPost } from './plan';

/** As many collections as a project can have (the engine's limit), and as deep as a collection's address can be. */
const MAX_COLLECTIONS = 20;
const MAX_PREFIX_DEPTH = 3;
const NAME_MAX = 80;

/** One language's collection, which that language's posts go to. */
export interface PlannedEdition {
  /** Its ID: a collection the project has (a version of the posts' collection in that language), or one the import makes. */
  id: string;
  name: string;
  /** The address its entries' addresses start with (`/fr/blog/`). */
  route: string;
  /** Its language: the plugin's code for it (`fr-FR`), or the one the collection already here is in. */
  language: string;
  /** The import makes it, linked to the posts' collection as its version in that language. */
  create: boolean;
  /** How many of the import's new posts are in its language. */
  posts: number;
  /**
   * One already here: its groupings and fields as they are, which the terms and fields its posts bring are added to.
   */
  own?: { taxonomies: Record<string, CollectionTaxonomy>; fields: Record<string, unknown> };
}

/** What the review offers of the posts' languages, and what Import makes of it. */
export interface PlannedEditions {
  /**
   * Each language's collection the new posts can go to, in the order its first post is met; then each version of the
   * collection already here that holds posts of an earlier import alone (`posts` 0), which updating them may bring
   * terms and fields to.
   */
  editions: PlannedEdition[];
  /**
   * Whether the new posts go to them, and each set of posts is linked as translations: the author may keep every new
   * post in the collection imported into.
   */
  chosen: boolean;
  /** The language the collection imported into is in, as the editions were worked out against. */
  language: string;
  /**
   * The groupings of the collection imported into once the import is done: a new edition takes them with only the terms
   * its posts are filed under.
   */
  taxonomies: Record<string, CollectionTaxonomy>;
  /** The links that make each set's posts translations of each other: entry `entryId` joins `to`'s translations. */
  links: Array<{ collectionId: string; entryId: string; to: string }>;
  /** How many sets of posts are linked. */
  sets: number;
}

/**
 * A language as it is written: its language and script, so a region doesn't count (an `en-US` post in an `en`
 * collection is in English) but a script does (Traditional Chinese isn't Simplified).
 */
export function writtenIn(code: string): string {
  try {
    const l = new Intl.Locale(languageKey(code)).maximize();
    return `${l.language}-${l.script ?? ''}`;
  } catch {
    return languageKey(code).split('-')[0];
  }
}

/** A language's own subtag (`fr` of `fr-FR`), lowercased: what its collection's address starts with. */
function baseOf(code: string): string {
  try {
    return new Intl.Locale(languageKey(code)).language.toLowerCase();
  } catch {
    return languageKey(code).split('-')[0];
  }
}

/**
 * The collection each language's posts go to, of `posts` (those `here` says are in the project already stay where they
 * are), imported into collection `into` (`settings` once it is here) on a site in language `site` once the import is
 * done. `free` says whether a new collection may have an address. Undefined when every post is in the collection's
 * language, or has none. `of` gives each post that goes to one its edition, by key.
 */
export function planEditions(
  state: ProjectState,
  posts: readonly SourcePost[],
  into: { id: string; name: string; route: string; settings?: CollectionDoc; site: string; folders: readonly string[] },
  here: (key: string) => boolean,
  free: (route: string) => boolean
): { editions: PlannedEdition[]; language: string; of: Map<string, number> } | undefined {
  const after = { site: { ...state.site, language: into.site }, pages: state.pages };
  const language = collectionLanguage(after, into.settings ?? { route: into.route });
  const own = writtenIn(language);
  const groups: Array<{ key: string; language: string; keys: string[] }> = [];
  for (const p of posts) {
    if (!p.language || here(p.key)) continue;
    const key = writtenIn(p.language);
    if (key === own) continue;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, language: p.language, keys: [] }));
    g.keys.push(p.key);
  }
  if (!groups.length) return undefined;
  const group = into.settings && translationGroup(into.settings);
  const versions = group ? collectionTranslationMembers(state, group).filter((c) => c.settings.id !== into.id) : [];
  // Two languages sharing their own subtag (Traditional and Simplified Chinese) are told apart by their whole code.
  const bases = [language, ...groups.map((g) => g.language)].map(baseOf);
  const shared = (code: string) => bases.filter((b) => b === baseOf(code)).length > 1;
  const ids = new Set([...Object.keys(state.collections), into.id]);
  const routes = new Set<string>();
  let room = MAX_COLLECTIONS - Object.keys(state.collections).length - (Object.hasOwn(state.collections, into.id) ? 0 : 1);
  const editions: PlannedEdition[] = [];
  const of = new Map<string, number>();
  for (const g of groups) {
    let edition: PlannedEdition | undefined;
    const version = versions.find((c) => writtenIn(collectionLanguage(after, c.settings)) === g.key);
    if (version) {
      // The collection's version in that language takes them, as long as posts can go into it.
      const prefix = pagesPrefix(version);
      if (prefix === undefined || postImportTargetProblem(state, version.settings.id)) continue;
      edition = {
        id: version.settings.id,
        name: version.settings.name,
        route: prefix,
        language: collectionLanguage(after, version.settings),
        create: false,
        posts: g.keys.length,
        own: {
          taxonomies: structuredClone(version.settings.taxonomies ?? {}),
          fields: structuredClone(version.settings.fields ?? {}) as Record<string, unknown>
        }
      };
    } else {
      if (room <= 0) continue;
      const prefix = shared(g.language) ? languageKey(g.language) : baseOf(g.language);
      const stem = `${into.id.slice(0, 50)}-${prefix.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`.slice(0, 57).replace(/-+$/, '');
      let id = stem;
      for (let n = 2; (ids.has(id) || !isCollectionId(id)) && n < 1000; n++) id = `${stem}-${n}`;
      if (ids.has(id) || !isCollectionId(id)) continue;
      const route = editionRoute(prefix, into.route, (r) => !routes.has(r.toLowerCase()) && free(r));
      if (!route) continue;
      room--;
      ids.add(id);
      routes.add(route.toLowerCase());
      const label = languageName(shared(g.language) ? g.language : baseOf(g.language));
      edition = {
        id,
        name: `${into.name.slice(0, NAME_MAX - label.length - 3).trim()} (${label})`,
        route,
        language: g.language,
        create: true,
        posts: g.keys.length
      };
    }
    for (const k of g.keys) of.set(k, editions.length);
    editions.push(edition);
  }
  return editions.length ? { editions, language, of } : undefined;
}

/**
 * The address of a language's collection: the collection's own under the language's (`/fr/blog/`), else numbered beside
 * it (`/fr/blog-2/`), as deep as a collection's can be. Null when none is free.
 */
function editionRoute(prefix: string, route: string, free: (route: string) => boolean): string | null {
  const stem = route.slice(0, -1);
  for (let n = 1; n <= 20; n++) {
    const r = `/${prefix}${n === 1 ? route : `${stem}-${n}/`}`;
    if (route === '/' || validateRoute(r) || r.slice(1, -1).split('/').length > MAX_PREFIX_DEPTH) return null;
    if (free(r)) return r;
  }
  return null;
}

/**
 * Whether a new collection of the import may be at `route`: nothing here holds it, nor any address under its archive
 * folders (`folders`), and it isn't in another collection's archive folders, the one imported into (at `into`) among them.
 */
export function editionRouteFree(
  state: ProjectState,
  route: string,
  owners: readonly RouteOwner[],
  into: string,
  folders: readonly string[]
): boolean {
  const k = route.toLowerCase();
  return (
    !owners.some((o) => o.route.toLowerCase() === k || underArchiveFolder(route, o.route, folders)) &&
    !archiveRouteOwner(state, route) &&
    !underArchiveFolder(into, route, folders)
  );
}

/**
 * The links that make the posts of each of the plugin's sets of versions translations of each other (#6313), once each
 * post has its entry and collection (`primary` when it names none): only while no two of a set would be in one
 * language (`languageOf` a collection), and none is a translation of another post already. A set left unlinked says why
 * in each of its posts' notes. A set whose posts were all imported before is left as it is.
 */
export function planEditionLinks(
  state: ProjectState,
  source: readonly SourcePost[],
  posts: readonly PlannedPost[],
  primary: string,
  languageOf: (collectionId: string) => string
): { links: PlannedEditions['links']; sets: number } {
  const setOf = new Map(source.flatMap((p) => (p.translationSet ? [[p.key, p.translationSet] as const] : [])));
  const bySet = new Map<string, PlannedPost[]>();
  for (const p of posts) {
    const set = setOf.get(p.key);
    if (!set) continue;
    const members = bySet.get(set) ?? [];
    if (!members.some((m) => m.entryId === p.entryId)) members.push(p);
    bySet.set(set, members);
  }
  // An entry's set of versions, while another entry shares it: a key left on one entry alone is none.
  const linkedGroup = (entryId: string) => {
    const e = findEntry(state, entryId)?.entry;
    const g = e && translationGroup(e);
    return g && entryTranslationMembers(state, g).length > 1 ? g : undefined;
  };
  const links: PlannedEditions['links'] = [];
  const claimed = new Set<string>();
  const used = new Set<string>();
  let sets = 0;
  for (const members of bySet.values()) {
    if (members.length < 2 || members.every((m) => m.existing)) continue;
    const ids = members.map((m) => m.entryId);
    const leftUnlinked = (why: string) => {
      for (const m of members) {
        const others = members.filter((o) => o !== m).map((o) => `“${o.title}”`);
        m.notes.push(
          `Polylang has it as a translation of ${others.join(', ')}, but they aren’t linked as translations here: ${why}. Link them in the post’s settings once that is sorted out.`
        );
      }
    };
    const groups = [...new Set(members.flatMap((m) => (m.existing ? [linkedGroup(m.entryId)] : [])))].filter((g): g is string => !!g);
    if (groups.length > 1 || groups.some((g) => claimed.has(g)) || ids.some((id) => used.has(id))) {
      leftUnlinked('some of them are already translations of other posts');
      continue;
    }
    const group = groups[0];
    const joined = group ? entryTranslationMembers(state, group) : [];
    const isJoined = (id: string) => joined.some((j) => j.entry.id === id);
    if (group && ids.every(isJoined)) {
      claimed.add(group);
      continue;
    }
    // No two versions in one language: those it joins, then the import's.
    const seen = new Map<string, string>();
    let clash = '';
    const all = [
      ...joined.map((j) => ({ id: j.entry.id, title: j.entry.title, language: languageOf(j.collection.settings.id) })),
      ...members
        .filter((m) => !isJoined(m.entryId))
        .map((m) => ({ id: m.entryId, title: m.title, language: languageOf(m.collectionId ?? primary) }))
    ];
    for (const m of all) {
      const first = seen.get(languageKey(m.language));
      if (first !== undefined) {
        clash = `“${first}” and “${m.title}” would both be in ${named(m.language)}`;
        break;
      }
      seen.set(languageKey(m.language), m.title);
    }
    if (clash) {
      leftUnlinked(clash);
      continue;
    }
    // Joined to a post already here when there is one, so linking changes no post here but by adding to its versions.
    const anchor = group ? ids.find(isJoined)! : (members.find((m) => m.existing)?.entryId ?? ids[0]);
    for (const m of members)
      if (m.entryId !== anchor && !m.existing && !isJoined(m.entryId))
        links.push({ collectionId: m.collectionId ?? primary, entryId: m.entryId, to: anchor });
    if (group) claimed.add(group);
    for (const id of ids) used.add(id);
    sets++;
  }
  return { links, sets };
}

/** A language as the notes name it: by its name (“French (France)”), or its code where the system has none. */
function named(code: string): string {
  const name = languageName(code);
  return name === code ? `“${code}”` : name;
}
