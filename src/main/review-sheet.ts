/**
 * A review edition's offline sheet (#1134): one HTML file a client can open from Downloads by double-clicking it, with
 * no SiteOrigin Studio, no server and no network. A static build needs HTTP to route between its pages, and a live preview stops
 * when the author's laptop closes; the sheet needs neither. It holds every picture of the edition in the file itself,
 * each page's title and address, the name and width of each picture, the text each page shows (#1863), and the
 * edition's ID and digest, so a client's reply can name exactly what they saw. It is a set of pictures: its cover says
 * that links, menus and forms only work in a live preview.
 *
 * The file runs no script and loads nothing: its content policy allows only its own styles and the pictures it embeds.
 */
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { exportBaseName } from '@shared/project-name';
import { escapeHtml } from '@shared/status-page';
import { renameReplacing, syncDir } from './project/fsutil';
import {
  REVIEW_REASON_WORDS,
  type ReviewCapture,
  type ReviewCopy,
  type ReviewEditionManifest,
  type ReviewWidth
} from '@shared/review-edition';

/** A captured picture of the edition. */
type Captured = Extract<ReviewCapture, { status: 'captured' }>;

/** What the sheet says about pictures and live pages, on its cover. */
export const REVIEW_SHEET_NOTE = 'Links, menus and forms in the pictures work only in a live preview of the website.';

/** What the sheet says beside a draft page (#1848): the page was a draft when it was captured. */
export const REVIEW_DRAFT_WORDS = 'Draft';

/** The most bytes a file name can hold on the file systems the sheet is saved to. */
const MAX_FILE_NAME_BYTES = 255;

/**
 * The name the sheet of `m` is offered under: the site's (as it is called now), the round's when the edition has one,
 * and the edition's ID. A long round name is cut so the whole name still fits a file system.
 */
export function reviewSheetName(siteName: string, m: Pick<ReviewEditionManifest, 'editionId' | 'round'>): string {
  const head = `${exportBaseName(siteName)}-review-`;
  const tail = `${m.editionId}.html`;
  let round = m.round ? exportBaseName(m.round, '') : '';
  const room = MAX_FILE_NAME_BYTES - Buffer.byteLength(head) - Buffer.byteLength(tail) - 1;
  while (Buffer.byteLength(round) > room) round = Array.from(round).slice(0, -1).join('');
  round = round.replace(/-+$/, '');
  return `${head}${round ? `${round}-` : ''}${tail}`;
}

/** The day the edition was made, said the same way wherever the sheet is opened (UTC). */
function madeOn(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
}

