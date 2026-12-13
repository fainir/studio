/**
 * The reference Markdown (tests/import-corpus/reference/) as Contentful Rich Text, for the Contentful seed
 * (contentful-seed.ts, #5597). It reads the Markdown as the Strapi seed does (strapi-blocks.ts) and adds what Contentful
 * holds and Blocks don't: tables, their cells read for emphasis, code and links. A code block is a paragraph in code type, as Contentful has no code block, and a video
 * or the map is a link to it, as Contentful has no embed.
 */
import { inline, toBlocks, type Block, type Inline, type List, type Media } from './strapi-blocks';

const link = (linkType: 'Asset', id: string) => ({ sys: { type: 'Link', linkType, id } });

type Node = { nodeType: string; data: Record<string, unknown>; content?: Node[]; value?: string; marks?: { type: string }[] };
const node = (nodeType: string, content: Node[] = [], data: Record<string, unknown> = {}): Node => ({ nodeType, data, content });
const text = (value: string, marks: string[] = []): Node => ({ nodeType: 'text', value, marks: marks.map((type) => ({ type })), data: {} });

function inlines(children: Inline[]): Node[] {
  const out = children.map((c): Node => {
    if (c.type === 'link') return node('hyperlink', inlines(c.children), { uri: c.url });
    const marks = (['bold', 'italic', 'strikethrough', 'code'] as const).filter((m) => c[m]);
    return text(c.text, marks);
  });
  // A paragraph starts and ends with text, as Contentful's editor writes it around a link.
  if (out[0]?.nodeType !== 'text') out.unshift(text(''));
  if (out.at(-1)?.nodeType !== 'text') out.push(text(''));
  return out;
}

function list(l: List): Node {
  const items: Node[] = [];
  for (const c of l.children)
    if (c.type === 'list-item') items.push(node('list-item', [node('paragraph', inlines(c.children))]));
    else items.at(-1)?.content!.push(list(c));
  return node(l.format === 'ordered' ? 'ordered-list' : 'unordered-list', items);
}

// A row's cells, split at each pipe not escaped as `\|`.
const cells = (r: string) =>
  r
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));
const DIVIDER = /^\s*:?-+:?\s*$/;

function table(rows: string[]): Node {
  const row = (r: string, cell: string) =>
    node(
      'table-row',
      cells(r).map((c) => node(cell, [node('paragraph', inlines(inline(c)))]))
    );
  return node('table', [row(rows[0]!, 'table-header-cell'), ...rows.slice(2).map((r) => row(r, 'table-cell'))]);
}

/**
 * `body` with each table taken out, a placeholder line in its place: a run of lines starting with `|`, outside a code
 * fence, whose second line is the divider row.
 */
function takeTables(body: string): { body: string; tables: string[][]; mark: (i: number) => string } {
  const mark = (i: number) => `\u0000table ${i}\u0000`;
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const tables: string[][] = [];
  let fenced = false;
  for (let i = 0; i < lines.length;) {
    const l = lines[i]!;
    if (l.startsWith('```')) fenced = !fenced;
    if (fenced || !l.startsWith('|')) {
      out.push(l);
      i++;
      continue;
    }
    const run: string[] = [];
    while (i < lines.length && lines[i]!.startsWith('|')) run.push(lines[i++]!);
    if (run.length < 2 || !cells(run[1]!).every((c) => DIVIDER.test(c))) out.push(...run);
    else out.push('', mark(tables.push(run) - 1), '');
  }
  return { body: out.join('\n'), tables, mark };
}

/** `body` as a Rich Text document, each picture an embedded asset by `asset`, the ID it has for the Markdown's address. */
export function toRichText(body: string, asset: (src: string) => string): Node {
  // The body is read once, as the Strapi seed reads it, so footnotes number across the whole post; each table is set
  // aside first and put back where its placeholder paragraph lands.
  const taken = takeTables(body);
  const at = new Map(taken.tables.map((rows, i) => [taken.mark(i), rows]));
  const content: Node[] = [];
  const blocks: Block[] = toBlocks(taken.body, (src): Media => ({ url: asset(src) }));
  for (const b of blocks) {
    const only = b.type === 'paragraph' && b.children.length === 1 && b.children[0]!.type === 'text' ? b.children[0]!.text : '';
    if (at.has(only)) content.push(table(at.get(only)!));
    else if (b.type === 'paragraph') content.push(node('paragraph', inlines(b.children)));
    else if (b.type === 'heading') content.push(node(`heading-${b.level}`, inlines(b.children)));
    else if (b.type === 'quote') content.push(node('blockquote', [node('paragraph', inlines(b.children))]));
    else if (b.type === 'code') content.push(node('paragraph', [text(b.children[0].text, ['code'])]));
    else if (b.type === 'image') content.push(node('embedded-asset-block', [], { target: link('Asset', b.image.url) }));
    else content.push(list(b));
  }
  return node('document', content);
}
