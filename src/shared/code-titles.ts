/**
 * What a code component's source shows as a page's title, its H1 (#6420), read from the markup alone and never run.
 * A theme writes a heading's level as a property (`<svelte:element this={headingLevel}>`, or a branch per level,
 * `{#if headingLevel === 'h1'}<h1>`), and its words as one property or several (a sentence in three lines, a title with
 * a word marked after it). A heading whose level the source works out some other way is not read as one.
 */
import type { ComponentDefinition } from './types';
import { closeOf, markupTags } from './code-text';

/** One heading of the source that can be an H1. */
export interface CodeTitle {
  /** The property that makes it an H1 while it holds `h1`; none for one that always is. */
  level?: string;
  /** The properties whose words it shows, in order. */
  props: string[];
  /** It shows the title of an item of a list (`{item.title}`). */
  item: boolean;
}

export interface CodeTitles {
  titles: CodeTitle[];
  /** The items' titles take the section's own level while its heading is empty: the first one then leads. */
  lead?: { level: string; heading: string };
}

type Source = Pick<ComponentDefinition, 'kind' | 'source' | 'properties'>;

/** `{#if headingLevel === 'h1'}` or its `{:else if …}`, just before the tag written for that level. */
const H1_BRANCH = /\{(?:#if|:else if)\s+([\w$]+)\s*===\s*(['"])h1\2\s*\}\s*$/;
/** A level one below a section's own, or the same while it has no heading, as catalogue themes work it out for items. */
const BELOW_HEADING = /\.exec\(([\w$]+)\)\?\.\[1\] \?\? \d\) \+ \(has\(([\w$]+)\) \? 1 : 0\)/;
/** The same, written as a choice: `has(heading) ? … : headingLevel`. */
const OR_OWN_LEVEL = /\$derived\(has\(([\w$]+)\) \? [^;\n]* : ([\w$]+)\);/;

function readTitles(def: Source): CodeTitles {
  const source = def.source ?? '';
  const own = (name: string, ...types: string[]) =>
    Object.hasOwn(def.properties, name) && types.includes(def.properties[name].type) ? name : undefined;
  const titles: CodeTitle[] = [];
  const tags = markupTags(source, true);
  tags.forEach((tag, i) => {
    let level: string | undefined;
    if (tag.name === 'svelte:element') {
      level = own(/\sthis=\{\s*([\w$]+)\s*\}/.exec(tag.text)?.[1] ?? '', 'enum', 'string');
      if (!level) return;
    } else if (tag.name === 'h1') level = own(H1_BRANCH.exec(source.slice(0, tag.at))?.[1] ?? '', 'enum', 'string');
    else return;
    const close = closeOf(tags, i);
    if (close === undefined) return;
    // The words an element marks as a property's, and the ones it only shows: an attribute's value is neither.
    const shown = /so_text\?\.\(\s*(['"])([\w$]+)\1\s*\)|(?<!=)\{\s*([\w$]+)\s*\}/g;
    const props = [...source.slice(tag.at, close).matchAll(shown)].flatMap((m) => own(m[2] ?? m[3], 'string', 'richtext') ?? []);
    const item = /(?<!=)\{\s*[\w$]+\.title\s*\}/.test(source.slice(tag.end, close));
    if (props.length || item) titles.push({ ...(level ? { level } : {}), props: [...new Set(props)], item });
  });
  for (const line of source.split('\n')) {
    // A level kept from going above h2 never leads.
    if (line.includes('Math.max(')) continue;
    const below = BELOW_HEADING.exec(line);
    const choice = below ? null : OR_OWN_LEVEL.exec(line);
    const level = own(below?.[1] ?? choice?.[2] ?? '', 'enum', 'string');
    const heading = own(below?.[2] ?? choice?.[1] ?? '', 'string', 'richtext');
    if (level && heading) return { titles, lead: { level, heading } };
  }
  return { titles };
}

const read = new WeakMap<Source, CodeTitles>();

/** The H1s a code component's source can show. Read once per definition. */
export function codeTitles(def: Source): CodeTitles {
  let found = read.get(def);
  if (!found) read.set(def, (found = def.kind === 'code' ? readTitles(def) : { titles: [] }));
  return found;
}