/** When the edition was made, to the minute, for the technical record (UTC). */
function madeAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = d.toLocaleTimeString('en-US', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${madeOn(iso)}, ${time} UTC`;
}

/**
 * The sheet's look, in its own file and nowhere else. A neutral, low-saturation canvas the pictures sit on directly, so
 * each keeps its own colours and its edge shows against the sheet (`--edge` keeps 3:1 against the canvas); one ink,
 * with no accent colour of the sheet's own: the designer's note leads by size and a rule, and only a Draft label is
 * tinted. Light and dark follow the reader's setting.
 */
const STYLE = `
:root{color-scheme:light dark;--canvas:#eeede8;--paper:#f8f7f3;--ink:#1c1c1a;--soft:#595853;--line:#d4d2ca;--edge:#77756e;--tag:#fff0c4;--tag-line:#c9a43c;--lift:0 1px 2px rgb(28 28 26/.05),0 14px 28px -18px rgb(28 28 26/.22);--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--canvas:#171716;--paper:#21211f;--ink:#ecebe5;--soft:#a9a8a0;--line:#363531;--edge:#7a7870;--tag:#41371f;--tag-line:#8f7837;--lift:0 1px 2px rgb(0 0 0/.5),0 18px 40px -18px rgb(0 0 0/.9)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--canvas);color:var(--ink);font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.sheet{max-width:1552px;margin:0 auto;padding:0 clamp(16px,4vw,56px)}
a{color:inherit;text-decoration-thickness:1px;text-underline-offset:3px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--ink);outline-offset:3px;border-radius:3px}
code{font-family:var(--mono)}
.skip{position:absolute;left:16px;top:-80px;background:var(--paper);border:1px solid var(--edge);border-radius:8px;padding:10px 14px}
.skip:focus{top:16px}
.label{margin:0;font-size:12px;line-height:1.4;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--soft)}
.cover{display:grid;grid-template-columns:minmax(0,1fr);gap:28px 64px;padding:clamp(24px,4vw,56px) 0 0}
.intro{min-width:0}
h1{font-size:clamp(30px,4.2vw,48px);line-height:1.08;letter-spacing:-.02em;margin:10px 0 0;overflow-wrap:anywhere;text-wrap:balance}
.round{font-size:clamp(18px,2vw,23px);line-height:1.3;color:var(--soft);font-weight:500;margin:10px 0 0;overflow-wrap:anywhere;text-wrap:balance}
.note{margin:clamp(24px,3vw,36px) 0 0;padding:2px 0 2px clamp(16px,2vw,24px);border-left:3px solid var(--ink);max-width:62ch;scroll-margin-top:24px}
.note p{margin:6px 0 0;font-size:clamp(17px,1.6vw,20px);line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
.about{min-width:0;align-self:start;font-size:14px;line-height:1.5;color:var(--soft)}
.facts{margin:0;display:grid;gap:8px}
.facts div{display:grid;grid-template-columns:6.5em minmax(0,1fr);gap:12px}
.facts dt{font-weight:600}
.facts dd{margin:0;color:var(--ink);overflow-wrap:anywhere;text-wrap:balance}
.facts code{font-size:13px;user-select:all}
.static{margin:14px 0 0;padding-top:12px;border-top:1px solid var(--line)}
.static strong{font-weight:600}
.contents{min-width:0;scroll-margin-top:24px}
.contents ol{list-style:none;margin:10px 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
.contents a{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;min-height:48px;padding:12px 16px;background:var(--paper);border:1px solid var(--line);border-radius:10px;text-decoration:none}
.contents a:hover{border-color:var(--edge)}
.contents .n{font-size:13px;color:var(--soft);font-variant-numeric:tabular-nums}
.contents .t{font-weight:600;overflow-wrap:anywhere;text-decoration:underline;text-decoration-color:var(--edge);text-decoration-thickness:1px;text-underline-offset:4px}
.contents a:hover .t{text-decoration-color:currentColor}
.contents .r{margin-left:auto;font:12px/1.4 var(--mono);color:var(--soft);overflow-wrap:anywhere}
.draft{display:inline-block;font-size:11px;line-height:1.5;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ink);background:var(--tag);border:1px solid var(--tag-line);border-radius:999px;padding:0 8px;align-self:center}
.page{padding:clamp(48px,7vw,88px) 0 0;scroll-margin-top:8px}
main>.page:first-child{padding-top:clamp(24px,3vw,36px)}
.page-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;border-top:1px solid var(--line);padding-top:clamp(16px,2vw,24px);margin:0 0 clamp(16px,2vw,24px)}
.page-head .label{flex-basis:100%}
.page-head h2{font-size:clamp(24px,2.8vw,34px);line-height:1.15;letter-spacing:-.015em;margin:0;overflow-wrap:anywhere}
.route{font:13px/1.4 var(--mono);color:var(--soft);background:var(--paper);border:1px solid var(--line);border-radius:6px;padding:2px 8px;overflow-wrap:anywhere}
.jump{display:flex;flex-wrap:wrap;gap:4px 20px;margin:0 0 0 auto;font-size:14px}
.jump a{overflow-wrap:anywhere}
.jump .near{display:none}
.shots{display:flex;flex-wrap:wrap;justify-content:center;align-items:flex-start;gap:clamp(32px,4vw,48px) clamp(24px,3vw,40px)}
figure{margin:0;min-width:0;width:100%;max-width:min(100%,var(--w));scroll-margin-top:8px}
figcaption{position:sticky;top:0;z-index:1;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;font-size:14px;line-height:1.4;margin:-8px -6px 0;padding:8px 6px 10px;background:var(--canvas)}
figcaption:has(+img)::after{content:"";position:absolute;left:5px;right:5px;bottom:0;height:1px;background:var(--edge)}
.missing{margin-top:4px}
figcaption strong{font-weight:600;overflow-wrap:anywhere}
figcaption span{color:var(--soft);white-space:nowrap}
figcaption .of{min-width:0;white-space:normal;overflow-wrap:anywhere}
figure img{display:block;width:100%;height:auto;outline:1px solid var(--edge);box-shadow:var(--lift)}
.missing{background:var(--paper);border:1px dashed var(--edge);border-radius:8px;padding:28px 20px;color:var(--soft)}
.copy{scroll-margin-top:24px;max-width:1080px;margin:clamp(40px,5vw,64px) 0 0;display:grid;grid-template-columns:minmax(0,1fr);gap:12px 56px;padding:clamp(20px,3vw,40px);background:var(--paper);border:1px solid var(--line);border-radius:14px}
.copy h3{font-size:17px;line-height:1.3;margin:0;overflow-wrap:anywhere}
.copy-from{margin:4px 0 0;font-size:14px;color:var(--soft);overflow-wrap:anywhere}
.copy-on{margin:12px 0 0;font-size:14px;overflow-wrap:anywhere}
.copy-body{min-width:0;max-width:68ch;font-size:15px;line-height:1.6;overflow-wrap:anywhere}
.copy-body>:first-child{margin-top:0}
.copy-body h4,.copy-body h5,.copy-body h6{line-height:1.3;margin:24px 0 6px}
.copy-body h4{font-size:19px}.copy-body h5{font-size:16px}.copy-body h6{font-size:15px}
.copy-body p,.copy-body ul,.copy-body ol{margin:0 0 10px}
.copy-body ul,.copy-body ol{padding-left:22px}
.copy-body .copy-from{margin:0 0 10px}
.copy-group{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--soft);border-top:1px solid var(--line);padding-top:14px;margin:28px 0 10px!important}
.copy-group strong{font-weight:600}
.copy-body>.copy-group:first-child{border-top:0;padding-top:0;margin-top:0!important}
.page-end{display:flex;flex-wrap:wrap;gap:8px 12px;margin:24px 0 0;font-size:15px}
.page-end a{display:inline-flex;align-items:center;min-height:44px;padding:10px 18px;background:var(--paper);border:1px solid var(--line);border-radius:999px;text-decoration-color:var(--edge);text-underline-offset:4px;overflow-wrap:anywhere}
.page-end .on{font-weight:600}
.page-end a:hover{border-color:var(--edge);text-decoration-color:currentColor}
.close{display:grid;grid-template-columns:minmax(0,1fr);gap:40px 64px;margin:clamp(64px,9vw,112px) 0 0;padding:clamp(28px,4vw,48px) 0 clamp(48px,7vw,96px);border-top:1px solid var(--line);scroll-margin-top:8px}
.reply{min-width:0}
.reply h2{font-size:clamp(24px,2.8vw,34px);line-height:1.15;letter-spacing:-.015em;margin:0 0 14px}
.reply p{margin:0 0 16px;max-width:58ch;font-size:17px}
.steps{margin:0 0 20px;padding-left:24px;max-width:58ch;font-size:17px}
.steps li{margin:0 0 6px;padding-left:4px}
.ref{display:inline-block;margin:0 0 16px;padding:10px 16px;font:15px/1.4 var(--mono);background:var(--paper);border:1px solid var(--edge);border-radius:8px;user-select:all;overflow-wrap:anywhere}
.record{min-width:0;align-self:start;font-size:13px;line-height:1.5;color:var(--soft)}
.record dl{margin:10px 0 0;display:grid;gap:8px}
.record dt{font-weight:600}
.record dd{margin:0}
.record code{font-size:12px;overflow-wrap:anywhere}
.record p{margin:12px 0 0}
@media (min-width:900px){
.cover{grid-template-columns:minmax(0,1fr) minmax(280px,360px)}
.about{padding-top:30px}
.facts code{white-space:nowrap}
.contents{grid-column:1/-1}
.cover.plain{grid-template-columns:minmax(0,1fr)}
.plain .about{padding-top:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 40px}
.plain .facts{display:flex;flex-wrap:wrap;gap:8px 40px}
.plain .facts div{grid-template-columns:auto auto}
.plain .static{margin:0;padding:0;border:0}
.close{grid-template-columns:minmax(0,1fr) minmax(280px,360px)}
.record{padding-top:8px}
}
@media (min-width:1000px){.copy{grid-template-columns:minmax(200px,260px) minmax(0,1fr)}.copy>div:first-child{position:sticky;top:24px;align-self:start}}
@media (max-width:640px){
.cover{padding-top:24px;gap:16px}
h1{margin-top:6px}
.note{margin-top:20px}
.note p{font-size:17px;line-height:1.45}
.about{font-size:13px}
.facts{gap:4px}
.facts div{grid-template-columns:5.5em minmax(0,1fr)}
.static{margin-top:8px;padding-top:0;border-top:0}
.contents ol{margin-top:8px}
.contents ol{display:flex;flex-wrap:wrap}
.contents a{min-height:44px;padding:10px 16px;border-radius:999px}
.contents .r{display:none}
.page{padding-top:40px}
main>.page:first-child{padding-top:16px}
.page-head{padding-top:12px;margin-bottom:12px}
.jump{margin-left:0;flex-basis:100%;font-size:15px;order:2}
.jump{gap:24px 18px;position:relative;z-index:2}
.jump a{padding:12px 0;margin:-12px 0}
.jump .near{display:inline}
.copy-on{font-size:15px}
.copy-on a{display:inline-block;padding:12px 0;margin:-12px 0}
.page-head .label{flex-basis:auto;order:1;margin-left:auto}
}
`;

/**
 * One page at one width: its picture, or what kept it from being taken, never wider than it was taken. Where the
 * window is wide enough (sharedScale), every picture is shown at one scale, its share of the widest width, so a
 * tablet and a phone sit side by side at the size they are beside the desktop; on a narrower one each takes the
 * whole column.
 */
async function figure(
  id: string,
  c: ReviewCapture,
  label: string,
  widest: number,
  title: string,
  named: boolean,
  picture: (c: Captured) => Promise<Buffer>
): Promise<string> {
  // The caption stays at the top of the window while its picture scrolls past, so a reader deep in a long picture
  // still sees which width it is, and in a round of several pages which page.
  const caption = `<figcaption>${named ? `<span class="of">${escapeHtml(title)}</span> ` : ''}<strong>${escapeHtml(label)}</strong> <span>${c.width}&#160;px wide</span></figcaption>`;
  const size = (w: number) => `--w:${w}px;--share:${+((c.width / widest) * 100).toFixed(3)}%`;
  if (c.status === 'captured') {
    const png = await picture(c);
    return `<figure id="${id}" style="${size(c.width)}">${caption}<img src="data:image/png;base64,${png.toString('base64')}" width="${c.width}" height="${c.height}" alt="${escapeHtml(`${title}, ${label}, ${c.width} pixels wide`)}"></figure>`;
  }
  return `<figure id="${id}" style="${size(Math.min(c.width, 480))}">${caption}<div class="missing">Not pictured. ${escapeHtml(REVIEW_REASON_WORDS[c.reason] ?? REVIEW_REASON_WORDS.failed)}</div></figure>`;
}

