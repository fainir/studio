/**
 * The reference Markdown (tests/import-corpus/reference/) as Strapi 5's Blocks, the rich text its editor writes, for
 * the Strapi seed (strapi-seed.ts, #5597). It handles exactly what the reference content uses. Blocks have no table,
 * embed, raw HTML or footnote, so a table is its rows as paragraphs, a video or the map is a link to it, and a footnote
 * is its number in brackets with the notes as a list at the end.
 */

export type Inline =
  | { type: 'text'; text: string; bold?: true; italic?: true; strikethrough?: true; code?: true }
  | { type: 'link'; url: string; children: Inline[] };
export type ListItem = { type: 'list-item'; children: Inline[] };
export type List = { type: 'list'; format: 'ordered' | 'unordered'; indentLevel?: number; children: (ListItem | List)[] };
/** A picture as the media library holds it: Blocks keep a copy of the file's record, not a link to it. */
export type Media = {
  url: string;
  alternativeText?: string | null;
  caption?: string | null;
  width?: number | null;
  height?: number | null;
  [k: string]: unknown;
};
export type Block =
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | List
  | { type: 'quote'; children: Inline[] }
  | { type: 'code'; children: [{ type: 'text'; text: string }] }
  | { type: 'image'; image: Media; children: [{ type: 'text'; text: '' }] };

type Marks = { bold?: true; italic?: true; strikethrough?: true; code?: true };

/** A line's emphasis, code, links and footnote marks as Blocks text, each footnote numbered in the order it is cited. */
export function inline(text: string, notes: string[] = []): Inline[] {
  const out: Inline[] = [];
  const push = (s: string, marks: Marks) => {
    if (!s) return;
    const last = out.at(-1);
    if (last?.type === 'text' && JSON.stringify({ ...last, text: '' }) === JSON.stringify({ type: 'text', text: '', ...marks }))
      last.text += s;
    else out.push({ type: 'text', text: s, ...marks });
  };
  const walk = (s: string, marks: Marks, into: (s: string, m: Marks) => void, links: boolean) => {
    const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|~~([^~]+)~~|\[\^(\w+)\]|\[([^\]]+)\]\(([^)]+)\)/g;
    let at = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      into(s.slice(at, m.index), marks);
      at = re.lastIndex;
      if (m[1] !== undefined) into(m[1], { ...marks, code: true });
      else if (m[2] !== undefined) walk(m[2], { ...marks, bold: true }, into, links);
      else if (m[3] !== undefined) walk(m[3], { ...marks, italic: true }, into, links);
      else if (m[4] !== undefined) walk(m[4], { ...marks, strikethrough: true }, into, links);
      else if (m[5] !== undefined) into(`[${notes.indexOf(m[5]) + 1 || notes.push(m[5])}]`, marks);
      else if (links) {
        const children: Inline[] = [];
        walk(m[6]!, marks, (t, k) => t && children.push({ type: 'text', text: t, ...k }), false);
        out.push({ type: 'link', url: m[7]!, children });
      } else into(m[0], marks);
    }
    into(s.slice(at), marks);
  };
  walk(text, {}, push, true);
  return out.length ? out : [{ type: 'text', text: '' }];
}

const IMG = /^!\[([^\]]*)\]\((\S+)(?:\s+"([^"]*)")?\)$/;

function list(lines: string[], notes: string[], indentLevel = 0): List {
  const node: List = { type: 'list', format: /^\s*\d+\.\s/.test(lines[0]!) ? 'ordered' : 'unordered', children: [] };
  if (indentLevel) node.indentLevel = indentLevel;
  for (let i = 0; i < lines.length;) {
    node.children.push({ type: 'list-item', children: inline(lines[i]!.replace(/^\s*(?:[-*]|\d+\.)\s+/, ''), notes) });
    const nested: string[] = [];
    for (i++; i < lines.length && /^ /.test(lines[i]!); i++) nested.push(lines[i]!.slice(2));
    if (nested.length) node.children.push(list(nested, notes, indentLevel + 1));
  }
  return node;
}

/**
 * `body` as Blocks. `picture` gives the media library's record of a picture by the address the Markdown names, with its
 * alternative text and caption to be set on the copy.
 */
export function toBlocks(body: string, picture: (src: string) => Media): Block[] {
  const notes: string[] = [];
  const defs: Record<string, string> = {};
  const rest: string[] = [];
  for (const l of body.replace(/\r\n/g, '\n').split('\n')) {
    const d = l.match(/^\[\^(\w+)\]:\s*(.*)$/);
    if (d) defs[d[1]!] = d[2]!;
    else rest.push(l);
  }
  const out: Block[] = [];
  const paragraph = (text: string) => out.push({ type: 'paragraph', children: inline(text, notes) });
  for (let i = 0; i < rest.length;) {
    const l = rest[i]!;
    if (!l.trim()) {
      i++;
      continue;
    }
    if (l.startsWith('```')) {
      const code: string[] = [];
      for (i++; i < rest.length && !rest[i]!.startsWith('```'); i++) code.push(rest[i]!);
      i++;
      out.push({ type: 'code', children: [{ type: 'text', text: code.join('\n') }] });
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      out.push({ type: 'heading', level: h[1]!.length as 1, children: inline(h[2]!, notes) });
      i++;
      continue;
    }
    const run: string[] = [];
    while (i < rest.length && rest[i]!.trim() && !rest[i]!.startsWith('```') && !/^#{1,6}\s/.test(rest[i]!)) run.push(rest[i++]!);
    if (run.every((r) => IMG.test(r.trim())))
      for (const r of run) {
        const [, alt, src, caption] = r.trim().match(IMG)!;
        out.push({
          type: 'image',
          image: { ...picture(src!), alternativeText: alt || null, caption: caption ?? null },
          children: [{ type: 'text', text: '' }]
        });
      }
    else if (/^\s*(?:[-*]|\d+\.)\s/.test(run[0]!)) out.push(list(run, notes));
    else if (run[0]!.startsWith('|')) {
      // No table in Blocks: each row a paragraph, its cells joined with commas, the header row bold.
      const cells = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
      out.push({ type: 'paragraph', children: [{ type: 'text', text: cells(run[0]!).join(', '), bold: true }] });
      for (const r of run.slice(2)) paragraph(cells(r).join(', '));
    } else if (run[0]!.startsWith('>'))
      out.push({
        type: 'quote',
        children: inline(
          run
            .map((r) => r.replace(/^>\s?/, '').trim())
            .filter(Boolean)
            .join(' '),
          notes
        )
      });
    else if (run.length === 1 && /^https?:\/\/\S+$/.test(run[0]!))
      out.push({ type: 'paragraph', children: [{ type: 'link', url: run[0]!, children: [{ type: 'text', text: run[0]! }] }] });
    else if (run[0]!.startsWith('<')) {
      // No raw HTML in Blocks: an embed is a link to what it shows, named by its title.
      const src = run
        .join(' ')
        .match(/src="([^"]+)"/)?.[1]
        ?.replace(/&amp;/g, '&');
      const title = run.join(' ').match(/title="([^"]+)"/)?.[1];
      if (src) out.push({ type: 'paragraph', children: [{ type: 'link', url: src, children: [{ type: 'text', text: title ?? src }] }] });
    } else paragraph(run.join(' '));
  }
  if (notes.length)
    out.push({
      type: 'list',
      format: 'ordered',
      children: notes.map((k) => ({ type: 'list-item', children: inline(defs[k] ?? '') }) satisfies ListItem)
    });
  return out;
}
