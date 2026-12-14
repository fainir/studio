/**
 * The parts of a collection's layout that are not the same on every entry (#5922): those showing something of each
 * entry (its title, its excerpt, its featured image), and those shown only on some entries. Everything else in the
 * layout is fixed: the same on every entry. Read for the Inspector's map of the layout, and for how far a rule reaches.
 */
import type { Collection, EntryDoc, GraphNode, ProjectState } from '@shared/types';
import { isEntryBinding } from '@shared/types';
import { entryFieldLabel, entryFieldPresent, entryFieldValue } from '@shared/entry-fields';
import { withArticle } from '@shared/collections';
import { pluralNoun, entryNounLower } from '@shared/content';
import { nodeLabel } from '@shared/insert-at';
import { childLists, getTree } from '@engine/tree';
import { loopMembers } from '@engine/collection-sources';
import { entryNeighbours } from '@generator/entry-template';
import { readEntryRule, type EntryRule } from './entry-conditions';

export interface LayoutPart {
  nodeId: string;
  /** Its name in Layers. */
  label: string;
  /** The entry's fields it shows (`key` as bound, `label` its name: "Title", "Featured image"), in the order its places come. */
  fields: Array<{ key: string; label: string }>;
  /** When it shows only on some entries: its own rule, or 'other' for a condition set by hand. */
  rule: EntryRule | 'other' | null;
  /** Every rule it shows under: its own and those of the parts it is inside, outermost first. */
  rules: Array<EntryRule | 'other'>;
}

type Rules = ReadonlyArray<EntryRule | 'other'>;

/** The entry fields a node shows, as bindings anywhere in its own values (its text, link, image, a section's props). */
function boundFields(node: GraphNode): string[] {
  const r = node as unknown as Record<string, unknown>;
  // What it shows on the page: its text, label, picture and link. An accessible name read from the entry is said to
  // screen readers, not shown, and a landmark's ("Previous and next") is the same on every entry in all but name.
  const values: unknown[] = [r.text, r.label, r.image, r.link];
  if (node.kind === 'instance') values.push(...Object.values(node.props ?? {}));
  const out: string[] = [];
  for (const v of values) if (isEntryBinding(v) && !out.includes(v.$entry)) out.push(v.$entry);
  return out;
}

/** How an entry's fields are read, with the entries before and after it (a rule on the previous post reads them). */
export function entryContext(state: ProjectState, collection: Collection, entry: EntryDoc) {
  const id = Object.keys(state.collections).find((k) => state.collections[k] === collection) ?? '';
  return { state, collection, entry, neighbours: id ? entryNeighbours(state, id, entry.id) : {} };
}

function collectionOf(state: ProjectState, id: string): Collection | undefined {
  return Object.hasOwn(state.collections, id) ? state.collections[id] : undefined;
}

function treeOf(state: ProjectState, collectionId: string) {
  try {
    return getTree(state, { kind: 'template', id: collectionId });
  } catch {
    return null;
  }
}

/** The parts of a collection's layout that show something of each entry, or show only on some, in Layers order. */
export function layoutParts(state: ProjectState, collectionId: string): LayoutPart[] {
  const collection = collectionOf(state, collectionId);
  if (!collection?.settings.template) return [];
  const owner = { kind: 'template' as const, id: collectionId };
  const tree = treeOf(state, collectionId);
  if (!tree) return [];
  // What a collection loop repeats reads its own rows, not the page's entry.
  const looped = loopMembers(tree);
  const parts: LayoutPart[] = [];
  const visit = (id: string, above: Rules) => {
    const node = Object.hasOwn(tree.nodes, id) ? tree.nodes[id] : undefined;
    if (!node || looped.has(id)) return;
    const fields = boundFields(node);
    const rule = readEntryRule(node, '$entry');
    const rules = rule ? [...above, rule] : [...above];
    if (fields.length || rule)
      parts.push({
        nodeId: id,
        label: nodeLabel(state, owner, id),
        fields: fields.map((key) => ({ key, label: entryFieldLabel(collection, key) })),
        rule,
        rules
      });
    for (const list of childLists(node)) for (const child of list.ids) visit(child, rules);
  };
  for (const id of tree.rootIds) visit(id, []);
  return parts;
}

/** The rules a part of a layout shows under: its own and its ancestors', outermost first (none for a part not found). */
export function partRules(state: ProjectState, collectionId: string, nodeId: string): Array<EntryRule | 'other'> {
  const tree = treeOf(state, collectionId);
  if (!tree) return [];
  const parent = new Map<string, string>();
  for (const [id, node] of Object.entries(tree.nodes)) for (const list of childLists(node)) for (const c of list.ids) parent.set(c, id);
  const out: Array<EntryRule | 'other'> = [];
  for (let id: string | undefined = nodeId; id; id = parent.get(id)) {
    const node = Object.hasOwn(tree.nodes, id) ? tree.nodes[id] : undefined;
    const rule = node ? readEntryRule(node, '$entry') : null;
    if (rule) out.unshift(rule);
  }
  return out;
}

/** Whether an entry matches one rule; null for a condition set by hand, which is not read here. */
export function ruleHolds(state: ProjectState, collection: Collection, entry: EntryDoc, rule: EntryRule | 'other' | null): boolean | null {
  if (!rule) return true;
  if (rule === 'other') return null;
  const ctx = entryContext(state, collection, entry);
  const value = entryFieldValue(ctx, rule.field, 'raw');
  switch (rule.test) {
    case 'set':
      return entryFieldPresent(ctx, rule.field, value);
    case 'unset':
      return !entryFieldPresent(ctx, rule.field, value);
    case 'eq':
      return value === rule.value;
    case 'ne':
      return value !== rule.value;
  }
}

