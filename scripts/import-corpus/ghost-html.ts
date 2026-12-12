/**
 * The Ghost seed's pieces that need no Ghost (ghost-seed.ts): the reference Markdown as the HTML Ghost's importer reads,
 * the slugs it gives, and the Admin API's token.
 */
import { createHmac } from 'node:crypto';
import { basename } from 'node:path';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s: string) => esc(s).replace(/"/g, '&quot;');
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// The reference Markdown, as Ghost's HTML. It handles exactly what the reference content uses: headings, paragraphs,
// emphasis, strikethrough, inline code, links, nested lists, a table, a quote, code, pictures with captions, a run of
// pictures (a gallery), YouTube and Vimeo addresses on a line of their own, raw HTML and footnotes.

type Notes = { order: string[]; notes: Record<string, string> };

function inline(text: string, fn: Notes): string {
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  s = s.replace(/\[\^(\w+)\]/g, (_, k: string) => {
    const n = fn.order.indexOf(k) + 1 || fn.order.push(k);
    return `<sup id="fnref${n}"><a href="#fn${n}">${n}</a></sup>`;
  });
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t: string, u: string) => `<a href="${u}">${t}</a>`);
  return s;
}

const IMG = /^!\[([^\]]*)\]\((\S+)(?:\s+"([^"]*)")?\)$/;

function list(lines: string[], fn: Notes): string {
  const tag = /^\s*\d+\.\s/.test(lines[0]!) ? 'ol' : 'ul';
  const items: { text: string; children: string[] }[] = [];
  for (const l of lines) {
    const text = l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '');
    if (!/^ /.test(l)) items.push({ text, children: [] });
    else items.at(-1)!.children.push(l.slice(2));
  }
  return `<${tag}>${items.map((it) => `<li>${inline(it.text, fn)}${it.children.length ? list(it.children, fn) : ''}</li>`).join('')}</${tag}>`;
}

/** A table, as an HTML card: Ghost's editor has no table of its own. */
function table(lines: string[], fn: Notes): string {
  const cells = (l: string) =>
    l
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
  const align = cells(lines[1]!).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
  const cell = (tag: string, c: string, i: number) =>
    `<${tag}${align[i] ? ` style="text-align: ${align[i]}"` : ''}>${inline(c, fn)}</${tag}>`;
  const head = `<tr>${cells(lines[0]!)
    .map((c, i) => cell('th', c, i))
    .join('')}</tr>`;
  const body = lines
    .slice(2)
    .map(
      (l) =>
        `<tr>${cells(l)
          .map((c, i) => cell('td', c, i))
          .join('')}</tr>`
    )
    .join('');
  return htmlCard(`<table><thead>${head}</thead><tbody>${body}</tbody></table>`);
}

const htmlCard = (html: string) => `<!--kg-card-begin: html-->${html}<!--kg-card-end: html-->`;

function video(address: string): string {
  const yt = address.match(/(?:v=|youtu\.be\/)([\w-]+)/);
  const vm = address.match(/vimeo\.com\/(\d+)/);
  const src = yt ? `https://www.youtube.com/embed/${yt[1]}?feature=oembed` : `https://player.vimeo.com/video/${vm![1]}?app_id=122963`;
  return `<figure class="kg-card kg-embed-card"><iframe width="200" height="113" src="${src}" frameborder="0" allowfullscreen></iframe></figure>`;
}

/** A picture's size by its file name: Ghost's HTML reader drops a gallery picture that has none. */
export type Sizes = ReadonlyMap<string, { width: number; height: number }>;

/**
 * `body`, reference Markdown, as the HTML Ghost's importer turns into its cards: each picture's address from `pictures`
 * (given the address the Markdown names), with its size from `sizes`.
 */
export function convert(body: string, pictures: (src: string) => string, sizes: Sizes = new Map()): string {
  const fn: Notes = { order: [], notes: {} };
  const rest: string[] = [];
  for (const l of body.replace(/\r\n/g, '\n').split('\n')) {
    const d = l.match(/^\[\^(\w+)\]:\s*(.*)$/);
    if (d) fn.notes[d[1]!] = d[2]!;
    else rest.push(l);
  }
  const image = (line: string, gallery: boolean) => {
    const [, alt, src, caption] = line.match(IMG)!;
    const size = sizes.get(basename(src!));
    const img = `<img src="${attr(pictures(src!))}"${size ? ` width="${size.width}" height="${size.height}"` : ''} alt="${attr(alt!)}">`;
    if (gallery) return `<div class="kg-gallery-image">${img}</div>`;
    return `<figure class="kg-card kg-image-card${caption ? ' kg-card-hascaption' : ''}">${img}${caption ? `<figcaption>${inline(caption, fn)}</figcaption>` : ''}</figure>`;
  };
  const out: string[] = [];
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
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      out.push(`<h${h[1]!.length}>${inline(h[2]!, fn)}</h${h[1]!.length}>`);
      i++;
      continue;
    }
    const run: string[] = [];
    while (i < rest.length && rest[i]!.trim() && !rest[i]!.startsWith('```') && !/^#{1,6}\s/.test(rest[i]!)) run.push(rest[i++]!);
    if (run.every((r) => IMG.test(r.trim()))) {
      if (run.length === 1) out.push(image(run[0]!.trim(), false));
      else
        out.push(
          `<figure class="kg-card kg-gallery-card kg-width-wide"><div class="kg-gallery-container"><div class="kg-gallery-row">${run
            .map((r) => image(r.trim(), true))
            .join('')}</div></div></figure>`
        );
    } else if (/^\s*(?:[-*]|\d+\.)\s/.test(run[0]!)) out.push(list(run, fn));
    else if (run[0]!.startsWith('|')) out.push(table(run, fn));
    else if (run[0]!.startsWith('>'))
      out.push(
        `<blockquote><p>${inline(
          run
            .map((r) => r.replace(/^>\s?/, ''))
            .join(' ')
            .trim(),
          fn
        )}</p></blockquote>`
      );
    else if (run.length === 1 && /^https?:\/\/\S+$/.test(run[0]!)) out.push(video(run[0]!));
    else if (run[0]!.startsWith('<')) out.push(htmlCard(run.join('\n')));
    else out.push(`<p>${inline(run.join(' '), fn)}</p>`);
  }
  if (fn.order.length)
    out.push(
      `<hr><ol>${fn.order.map((k, i) => `<li id="fn${i + 1}">${inline(fn.notes[k] ?? '', { order: [], notes: {} })} <a href="#fnref${i + 1}">↩</a></li>`).join('')}</ol>`
    );
  return out.join('\n');
}

/** A token for the Admin API, signed with the integration's key `id:secret` (Ghost's own scheme, a five-minute JWT). */
export function adminToken(key: string, now = Math.floor(Date.now() / 1000)): string {
  const [id, secret] = key.split(':') as [string, string];
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'HS256', typ: 'JWT', kid: id })}.${b64({ iat: now, exp: now + 300, aud: '/admin/' })}`;
  return `${unsigned}.${createHmac('sha256', Buffer.from(secret, 'hex')).update(unsigned).digest('base64url')}`;
}