/** The narrowest a picture is shown at one scale with the others: narrower than this, each takes the column instead. */
const MIN_SHARED_PX = 240;

/** The widest the sheet's column gets: its 1552px maximum less its 56px side margins. */
const SHEET_COLUMN_PX = 1440;

/**
 * The rule that shows every picture of the sheet at one scale, from the window width at which its narrowest picture
 * would still be MIN_SHARED_PX wide (the sheet's side margins take about 8% of the window below its widest).
 */
function sharedScale(widths: readonly ReviewWidth[]): string {
  const sizes = widths.map((w) => w.width);
  const widest = Math.max(...sizes);
  // Too far apart to share a scale even across the sheet's whole column: the pictures stay stacked.
  if ((SHEET_COLUMN_PX * Math.min(...sizes)) / widest < MIN_SHARED_PX) return '';
  const from = Math.max(641, Math.ceil((MIN_SHARED_PX * widest) / Math.min(...sizes) / 0.92));
  return `@media (min-width:${from}px){figure{width:var(--share)}}`;
}

/** A page's own heading level, placed under "Text of …" on the sheet (an h3): its h1 is an h4, down to h6. */
const sheetLevel = (level: number) => Math.min(6, level + 3);

/**
 * The text a page shows (#1863), as headings, paragraphs and lists a reader can select, search and hear, after its
 * pictures: as laid out at the first width it was pictured at with any text read (a page can show other words at
 * another width, so the width is named), since that is the picture it stands beside first. Each width's text is read
 * (`readCopy`) only when it is needed.
 */