/**
 * Whether an entry shows a part under all of `rules`: false with the first rule it fails, true when it passes them all,
 * null when that cannot be told here (a condition set by hand).
 */
export function partShown(
  state: ProjectState,
  collection: Collection,
  entry: EntryDoc,
  rules: Rules
): { shown: true } | { shown: false; failed: EntryRule } | null {
  let unknown = false;
  for (const rule of rules) {
    const held = ruleHolds(state, collection, entry, rule);
    if (held === false) return { shown: false, failed: rule as EntryRule };
    if (held === null) unknown = true;
  }
  return unknown ? null : { shown: true };
}

/**
 * How many of a collection's entries (drafts too, as the scope notice counts them) show a part under `rules`, of how
 * many; null when a condition set by hand means it cannot be counted.
 */
export function partReach(state: ProjectState, collectionId: string, rules: Rules): { shown: number; of: number } | null {
  const collection = collectionOf(state, collectionId);
  if (!collection) return null;
  if (rules.includes('other')) return null;
  const entries = Object.values(collection.entries);
  return { shown: entries.filter((e) => partShown(state, collection, e, rules)?.shown).length, of: entries.length };
}

/** A field's name in a sentence: lower case, and as said after "with" or "without" (below). */
function fieldName(collection: Collection, field: string): string {
  return entryFieldLabel(collection, field).toLowerCase();
}

/** Whether a field's name is a plural ("categories", "tags"), and so takes "are" and no article. */
function pluralName(name: string): boolean {
  return /[^s]s$/.test(name) && !/(us|is)$/.test(name);
}

/** "is" or "are", for a field's name. */
export function isAre(name: string): string {
  return pluralName(name) ? 'are' : 'is';
}

/**
 * When a part shows, in words ("On posts with an excerpt", "On posts whose category is not News"): the same words the
 * Inspector's Show choice and the layout's map use. `value` is how a compared value reads.
 */
export function ruleWords(collection: Collection, rule: EntryRule | 'other' | null, value?: string): string {
  const posts = pluralNoun(entryNounLower(collection));
  if (!rule) return `On every ${entryNounLower(collection)}`;
  if (rule === 'other') return `On some ${posts}, under a condition set by hand`;
  const name = fieldName(collection, rule.field);
  switch (rule.test) {
    case 'set':
      return `On ${posts} with ${withField(name)}`;
    case 'unset':
      return `On ${posts} without ${withField(name)}`;
    case 'eq':
      return `On ${posts} whose ${name} ${isAre(name)} ${value ?? valueWords(rule.value)}`;
    case 'ne':
      return `On ${posts} whose ${name} ${isAre(name)} not ${value ?? valueWords(rule.value)}`;
  }
}

/** Why an entry does not show a part, from the rule it fails: "it has no excerpt", "its category is not News". */
export function hiddenBecause(collection: Collection, rule: EntryRule, value?: string): string {
  const name = fieldName(collection, rule.field);
  const v = value ?? valueWords(rule.value);
  switch (rule.test) {
    case 'set':
      return `it has no ${name}`;
    case 'unset':
      return `it has ${withField(name)}`;
    case 'eq':
      return `its ${name} ${isAre(name)} not ${v}`;
    case 'ne':
      return `its ${name} ${isAre(name)} ${v}`;
  }
}

/** A compared value as it reads in a sentence: words in quotes, a yes or no, a number as it is. */
function valueWords(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `“${value}”`;
  if (Array.isArray(value)) return value.map(valueWords).join(', ');
  return 'the value chosen';
}

/** Names said with no article: "with text", not "with a text". */
const UNCOUNTED = new Set(['text', 'content', 'body', 'information', 'news', 'audio', 'video', 'music']);

/** A field's name after "with" or "without": "an excerpt", "a featured image", but "categories", "text" bare. */
export function withField(name: string): string {
  return pluralName(name) || UNCOUNTED.has(name) ? name : withArticle(name);
}

/**
 * What a selected part of a collection's layout shows of each entry, for its name in the Inspector and on the canvas,
 * so a field that comes from the entry is told from a fixed part of the design (#5922): `full` ("each post’s title"),
 * and `short` ("from post") where room is scarce. `fixed` for a part of the layout itself that shows nothing of the
 * entry; null for anything else (another owner, or inside a component placed in the layout).
 */
export function partSource(
  state: ProjectState,
  ref: { owner: { kind: string; id: string }; instancePath: readonly string[]; nodeId: string }
): { full: string; short: string } | 'fixed' | null {
  if (ref.owner.kind !== 'template' || ref.instancePath.length) return null;
  const collection = collectionOf(state, ref.owner.id);
  const tree = collection ? treeOf(state, ref.owner.id) : null;
  if (!collection || !tree) return null;
  const node = Object.hasOwn(tree.nodes, ref.nodeId) ? tree.nodes[ref.nodeId] : undefined;
  if (!node) return null;
  const fields = boundFields(node);
  // Only a part with content of its own is fixed: a container is the same on every entry in its shape alone.
  if (!fields.length) return ['text', 'image', 'link', 'icon', 'divider'].includes(node.kind) ? 'fixed' : null;
  const noun = entryNounLower(collection);
  return { full: `each ${noun}’s ${fields.map((f) => fieldName(collection, f)).join(' and ')}`, short: `from ${noun}` };
}
