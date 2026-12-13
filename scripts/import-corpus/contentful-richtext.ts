/**
 * The reference Markdown (tests/import-corpus/reference/) as Contentful Rich Text, for the Contentful seed
 * (contentful-seed.ts, #5597). It reads the Markdown as the Strapi seed does (strapi-blocks.ts) and adds what Contentful
 * holds and Blocks don't: tables. A code block is a paragraph in code type, as Contentful has no code block, and a video
 * or the map is a link to it, as Contentful has no embed.
 */
import { toBlocks, type Block, type Inline, type List, type Media } from './strapi-blocks';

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

function table(rows: string[]): Node {
  const cells = (r: string) =>
    r
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
  const row = (r: string, cell: string) =>
    node(
      'table-row',
      cells(r).map((c) => node(cell, [node('paragraph', [text(c)])]))
    );
  return node('table', [row(rows[0]!, 'table-header-cell'), ...rows.slice(2).map((r) => row(r, 'table-cell'))]);
}

/** `body` as a Rich Text document, each picture an embedded asset by `asset`, the ID it has for the Markdown's address. */
export function toRichText(body: string, asset: (src: string) => string): Node {
  const content: Node[] = [];
  // A table run is its own; the rest is read as the Strapi seed reads it, a picture by its asset's ID.
  const runs = body.replace(/\r\n/g, '\n').split(/((?:^\|.*\n?)+)/m);
  for (const run of runs) {
    if (/^\|/.test(run)) {
      content.push(table(run.trim().split('\n')));
      continue;
    }
    const blocks: Block[] = toBlocks(run, (src): Media => ({ url: asset(src) }));
    for (const b of blocks) {
      if (b.type === 'paragraph') content.push(node('paragraph', inlines(b.children)));
      else if (b.type === 'heading') content.push(node(`heading-${b.level}`, inlines(b.children)));
      else if (b.type === 'quote') content.push(node('blockquote', [node('paragraph', inlines(b.children))]));
      else if (b.type === 'code') content.push(node('paragraph', [text(b.children[0].text, ['code'])]));
      else if (b.type === 'image') content.push(node('embedded-asset-block', [], { target: link('Asset', b.image.url) }));
      else content.push(list(b));
    }
  }
  return node('document', content);
}
