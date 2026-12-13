/**
 * The reference Markdown (tests/import-corpus/reference/) as Storyblok's rich text, the document its Richtext field
 * stores, for the Storyblok seed (storyblok-seed.ts, #5597). It reads the Markdown as the Strapi seed does
 * (strapi-blocks.ts). The field's editor makes no table, so a table is a paragraph a row, and no embed, so a video or the
 * map is a link to it. A picture is an image node in a paragraph of its own, as the editor puts one. A code block's
 * language is left out (tests/import-corpus/storyblok/README.md).
 */
import { toBlocks, type Inline, type List, type Media } from './strapi-blocks';

type Mark =
  | { type: 'bold' | 'italic' | 'strike' | 'code' }
  | { type: 'link'; attrs: { href: string; uuid: null; anchor: null; target: '_self'; linktype: 'url' } };
type Text = { type: 'text'; text: string; marks?: Mark[] };
type Image = { type: 'image'; attrs: { id: number | null; alt: string; src: string; title: string; source: string; copyright: string } };
export type SbNode =
  | { type: 'paragraph'; content?: (Text | Image)[] }
  | { type: 'heading'; attrs: { level: number }; content?: Text[] }
  | { type: 'blockquote'; content: SbNode[] }
  | { type: 'code_block'; content?: Text[] }
  | { type: 'bullet_list'; content: SbNode[] }
  | { type: 'ordered_list'; attrs: { order: 1 }; content: SbNode[] }
  | { type: 'list_item'; content: SbNode[] };
export type SbDoc = { type: 'doc'; content: SbNode[] };

const MARK = { bold: 'bold', italic: 'italic', strikethrough: 'strike', code: 'code' } as const;

/**
 * `body` as a rich text document. `asset` gives a picture's asset by the address the Markdown names: its ID and its
 * address on Storyblok's asset CDN.
 */
export function toRichText(body: string, asset: (src: string) => { id: number | null; filename: string }): SbDoc {
  const texts = (cs: Inline[], marks: Mark[] = []): Text[] =>
    cs.flatMap((c): Text[] => {
      if (c.type === 'link')
        return texts(c.children, [
          ...marks,
          { type: 'link', attrs: { href: c.url, uuid: null, anchor: null, target: '_self', linktype: 'url' } }
        ]);
      const own = [...marks, ...(Object.keys(MARK) as (keyof typeof MARK)[]).filter((m) => c[m]).map((m): Mark => ({ type: MARK[m] }))];
      return c.text ? [{ type: 'text', text: c.text, ...(own.length ? { marks: own } : {}) }] : [];
    });
  const paragraph = (cs: Inline[]): SbNode => {
    const content = texts(cs);
    return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
  };
  // A list inside a list belongs to the item before it, as the editor nests it.
  const list = (l: List): SbNode => {
    const items: { type: 'list_item'; content: SbNode[] }[] = [];
    for (const c of l.children)
      if (c.type === 'list-item') items.push({ type: 'list_item', content: [paragraph(c.children)] });
      else if (items.length) items[items.length - 1]!.content.push(list(c));
      else items.push({ type: 'list_item', content: [list(c)] });
    return l.format === 'ordered' ? { type: 'ordered_list', attrs: { order: 1 }, content: items } : { type: 'bullet_list', content: items };
  };
  const content: SbNode[] = [];
  for (const b of toBlocks(body, (src): Media => ({ url: src }))) {
    if (b.type === 'paragraph') content.push(paragraph(b.children));
    else if (b.type === 'heading') {
      const t = texts(b.children);
      content.push({ type: 'heading', attrs: { level: b.level }, ...(t.length ? { content: t } : {}) });
    } else if (b.type === 'quote') content.push({ type: 'blockquote', content: [paragraph(b.children)] });
    else if (b.type === 'code') content.push({ type: 'code_block', content: [{ type: 'text', text: b.children[0].text }] });
    else if (b.type === 'image') {
      const a = asset(b.image.url);
      content.push({
        type: 'paragraph',
        content: [
          {
            type: 'image',
            attrs: {
              id: a.id,
              alt: b.image.alternativeText ?? '',
              src: a.filename,
              title: b.image.caption ?? '',
              source: '',
              copyright: ''
            }
          }
        ]
      });
    } else content.push(list(b));
  }
  return { type: 'doc', content };
}
