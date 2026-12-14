// Deleting a page whose old address still works (#5939): an unlinked page is exported, moved and exported again, then
// deleted through the Pages menu. The confirmation must name its old address, send it nowhere until the author says,
// and offer to keep the address it has now. Each outcome is exported and its URLs are visited on a static host under a
// sub-path: both let go, then both sent to a named page. Undo must bring the page and its redirects back each time.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { answerChoosers, createProject, eventually, launch, scratch, step, withTimeout } from './harness.mjs';

const OLD = '/submissions/pitch-a-feature/';
const NOW = '/contributors/pitch-a-feature/';
const ABOUT_HEADING = 'A small studio with a long view';

const { WORK, cleanup } = scratch('delete-page-addresses');
const { app, win, errors } = await launch(WORK);

/** A static host that keeps its address between exports, serving the latest one under /notebook/. */
let root = null;
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://host');
  let file = root && pathname.startsWith('/notebook/') && !pathname.includes('..') ? join(root, pathname.slice('/notebook/'.length)) : null;
  if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!file || !existsSync(file)) return void res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

/** Where a visitor without JavaScript who opens `route` ends up: the address, its status and its main heading. */
async function visit(route) {
  let url = `${ORIGIN}/notebook${route}`;
  for (let hops = 0; hops < 5; hops++) {
    const res = await fetch(url);
    const html = await res.text();
    const next = html.match(/http-equiv="refresh"[^>]*content="[^"]*url=([^"]+)"/i)?.[1];
    if (!next) {
      const at = new URL(url).pathname.slice('/notebook'.length);
      return { at, status: res.status, heading: html.match(/<h1[^>]*>([^<]*)</)?.[1].trim() ?? null };
    }
    url = new URL(next, url).href;
  }
  throw new Error(`${route} never arrives`);
}

const snapshot = () => win.evaluate(() => window.builder.project.snapshot());
async function apply(operations, label) {
  const r = await win.evaluate(([operations, label]) => window.builder.project.apply({ operations }, { label }), [operations, label]);
  assert.equal(r.ok, true, `${label}: ${r.error?.message}`);
}
async function publish() {
  const out = await withTimeout(
    win.evaluate(() => window.builder.project.exportStatic()),
    300000,
    'Export'
  );
  assert.equal(out.ok, true, `the export succeeds: ${out.message} ${out.warnings?.join(' ')}`);
  root = out.path;
}
const modal = win.locator('.modal');
async function openDelete() {
  await win.locator('.side-panel .list-item', { hasText: 'Pitch a feature' }).hover();
  await win.locator('[aria-label="Pitch a feature options"]').click();
  await win.getByRole('menuitem', { name: 'Delete page…' }).click();
  await modal.waitFor();
}
async function confirmDelete() {
  await modal.getByRole('button', { name: 'Delete page' }).click();
  await modal.waitFor({ state: 'detached' });
  await eventually(async () => assert.equal(Object.hasOwn((await snapshot()).state.pages, 'pg_pitch'), false));
}

try {
  await createProject(win, { name: 'Journal', parentDir: join(WORK, 'sites'), starter: 'business', sampleImages: false });
  const exportsDir = join(WORK, 'exports');
  mkdirSync(exportsDir, { recursive: true });
  await answerChoosers(
    app,
    Array.from({ length: 5 }, () => ({ dialog: 'open', selection: 'folder', paths: [exportsDir] }))
  );

  step('a page exported, moved, and exported again: both addresses reach it');
  await apply(
    [
      { type: 'site.update', baseUrl: 'https://example.test/notebook/' },
      { type: 'page.create', pageId: 'pg_pitch', title: 'Pitch a feature', route: OLD }
    ],
    'Add the page'
  );
  await publish();
  await apply([{ type: 'page.update', pageId: 'pg_pitch', route: NOW }], 'Move the page');
  await publish();
  for (const route of [OLD, NOW])
    assert.deepEqual(await visit(route), { at: NOW, status: 200, heading: null }, `${route} reaches the page`);
  const { site } = (await snapshot()).state;
  assert.deepEqual(site.redirects, [{ from: OLD, pageId: 'pg_pitch' }]);

  step('the confirmation names the old address and waits for the author to say what happens to it');
  await openDelete();
  assert.match(await modal.innerText(), /An old address opens this page\s+\/submissions\/pitch-a-feature\//);
  const button = modal.getByRole('button', { name: 'Delete page' });
  assert.equal(await button.isDisabled(), true, 'nothing is chosen for the author');
  assert.match(await modal.getByRole('status').last().innerText(), /Choose what happens to its old address/);

  step('let go: both addresses stop working, and Undo brings the redirect back');
  await modal.getByRole('radio', { name: 'Stop keeping it' }).check();
  await confirmDelete();
  await publish();
  for (const route of [OLD, NOW]) assert.equal((await visit(route)).status, 404, `${route} is gone`);
  assert.equal((await win.evaluate(() => window.builder.project.undo())).ok, true);
  assert.deepEqual((await snapshot()).state.site, site);

  step('sent on: both addresses reach the page named');
  await openDelete();
  await modal.getByRole('radio', { name: 'Send it to another page' }).check();
  assert.equal(await button.isDisabled(), true, 'the page is the author’s to name');
  await modal.getByRole('checkbox', { name: `Keep ${NOW} working` }).check();
  await modal.getByRole('combobox', { name: 'Send visitors to' }).selectOption({ label: 'About' });
  await confirmDelete();
  await publish();
  for (const route of [OLD, NOW]) assert.deepEqual(await visit(route), { at: '/about/', status: 200, heading: ABOUT_HEADING });
  assert.equal((await win.evaluate(() => window.builder.project.undo())).ok, true);
  assert.deepEqual((await snapshot()).state.site, site);
  await publish();
  for (const route of [OLD, NOW])
    assert.deepEqual(await visit(route), { at: NOW, status: 200, heading: null }, `${route} reaches the page again`);

  assert.deepEqual(errors, [], 'no uncaught errors in the editor');
} finally {
  server.close();
  await app.close();
}

cleanup();
console.log('\ndelete-page-addresses: passed');
