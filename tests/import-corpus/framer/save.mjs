// Saves the Hillside Notes site published on Framer (#5594) for the import corpus. Run from the repository:
//   node tests/import-corpus/framer/save.mjs
// It fetches each page in PAGES from the framer.app address, and every picture on framerusercontent.com that a page
// names in an <img>'s src or srcset or a CSS url(), each size Framer offers, into site/: each file under the address it
// came from, `<host>/<path>`, as tests/unit/helpers/import-harness-address.ts reads a saved site. Each is fetched with
// the Accept header the app sends for its kind, since Framer's CDN picks a picture's format by it: a `.jpg` or `.png`
// comes as AVIF. A page's address has no extension, so the page is saved as `<path>.html`, and a picture sent with a
// type its name doesn't say, or a redirect, is named in site/addresses.json with the type it came with. Its scripts and fonts are
// left out: Import reads neither, so they answer 404. Framer may answer a page's first fetch with a short copy while it
// renders the page, so a page is fetched again until its reply holds the whole page.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, 'site');
const ORIGIN = 'https://sparkly-decisions-965422.framer.app';
/** The pages saved: the home page, the About page and four articles that cover the reference's formatting. */
const PAGES = ['/', '/about', '/blog/spring-planting', '/blog/seed-swap', '/blog/garden-notes-arabic', '/blog/planting-day-video'];
/** A reply this short is Framer's copy of a page it hasn't finished rendering. */
const WHOLE = 60_000;

/** The Accept headers the app sends: src/main/web-page/fetch.ts for a page, src/main/sources/fetch-image.ts for a picture. */
const ACCEPT = {
  page: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.1',
  picture: 'image/avif,image/webp,image/svg+xml,image/*;q=0.9,*/*;q=0.5'
};
/** The type the harness sends a saved file with, by its name's extension (TYPES in import-harness-address.ts). */
const TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic'
};
const typeByName = (url) => TYPES[extname(new URL(url).pathname).toLowerCase()];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A file's bytes, or the redirect it answers with (Framer sends some pictures on to /assets/). */
async function fetchOne(url, kind) {
  const res = await fetch(url, { redirect: 'manual', headers: { accept: ACCEPT[kind] } });
  if ([301, 302, 303, 307, 308].includes(res.status)) return { redirect: res.headers.get('location'), status: res.status };
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
  return { body: Buffer.from(await res.arrayBuffer()), type: (res.headers.get('content-type') ?? '').split(';')[0].trim() };
}

async function get(url) {
  const r = await fetchOne(url, 'page');
  if (!r.body) throw new Error(`${url} redirects to ${r.redirect}`);
  return r.body;
}

async function page(address) {
  for (let tries = 0; tries < 6; tries++) {
    const body = await get(address);
    if (body.length >= WHOLE) return body.toString('utf8');
    await sleep(5000);
  }
  throw new Error(`${address} never answered with the whole page`);
}

/** Where a file from `url` is saved: `<host>/<path>`, its last part percent-encoded with its query. */
function placeOf(url) {
  const u = new URL(url);
  const parts = u.pathname.split('/').filter(Boolean);
  const name = encodeURIComponent(decodeURIComponent(parts.pop() ?? 'index.html') + u.search);
  return join(site, u.host, ...parts, name);
}

const unescape = (s) => s.replaceAll('&amp;', '&');

/** The pictures `html` names on framerusercontent.com, by their whole addresses. */
function pictures(html) {
  const found = new Set();
  const add = (u) => {
    const url = unescape(u.trim());
    if (/^https:\/\/framerusercontent\.com\/images\//.test(url)) found.add(url);
  };
  for (const m of html.matchAll(/\ssrc="([^"]+)"/g)) add(m[1]);
  for (const m of html.matchAll(/\ssrcset="([^"]+)"/g)) for (const c of m[1].split(',')) add(c.trim().split(/\s+/)[0]);
  for (const m of html.matchAll(/url\(\s*['"]?(https:\/\/framerusercontent\.com\/images\/[^'")\s]+)/g)) add(m[1]);
  return found;
}

rmSync(site, { recursive: true, force: true });
const named = {};
const all = new Set();
for (const path of PAGES) {
  const address = new URL(path, ORIGIN).href;
  const html = await page(address);
  const file = path === '/' ? join(site, new URL(ORIGIN).host, 'index.html') : join(site, new URL(ORIGIN).host, `${path.slice(1)}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  if (path !== '/') named[address] = { file: file.slice(site.length + 1).split('\\').join('/') };
  for (const p of pictures(html)) all.add(p);
  console.log(`${address}: ${html.length} characters`);
}
const queue = [...all].sort();
let saved = 0;
for (let url = queue.shift(); url; url = queue.shift()) {
  const r = await fetchOne(url, 'picture');
  if (r.redirect) {
    named[url] = { redirect: r.redirect, status: r.status };
    queue.push(new URL(r.redirect, url).href);
    continue;
  }
  const file = placeOf(url);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, r.body);
  if (r.type !== typeByName(url)) named[url] = { file: file.slice(site.length + 1).split('\\').join('/'), type: r.type };
  saved++;
}
writeFileSync(join(site, 'addresses.json'), `${JSON.stringify(named, null, 2)}\n`);
console.log(`${PAGES.length} pages and ${saved} picture files saved in ${site}`);
