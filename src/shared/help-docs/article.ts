/**
 * One Studio Help article read from its Markdown source (#5772). The contract is in `documentation/README.md`: YAML
 * metadata at the top, `## Heading {#section-id}` for each section, standalone `<!-- destination: … -->` markers, and
 * links to other articles as `help:article.id#section-id`. Everything here is pure: it reads text, never files, so a
 * build step, a test or a worker can run it, and nothing in the app's startup imports it.
 */
import { load, CORE_SCHEMA, YAMLException } from 'js-yaml';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { z } from 'zod';
import { isHelpDestination, type HelpDestination } from './destinations';
import { isEditorLocale, type EditorLocale } from '../i18n/locales';
import { externalLink } from '../links';
import { HELP_ARTICLE_ID, HELP_REF_MAX, HELP_SECTION_ID, parseHelpRef } from './ref';

export { HELP_ARTICLE_ID, HELP_SECTION_ID, parseHelpRef };

/** What is wrong with a file, and where: `line` and `column` count from 1 in the file as written. */
export interface HelpProblem {
  file: string;
  line: number;
  column: number;
  message: string;
}

/** A `help:` link: one section of an article, or (`section: null`) the article itself, read from its top. */
export interface HelpReference {
  article: string;
  section: string | null;
  line: number;
  column: number;
}

/**
 * A section: a `##` heading and everything under it until the next one, nested headings, steps, lists and code
 * included. The text before an article's first `##` is its opening section, addressed by the article ID alone, with
 * `id: null` and the article's title as its heading.
 */
export interface HelpSection {
  /** `importing.wordpress#existing-project`, or `importing.wordpress` for the opening. */
  ref: string;
  id: string | null;
  heading: string;
  /** The destinations its markers name, in the order written. */
  destinations: HelpDestination[];
  /** Plain text to search: one line per block, markup and markers left out, code kept. */
  text: string;
  /** Markdown for the reader: the section's source under its heading, markers left out. */
  markdown: string;
  /**
   * The words it sets apart, for search to prefer over its running text: control labels in bold (**Saved versions**)
   * and code (`.wpress`), each once, in the order first written.
   */
  terms: string[];
  references: HelpReference[];
  /** Where its heading is, or for the opening where its first block is. */
  line: number;
}

export interface HelpArticle {
  file: string;
  locale: EditorLocale;
  id: string;
  /** The line its `id` setting is on. */
  idLine: number;
  title: string;
  summary: string;
  /** Other names readers use for the topic, for search. */
  aliases: string[];
  sections: HelpSection[];
}

/** Where a file sits in the corpus: an article in a locale, out of scope and why, or somewhere no file may be. */
export type HelpPath =
  { kind: 'article'; locale: EditorLocale } | { kind: 'skipped'; reason: string } | { kind: 'misplaced'; reason: string };

export const HELP_SUMMARY_MAX = 200;

/**
 * Whether a path in the documentation folder (relative to it, `/`-separated: `en/importing/wordpress.md`) is an
 * article. Templates, drafts and contributor notes stay out: any file or folder whose name starts with `_` or `.`,
 * every `README.md`, anything that isn't Markdown, and files beside the locale folders rather than in one. Markdown in
 * a folder that isn't one of Studio's locales is misplaced, so a typo in a folder name can't hide an article.
 */
export function classifyHelpPath(path: string): HelpPath {
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('_') || p.startsWith('.'))) return { kind: 'skipped', reason: 'a template, draft or hidden file' };
  const name = parts[parts.length - 1];
  if (!name.toLowerCase().endsWith('.md')) return { kind: 'skipped', reason: 'not Markdown' };
  if (name.toLowerCase() === 'readme.md') return { kind: 'skipped', reason: 'contributor notes' };
  if (parts.length < 2) return { kind: 'skipped', reason: 'not in a locale folder' };
  if (!isEditorLocale(parts[0])) return { kind: 'misplaced', reason: `"${parts[0]}" is not one of Studio's locales` };
  return { kind: 'article', locale: parts[0] };
}

const METADATA = z.strictObject({
  id: z
    .string()
    .max(HELP_REF_MAX, `must be at most ${HELP_REF_MAX} characters`)
    .regex(HELP_ARTICLE_ID, 'must be lowercase words joined by hyphens, in dot-separated parts, like importing.wordpress'),
  title: z.string().trim().min(1, 'must not be empty'),
  summary: z.string().trim().min(1, 'must not be empty').max(HELP_SUMMARY_MAX, `must be at most ${HELP_SUMMARY_MAX} characters`),
  aliases: z.array(z.string().trim().min(1, 'must not be empty')).optional(),
  draft: z.literal(false).optional()
});