async function pageCopy(
  i: number,
  title: string,
  captures: ReviewCapture[],
  widths: ReviewWidth[],
  onward: string,
  readCopy: (c: Captured) => Promise<ReviewCopy | null>
): Promise<string> {
  // The way on sits by the text's heading too, so a reader who has seen the pictures need not scroll through the text.
  const head = (from: string) =>
    `<section class="copy" id="text-${i}" aria-labelledby="copy-${i}"><div><h3 id="copy-${i}">Text of ${escapeHtml(title)}</h3>${from}<p class="copy-on">${onward}</p></div><div class="copy-body">`;
  const close = '</div></section>';
  // Each width's text is read only until one has any; the first width pictured stands in when none has.
  let chosen: { at: number; copy: ReviewCopy | null } | null = null;
  for (const [j, c] of captures.entries()) {
    if (c.status !== 'captured') continue;
    const copy = await readCopy(c);
    if (!chosen || (copy?.blocks.length && !chosen.copy?.blocks.length)) chosen = { at: j, copy };
    if (copy?.blocks.length) break;
  }
  if (!chosen) return `${head('')}<p class="copy-from">Not recorded, as no picture of this page could be taken.</p>${close}`;
  const { copy } = chosen;
  const width = `${escapeHtml(widths[chosen.at].label)} (${widths[chosen.at].width}&#160;px)`;
  if (!copy) return `${head('')}<p class="copy-from">Its text could not be read at ${width}. The picture shows it.</p>${close}`;
  if (!copy.blocks.length && copy.complete)
    return `${head('')}<p class="copy-from">No text was found in the page’s main content at ${width}.</p>${close}`;
  let out = head(`<p class="copy-from">As shown at ${width}</p>`);
  /** The list open, by its count on the page and its tag. */
  let list: { at: number; tag: 'ol' | 'ul' } | null = null;
  for (const b of copy.blocks) {
    if (list && (b.type !== 'item' || b.list !== list.at)) {
      out += `</${list.tag}>`;
      list = null;
    }
    if (b.type === 'item' && !list) {
      list = { at: b.list, tag: b.ordered ? 'ol' : 'ul' };
      out += `<${list.tag}>`;
    }
    const text = escapeHtml(b.text);
    if (b.type === 'heading') out += `<h${sheetLevel(b.level)}>${text}</h${sheetLevel(b.level)}>`;
    else if (b.type === 'group') out += `<p class="copy-group"><strong>${text}</strong></p>`;
    else out += b.type === 'item' ? `<li>${text}</li>` : `<p>${text}</p>`;
  }
  return `${out}${list ? `</${list.tag}>` : ''}${copy.complete ? '' : '<p class="copy-from">The page has more text than this edition keeps. The picture shows all of it.</p>'}${close}`;
}

