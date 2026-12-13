/**
 * The reference Markdown (tests/import-corpus/reference/) as Portable Text, the rich text Sanity Studio writes, for the
 * Sanity seed (sanity-seed.ts, #5597). It reads the Markdown as the Strapi seed does (strapi-blocks.ts): Portable Text
 * holds what Blocks hold, with code blocks as `@sanity/code-input` writes them. It has no table, so a table is a
 * paragraph a row, and no embed, so a video or the map is a link to it. A picture's caption and a code block's language
 * are left out, as the recording holds them (tests/import-corpus/sanity/README.md).
 */
import { toBlocks, type Inline, type List, type Media } from './strapi-blocks';

type Span = { _type: 'span'; _key: string; text: string; marks: string[] };
type MarkDef = { _type: 'link'; _key: string; href: string };
export type PtBlock =
  | { _type: 'block'; _key: string; style: string; markDefs: MarkDef[]; children: Span[]; listItem?: 'bullet' | 'number'; level?: number }
  | { _type: 'image'; _key: string; asset: { _type: 'reference'; _ref: string; _weak?: true }; alt?: string }
  | { _type: 'code'; _key: string; code: string };

const DECORATOR = { bold: 'strong', italic: 'em', strikethrough: 'strike-through', code: 'code' } as const;

/**
 * `body` as Portable Text. `asset` gives a picture's asset reference by the address the Markdown names: a missing one is
 * a weak reference to an asset that isn't there, as a deleted one leaves it, and one Sanity refused (a HEIC) is null, and
 * left out.
 */
export function toPortableText(body: string, asset: (src: string) => { _ref: string; _weak?: true } | null): PtBlock[] {
  let n = 0;
  const key = () => `k${(++n).toString(36).padStart(4, '0')}`;
  const block = (children: Inline[], style = 'normal', list?: { listItem: 'bullet' | 'number'; level: number }): PtBlock => {
    const markDefs: MarkDef[] = [];
    const spans: Span[] = [];
    const walk = (cs: Inline[], marks: string[]) => {
      for (const c of cs)
        if (c.type === 'link') {
          const def: MarkDef = { _type: 'link', _key: key(), href: c.url };
          markDefs.push(def);
          walk(c.children, [...marks, def._key]);
        } else
          spans.push({
            _type: 'span',
            _key: key(),
            text: c.text,
            marks: [...marks, ...(Object.keys(DECORATOR) as (keyof typeof DECORATOR)[]).filter((m) => c[m]).map((m) => DECORATOR[m])]
          });
    };
    walk(children, []);
    return { _type: 'block', _key: key(), style, markDefs, children: spans, ...(list ?? {}) };
  };
  const out: PtBlock[] = [];
  const list = (l: List, level: number) => {
    for (const c of l.children)
      if (c.type === 'list-item') out.push(block(c.children, 'normal', { listItem: l.format === 'ordered' ? 'number' : 'bullet', level }));
      else list(c, level + 1);
  };
  for (const b of toBlocks(body, (src): Media => ({ url: src }))) {
    if (b.type === 'paragraph') out.push(block(b.children));
    else if (b.type === 'heading') out.push(block(b.children, `h${b.level}`));
    else if (b.type === 'quote') out.push(block(b.children, 'blockquote'));
    else if (b.type === 'code') out.push({ _type: 'code', _key: key(), code: b.children[0].text });
    else if (b.type === 'image') {
      const a = asset(b.image.url);
      if (a)
        out.push({
          _type: 'image',
          _key: key(),
          asset: { _type: 'reference', ...a },
          ...(b.image.alternativeText ? { alt: b.image.alternativeText } : {})
        });
    } else list(b, 1);
  }
  return out;
}