interface Node {
  type: string;
  value?: string;
  depth?: number;
  url?: string;
  children?: Node[];
  position?: { start: { line: number; column: number; offset?: number }; end: { line: number; column: number; offset?: number } };
}

const MARKER = /^<!--[ \t]*destination:[ \t]*(\S*)[ \t]*-->$/;
/** An explicit ID closing a heading, set off by a space; an escaped or encoded brace is text. */
const HEADING_ID = /(?:^|[ \t])\{#([^{}\s]*)\}$/;
const PROTOCOL = /^([a-z][a-z0-9+.-]*):/i;

export type ParsedHelpArticle = { article: HelpArticle | null; draft: boolean; problems: HelpProblem[] };

/**
 * Reads one article. `file` is its path relative to the documentation folder, which names its locale. Every problem
 * found is returned, and `article` is null when there is one. A draft (`draft: true`) is left out without checking more
 * than that its metadata is YAML.
 */
export function parseHelpArticle(file: string, source: string): ParsedHelpArticle {
  const problems: HelpProblem[] = [];
  const fail = (line: number, column: number, message: string) => problems.push({ file, line, column, message });
  const failed = () => ({ article: null, draft: false, problems: problems.sort((a, b) => a.line - b.line || a.column - b.column) });
  const place = classifyHelpPath(file);
  if (place.kind !== 'article') {
    fail(1, 1, `is not an article: ${place.reason}`);
    return failed();
  }

  const text = (source.charCodeAt(0) === 0xfeff ? source.slice(1) : source).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  if (lines[0].trimEnd() !== '---') {
    fail(1, 1, 'must open with its metadata between --- lines');
    return failed();
  }
  const close = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  if (close < 0) {
    fail(1, 1, 'its metadata is never closed with a --- line');
    return failed();
  }
  const yaml = lines.slice(1, close);
  /**
   * The line a metadata setting is written on (quoted or not), or for an item of a list written one per line the item's
   * own line; the opening `---` when the setting is missing.
   */
  const keyLine = (path: readonly PropertyKey[]) => {
    const [key, index] = path;
    const at = typeof key === 'string' ? yaml.findIndex((l) => /^(["']?)(.*?)\1[ \t]*:/.exec(l)?.[2] === key) : -1;
    if (at < 0) return 1;
    if (typeof index === 'number') {
      let item = -1;
      for (let i = at + 1; i < yaml.length && !/^[^\s#]/.test(yaml[i]); i++)
        if (/^[ \t]*-(?:[ \t]|$)/.test(yaml[i]) && ++item === index) return i + 2;
    }
    return at + 2;
  };

  let raw: unknown;
  try {
    // An empty block reads as no settings, each then reported as missing.
    raw = yaml.some((l) => l.trim()) ? load(yaml.join('\n'), { schema: CORE_SCHEMA, maxAliases: 0 }) : null;
  } catch (error) {
    const mark = error instanceof YAMLException ? error.mark : undefined;
    const reason = error instanceof YAMLException ? error.reason : String(error);
    fail(mark ? mark.line + 2 : 1, mark ? mark.column + 1 : 1, `its metadata is not valid YAML: ${reason}`);
    return failed();
  }
  if (raw && typeof raw === 'object' && (raw as Record<string, unknown>).draft === true) return { article: null, draft: true, problems };
  const input = raw ?? {};
  const meta = METADATA.safeParse(input);
  if (!meta.success) {
    for (const issue of meta.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        for (const key of issue.keys) fail(keyLine([key]), 1, `its metadata has an unknown setting "${key}"`);
        continue;
      }
      const key = issue.path[0];
      const name = key === undefined ? 'its metadata' : `"${issue.path.join('.')}"`;
      const given = typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
      const message =
        key === undefined
          ? 'must be a list of settings'
          : given && !(String(key) in given)
            ? 'is required'
            : key === 'draft'
              ? 'must be true or false'
              : issue.message;
      fail(keyLine(issue.path), 1, `${name} ${message}`);
    }
    return failed();
  }
  const { id, title, summary } = meta.data;
  const aliases = meta.data.aliases ?? [];
  if (new Set(aliases.map((a) => a.toLowerCase())).size !== aliases.length)
    fail(keyLine(['aliases']), 1, '"aliases" lists the same name twice');

  // The body, with its metadata replaced by as many empty lines, so every position the parser gives is the file's own.
  const body = '\n'.repeat(close + 1) + lines.slice(close + 1).join('\n');
  const tree = fromMarkdown(body) as Node;
  const at = (n: Node) => n.position!.start;
  const from = (n: Node) => n.position!.start.offset!;
  const to = (n: Node) => n.position!.end.offset!;
  const report = (n: Node, message: string) => fail(at(n).line, at(n).column, message);

  /** A heading's explicit ID as written, and its visible text without it. */
  const headingParts = (n: Node): { id: string | undefined; text: string } => {
    const kids = n.children ?? [];
    const last = kids[kids.length - 1];
    const written = last?.type === 'text' ? body.slice(from(last), to(last)).trimEnd() : '';
    const match = HEADING_ID.exec(written);
    // An ID with nothing before it in its text counts only when it is the heading's whole text (`## {#x}`), so one glued
    // to bold or code (`## **Install**{#x}`) is no ID.
    if (match && match.index === 0 && !/^\s/.test(match[0]) && kids.length > 1)
      return { id: undefined, text: inline(kids).replace(/\s+/g, ' ').trim() };
    if (!match) return { id: undefined, text: inline(kids).replace(/\s+/g, ' ').trim() };
    const rest = String(last.value).replace(/\s*\{#[^{}\s]*\}\s*$/, '');
    return { id: match[1], text: (inline(kids.slice(0, -1)) + rest).replace(/\s+/g, ' ').trim() };
  };

  /** Checks a block and everything in it against the Markdown a Help article may use, collecting its links. */
  const check = (n: Node, top: boolean, references: HelpReference[]) => {
    if (n.type === 'heading') {
      if (n.depth === 1) report(n, 'uses a # heading: the title belongs in the metadata, and sections start at ##');
      else if (!(top && n.depth === 2) && headingParts(n).id !== undefined)
        report(n, 'gives an ID to a heading that does not start a section: only ## headings outside lists and quotes do');
    } else if (n.type === 'html') {
      const value = String(n.value).trim();
      if (MARKER.test(value) || /^<!--[ \t]*destination\b/.test(value))
        report(n, "puts a destination marker away from its section's heading: it must come straight after it");
      else report(n, 'uses HTML, which Help articles leave out');
    } else if (n.type === 'image' || n.type === 'imageReference') {
      report(n, 'uses an image, which Help articles do not support yet');
    } else if (n.type === 'definition' || n.type === 'linkReference') {
      report(n, 'uses a reference-style link: write the address in the link itself, [text](help:article.id#section-id)');
    } else if (n.type === 'link') {
      const url = String(n.url);
      if (PROTOCOL.exec(url)?.[1].toLowerCase() === 'help') {
        const ref = parseHelpRef(url.slice('help:'.length));
        if (ref) references.push({ ...ref, line: at(n).line, column: at(n).column });
        else report(n, `links to "${url}", which is not a reference like help:importing.wordpress#existing-project`);
      } else {
        const external = externalLink(url);
        if (!external || external.kind === 'phone' || (external.kind === 'web' && !external.href.startsWith('https:')))
          report(n, `links to "${url}": link to another article with help:article.id#section-id, or to a web page with https:`);
      }
    }
    for (const child of n.children ?? []) check(child, false, references);
  };

  const blocks = tree.children ?? [];
  // A section runs from its heading (or the file's start, for the opening) to the next top-level ## heading. Only an
  // ATX heading starts one: an underlined (setext) ## is reported, not followed.
  const starts = blocks.flatMap((n, i) => (n.type === 'heading' && n.depth === 2 ? [i] : []));
  const spans = [
    {
      heading: null as Node | null,
      nodes: blocks.slice(0, starts[0] ?? blocks.length),
      end: starts.length ? from(blocks[starts[0]]) : body.length
    }
  ];
  starts.forEach((s, k) => {
    const next = starts[k + 1];
    spans.push({
      heading: blocks[s],
      nodes: blocks.slice(s + 1, next ?? blocks.length),
      end: next === undefined ? body.length : from(blocks[next])
    });
  });

  const sections: HelpSection[] = [];
  const ids = new Map<string, number>();
  for (const span of spans) {
    const references: HelpReference[] = [];
    let sectionId: string | null = null;
    let heading = title;
    let usable = true;
    if (span.heading) {
      const n = span.heading;
      const written = body.slice(from(n), to(n)).trimEnd();
      const parts = headingParts(n);
      heading = parts.text;
      for (const kid of n.children ?? []) check(kid, false, references);
      // The reader shows a section's heading as plain text, so a link there would be lost.
      if (hasLink(n)) report(n, `section "${heading}" has a link in its heading: put the link in the text under it`);
      if (!/^##(?:[ \t]|$)/.test(body.slice(from(n), from(n) + 3)))
        report(n, `section "${heading}" is underlined: write it as ## ${heading} {#section-id}`);
      else if (written.endsWith('#')) report(n, `section "${heading}" ends with closing #s: end it with its ID, {#section-id}, instead`);
      else if (parts.id === undefined) report(n, `section "${heading}" needs an ID, like ## ${heading} {#${slug(heading)}}`);
      else if (!HELP_SECTION_ID.test(parts.id))
        report(n, `section ID "${parts.id}" must be lowercase words joined by hyphens, like existing-project`);
      else if (parseHelpRef(`${id}#${parts.id}`) === null)
        report(n, `section ID "${parts.id}" is too long: with the article's ID it must be at most ${HELP_REF_MAX - 1} characters`);
      else if (!heading) report(n, `section "${parts.id}" has an ID but no heading text`);
      else if (ids.has(parts.id)) report(n, `section ID "${parts.id}" is already used on line ${ids.get(parts.id)}`);
      else sectionId = parts.id;
      if (sectionId === null) usable = false;
      else ids.set(sectionId, at(n).line);
    }

    // Markers come first, straight under the heading (or at the top of the opening), and leave the reader's text.
    const destinations: HelpDestination[] = [];
    let lead = 0;
    for (; lead < span.nodes.length; lead++) {
      const n = span.nodes[lead];
      const marker = n.type === 'html' ? MARKER.exec(String(n.value).trim()) : null;
      if (!marker) break;
      const name = marker[1];
      if (!isHelpDestination(name)) report(n, `names the destination "${name}", which Studio does not have`);
      else if (destinations.includes(name)) report(n, `names the destination "${name}" twice in one section`);
      else destinations.push(name);
    }
    const content = span.nodes.slice(lead);
    for (const n of content) check(n, true, references);
    const searchText = content.flatMap(plainBlocks).filter(Boolean).join('\n');
    const startAt = lead ? to(span.nodes[lead - 1]) : span.heading ? to(span.heading) : 0;
    const markdown = withoutTrailingBlankLines(body.slice(startAt, span.end).replace(/^(?:[ \t]*\n)+/, ''));

    if (!searchText) {
      if (span.heading) report(span.heading, `section "${heading}" has no text under its heading`);
      else if (lead)
        report(span.nodes[0], 'puts a destination marker before any text: move it under the heading of the section it belongs to');
      continue;
    }
    if (!usable) continue;
    sections.push({
      ref: sectionId === null ? id : `${id}#${sectionId}`,
      id: sectionId,
      heading,
      destinations,
      text: searchText,
      markdown,
      terms: [...new Set(content.flatMap(setApart).filter(Boolean))],
      references,
      line: span.heading ? at(span.heading).line : at(content[0]).line
    });
  }
  if (!problems.length && !sections.length) fail(close + 2, 1, 'has no text after its metadata');

  return problems.length
    ? failed()
    : { article: { file, locale: place.locale, id, idLine: keyLine(['id']), title, summary, aliases, sections }, draft: false, problems };
}

/** A heading's words as a suggested ID. */
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section-id';

/**
 * Text without the blank lines closing it, in one pass from the end. Spaces ending the last line with words on it stay:
 * they may be part of a code example.
 */
function withoutTrailingBlankLines(text: string): string {
  let cut = text.length;
  for (let i = text.length - 1; i >= 0; i--) {
    const c = text[i];
    if (c === '\n') cut = i;
    else if (c !== ' ' && c !== '\t') break;
  }
  return text.slice(0, cut);
}

const hasLink = (n: Node): boolean => n.type === 'link' || (n.children ?? []).some(hasLink);

/** The plain text of inline content, its parts run together as they read. */
function inline(nodes: Node[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text' || n.type === 'inlineCode') out += n.value;
    else if (n.type === 'break') out += ' ';
    else if (n.children) out += inline(n.children);
  }
  return out;
}

/** The bold and code text under a block, each as it reads: the labels and file names an article names. */
function setApart(n: Node): string[] {
  // A bold label as a whole, and any code inside it on its own: **the `ID` field** names `ID` too.
  if (n.type === 'strong')
    return [
      inline(n.children ?? [])
        .replace(/\s+/g, ' ')
        .trim(),
      ...(n.children ?? []).flatMap(setApart)
    ];
  if (n.type === 'inlineCode') return [String(n.value).replace(/\s+/g, ' ').trim()];
  return (n.children ?? []).flatMap(setApart);
}

/** A block's plain text, one entry per paragraph, heading or code block, however deep in lists and quotes. */
function plainBlocks(n: Node): string[] {
  if (n.type === 'paragraph' || n.type === 'heading')
    return [
      inline(n.children ?? [])
        .replace(/\s+/g, ' ')
        .trim()
    ];
  if (n.type === 'code') return [String(n.value).replace(/\s+/g, ' ').trim()];
  if (n.type === 'html' || n.type === 'thematicBreak') return [];
  return (n.children ?? []).flatMap(plainBlocks);
}