/** Items in a sentence: "Desktop, Tablet and Phone". */
const inWords = (items: string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : (items[0] ?? '');

/**
 * The sheet's HTML, in pieces to write one after another, titled with the site's name when the edition was made:
 * each captured picture, and its text, is read (`picture`, `readCopy`) only when its place comes, so no more than one
 * picture is held at a time. It reads as a presentation: a cover with the site, the round and the designer's note
 * first, then the facts and the list of pages; each page's pictures, then its text; and a close that says how to
 * reply, with the technical record last and quietest.
 */
export async function* reviewSheet(
  m: ReviewEditionManifest,
  picture: (c: Captured) => Promise<Buffer>,
  readCopy: (c: Captured) => Promise<ReviewCopy | null>
): AsyncGenerator<string> {
  const name = m.siteName.trim() || 'Website';
  const pages = m.routes.length;
  const several = pages > 1;
  const id = escapeHtml(m.editionId);
  const titleOf = (p: (typeof m.routes)[number]) => p.title || p.route;
  const draft = `<span class="draft">${escapeHtml(REVIEW_DRAFT_WORDS)}</span>`;
  const contents = several
    ? `<nav class="contents" id="pages" aria-labelledby="pages-title"><h2 class="label" id="pages-title">Pages in this review</h2><ol>${m.routes
        .map(
          (p, i) =>
            `<li><a href="#page-${i + 1}"><span class="n" aria-hidden="true">${i + 1}</span> <span class="t">${escapeHtml(titleOf(p))}</span>${p.draft ? ` ${draft}` : ''} <span class="r">${escapeHtml(p.route)}</span></a></li>`
        )
        .join('')}</ol></nav>`
    : '';
  const sizes = inWords(m.widths.map((w) => escapeHtml(w.label)));
  yield [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="siteorigin-review-edition" content="${id}">`,
    `<title>${escapeHtml(`Review of ${name}${m.round ? `, ${m.round}` : ''} (${m.editionId})`)}</title>`,
    `<style>${STYLE}${sharedScale(m.widths)}</style>`,
    '</head>',
    '<body>',
    `<a class="skip" href="#page-1">Skip to the pictures</a>`,
    '<div class="sheet">',
    `<header class="cover${m.note || m.round ? '' : ' plain'}">`,
    '<div class="intro">',
    `<p class="label">Website review, ${escapeHtml(madeOn(m.createdAt))}</p>`,
    `<h1>${escapeHtml(name)}</h1>`,
    ...(m.round ? [`<p class="round" dir="auto">${escapeHtml(m.round)}</p>`] : []),
    ...(m.note
      ? [
          `<section class="note" id="note" aria-labelledby="note-title"><h2 class="label" id="note-title">From the designer</h2><p dir="auto">${escapeHtml(m.note)}</p></section>`
        ]
      : []),
    '</div>',
    '<div class="about">',
    `<dl class="facts"><div class="scope"><dt>Pictured</dt><dd>${pages} ${several ? 'pages' : 'page'} at ${sizes} ${m.widths.length > 1 ? 'sizes' : 'size'}</dd></div><div><dt>Reference</dt><dd><code>${id}</code></dd></div></dl>`,
    `<p class="static" role="note"><strong>Pictures, not the live website.</strong> ${escapeHtml(REVIEW_SHEET_NOTE)}</p>`,
    '</div>',
    contents,
    '</header>',
    '<main>'
  ].join('\n');
  // The captures run page by page, each page at every width in order (the manifest is checked to say so).
  const n = m.widths.length;
  const widest = Math.max(...m.widths.map((w) => w.width));
  // On a phone the narrowest picture is the one that can be read without zooming, and it comes last when the widths
  // run widest first: the page head offers a way straight to it there.
  const near = m.widths.reduce((at, w, j) => (w.width < m.widths[at].width ? j : at), 0);
  for (const [i, p] of m.routes.entries()) {
    const title = titleOf(p);
    const next = m.routes[i + 1];
    // On from the page, offered where its pictures start (to pass a long run of them) and again after its text.
    const onward = next
      ? `<a class="on" href="#page-${i + 2}">Next page: ${escapeHtml(titleOf(next))}</a>`
      : '<a class="on" href="#reply">When you reply</a>';
    const nearest =
      near > 0 && m.captures[i * n + near].status === 'captured'
        ? `<a class="near" href="#page-${i + 1}-w${near + 1}">${escapeHtml(m.widths[near].label)} picture</a> `
        : '';
    yield `\n<section class="page" id="page-${i + 1}" aria-labelledby="page-${i + 1}-title"><div class="page-head">${several ? `<p class="label">Page ${i + 1} of ${pages}</p>` : ''}<h2 id="page-${i + 1}-title">${escapeHtml(title)}</h2>${p.draft ? draft : ''}<code class="route" title="Address">${escapeHtml(p.route)}</code><p class="jump">${nearest}<a href="#text-${i + 1}">Page text</a>${several ? ` ${onward}` : ''}</p></div><div class="shots">`;
    for (const [j, w] of m.widths.entries())
      yield await figure(`page-${i + 1}-w${j + 1}`, m.captures[i * n + j], w.label, widest, title, several, picture);
    // After the last page's text the reply comes next anyway, so only the way back to the list is offered there.
    const end = several ? `<p class="page-end">${next ? `${onward} ` : ''}<a href="#pages">All pages</a></p>` : '';
    yield `</div>${await pageCopy(i + 1, title, m.captures.slice(i * n, i * n + n), m.widths, onward, readCopy)}${end}</section>\n`;
  }
  // What a comment needs to name: the page and the size, whichever there is more than one of.
  const about = [several ? 'which page' : '', n > 1 ? 'which size' : ''].filter(Boolean).join(' and ');
  const steps = [
    ...(m.note ? ['Answer <a href="#note">the designer’s note</a>.'] : []),
    ...(about ? [`For each comment, say ${about} it is about.`] : []),
    'Include this reference, so your notes are matched to exactly these pictures:'
  ];
  yield [
    '</main>',
    '<footer class="close" id="reply">',
    '<section class="reply" aria-labelledby="reply-title">',
    '<h2 id="reply-title">When you reply</h2>',
    '<p>Reply to the email or message that brought you this review.</p>',
    steps.length > 1 ? `<ol class="steps">${steps.map((step) => `<li>${step}</li>`).join('')}</ol>` : `<p>${steps[0]}</p>`,
    `<p><code class="ref">${id}</code></p>`,
    '</section>',
    '<section class="record" aria-labelledby="record-title">',
    '<h2 class="label" id="record-title">Technical record</h2>',
    `<dl><div><dt>Made</dt><dd>${escapeHtml(madeAt(m.createdAt))}</dd></div><div><dt>Project revision</dt><dd>${m.revision}</dd></div><div><dt>Content digest</dt><dd><code>${escapeHtml(m.contentDigest)}</code></dd></div></dl>`,
    '<p>The digest identifies exactly what this file holds.</p>',
    '</section>',
    '</footer>',
    '</div>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}

/**
 * Write the sheet to `file` through a temporary file beside it, so a reader never sees half of one. `fresh` means the
 * name was chosen here, not confirmed in the chooser: the file is then put in place only if nothing has that name by
 * then ('taken' otherwise, with nothing replaced). Nothing is put in place once `stillOpen` says no ('closed'); a
 * picture that fails its check stops the write with nothing put in place.
 */
export async function writeReviewSheet(
  file: string,
  chunks: AsyncIterable<string>,
  opts: { fresh: boolean; stillOpen: () => boolean }
): Promise<'written' | 'taken' | 'closed'> {
  const dir = dirname(file);
  const tmp = join(dir, `.${randomBytes(6).toString('hex')}.tmp`);
  // Removed at the end only once it is this write's own (a name taken by something else is left alone).
  let made = false;
  try {
    const handle = await fs.open(tmp, 'wx');
    made = true;
    try {
      // writeFile writes the whole chunk, from where the last one ended.
      for await (const chunk of chunks) await handle.writeFile(chunk);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!opts.stillOpen()) return 'closed';
    if (opts.fresh) {
      // A second name for the finished file, which fails rather than replace one that appeared since.
      try {
        await fs.link(tmp, file);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return 'taken';
        // A drive with no second names for a file (FAT, exFAT, some shares): the name is looked at once more, then taken.
        if (
          await fs.lstat(file).then(
            () => true,
            () => false
          )
        )
          return 'taken';
        if (!opts.stillOpen()) return 'closed';
        await fs.rename(tmp, file);
      }
    } else {
      const closed = new Error('closed');
      try {
        // Looked at again before each try (Windows can hold the old file a moment).
        await renameReplacing(tmp, file, { rename: (a, b) => (opts.stillOpen() ? fs.rename(a, b) : Promise.reject(closed)) });
      } catch (e) {
        if (e === closed) return 'closed';
        throw e;
      }
    }
    await syncDir(dir).catch(() => undefined);
    return 'written';
  } finally {
    if (made) await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}
