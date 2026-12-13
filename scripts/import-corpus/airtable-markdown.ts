/**
 * The reference Markdown (tests/import-corpus/reference/) as the Markdown an Airtable rich text field holds, for the
 * Airtable seed (airtable-seed.ts, #5597). It reads the Markdown as the Strapi seed does (strapi-blocks.ts) and writes
 * what a rich text field keeps: headings, bold, italic, strikethrough, code, links, lists, quotes and code blocks. The
 * field holds no picture, table, embed or footnote, so a picture is left out of the text (the seed attaches it to the
 * record instead), a table is a paragraph a row, a video or the map is a link to it, and a footnote is its number in
 * brackets (tests/import-corpus/airtable/README.md).
 */
import { toBlocks, type Inline, type List, type Media } from './strapi-blocks';

const escape = (s: string) => s.replace(/([\\`*_~[\]])/g, '\\$1');

function inlines(cs: Inline[]): string {
  return cs
    .map((c) => {
      if (c.type === 'link') return `[${inlines(c.children)}](${c.url})`;
      if (c.code) return `\`${c.text}\``;
      let t = escape(c.text);
      if (!t.trim()) return t;
      if (c.strikethrough) t = `~~${t}~~`;
      if (c.italic) t = `_${t}_`;
      if (c.bold) t = `**${t}**`;
      return t;
    })
    .join('');
}

function list(l: List, depth: number): string[] {
  let n = 0;
  return l.children.flatMap((c) =>
    c.type === 'list-item'
      ? [`${'    '.repeat(depth)}${l.format === 'ordered' ? `${++n}.` : '-'} ${inlines(c.children)}`]
      : list(c, depth + 1)
  );
}

/** `body` as rich text Markdown, and the pictures it shows, in their order, for the record's attachments. */
export function toAirtableMarkdown(body: string): { markdown: string; pictures: string[] } {
  const pictures: string[] = [];
  const out: string[] = [];
  for (const b of toBlocks(body, (src): Media => ({ url: src }))) {
    if (b.type === 'paragraph') out.push(inlines(b.children));
    else if (b.type === 'heading') out.push(`${'#'.repeat(Math.min(3, b.level))} ${inlines(b.children)}`);
    else if (b.type === 'quote') out.push(`> ${inlines(b.children)}`);
    else if (b.type === 'code') out.push(`\`\`\`\n${b.children[0].text}\n\`\`\``);
    else if (b.type === 'image') pictures.push(b.image.url);
    else out.push(list(b, 0).join('\n'));
  }
  return { markdown: out.filter((s) => s.trim()).join('\n\n'), pictures };
}
