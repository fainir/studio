/**
 * The note a post's review row gives for the pictures its text shows that were not found (#2131), written by the plan
 * (src/main/posts-import/plan.ts) and recognised by the review, which lists those pictures once, by file, with the
 * posts they go in, and so leaves the note off the post's own row (#5953).
 */
export const picturesNotFoundNote = (count: number, place: string) =>
  `${count === 1 ? 'A picture it shows was' : `${count} pictures it shows were`} not found in ${place}, so ${count === 1 ? 'it was' : 'they were'} left out.`;

const NOT_FOUND = /^(?:A picture it shows was|\d+ pictures it shows were) not found in .+, so (?:it was|they were) left out\.$/;

/** Whether a note is that one. */
export const isPicturesNotFoundNote = (note: string) => NOT_FOUND.test(note);

/** The note for a post's featured picture that was not found (#2131): the review lists it with the other pictures. */
export const featuredLeftNote = (ref: string, problem: string) => `Its featured picture (${ref}) was left out: ${problem}.`;

const FEATURED_LEFT = /^Its featured picture \(.+\) was left out: .+\.$/;

/** Whether a note is that one. */
export const isFeaturedLeftNote = (note: string) => FEATURED_LEFT.test(note);

/** WordPress's own post types, which an export of only some of the content leaves out, and one of All content brings. */
const BUILT_IN_TYPES = new Set(['post', 'page']);

/** A WordPress menu's links that went to items of a post type the export has none of (#6203): the type, and how many. */
export interface AbsentType {
  type: string;
  links: number;
}

/** The post types `types` (one per menu link, `undefined` for a link whose type is in the export) name, with their counts. */
export function absentTypes(types: Iterable<string | undefined>): AbsentType[] {
  const byType = new Map<string, number>();
  for (const t of types) if (t) byType.set(t, (byType.get(t) ?? 0) + 1);
  return [...byType].map(([type, links]) => ({ type, links }));
}

const quoted = (types: readonly AbsentType[]) => {
  const q = types.map((t) => `“${t.type}”`);
  return q.length < 3 ? q.join(' and ') : `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`;
};

/**
 * What the review says of menu links left out because the export has no items of their types (#6203). Never a count of
 * the items the site had: only of the links that went to them.
 */
export function absentTypesSaid(types: readonly AbsentType[]): string {
  if (types.length !== 1) return `Menu links to items of ${types.length} post types are left out: this export has none of them.`;
  const [{ type, links }] = types;
  return links === 1
    ? `A menu link goes to a “${type}” item, and this export has none of that type, so it is left out.`
    : `${links.toLocaleString()} menu links go to “${type}” items, and this export has none of that type, so they are left out.`;
}

/** How to get an export that has items of `types`: one of All content, with any custom type of them set to be exported. */
export function absentTypesAdvice(types: readonly AbsentType[]): string {
  const custom = types.filter((t) => !BUILT_IN_TYPES.has(t.type));
  if (!custom.length) return 'An export of only some of the content leaves them out: export All content to bring them.';
  return `WordPress leaves a post type out of its export, even of All content, when the type isn’t set to be exported (in Custom Post Type UI, for one, its Can Export setting under Edit Post Types). To bring them, allow ${quoted(custom)} to be exported, then export All content again and import the new file, or import a backup of the whole site.`;
}

/** The same, for an export that has nothing else to import: what its menus link to, and how to get it. */
export const absentTypesOnly = (types: readonly AbsentType[]): string =>
  `Its menus link to ${quoted(types)} items, and it has none of ${types.length === 1 ? 'that type' : 'those types'}. ${absentTypesAdvice(types)}`;
