/**
 * A website folder's linked photo after its import (#5976), as the exported page shows it in a real browser: a click, and
 * Enter from the keyboard, go to the page the old site's link went to, at the address that page has now, and the photo
 * beside it that was no link still opens full size.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AssetRecord } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { generateProject } from '@generator/index';
import { applyOperations } from '@pipeline/apply';
import { readStaticSite } from '../../src/main/posts-import/static-site';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { renderRoute } from './fixtures/render-route';
import { routeCss } from './fixtures/route-css';

const ORIGIN = 'http://pottery.test';
const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#8a9"/></svg>';

describe.skipIf(!existsSync(chromium.executablePath()))('an imported photo that was a link', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'picture-links-')));
  let browser: Browser;
  let html: string;

  beforeAll(async () => {
    const write = (rel: string, data: string | Buffer) => {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), data);
    };
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    write('index.html', '<html><head><title>Pottery</title></head><body><h1>Pottery</h1><p>Welcome.</p></body></html>');
    write('open-studio.html', '<html><head><title>Open studio</title></head><body><h1>Open studio</h1><p>Book.</p></body></html>');
    write(
      'classes/kiln.html',
      `<html><head><title>Kiln</title></head><body><h1>Kiln</h1><p>Fire a pot.</p>
<a href="../open-studio.html"><img src="../media/kiln.jpg" alt="Book an open studio session"></a><img src="../media/wheel.jpg" alt="The wheel"></body></html>`
    );
    write('media/kiln.jpg', jpeg);
    write('media/wheel.jpg', jpeg);

    const state = createStarterState('blank', 'Pottery', false);
    const plan = selectPlan(planPostImport(state, await readStaticSite(root, {}), '2026-12-14'), 'skip');
    const assets = plan.media.map((m, i): AssetRecord => ({
      id: `a_photo${i}`,
      name: m.key,
      file: `static/assets/photo${i}-1a2b3c4d.jpg`,
      mime: 'image/jpeg',
      bytes: 10,
      hash: `h${i}`,
      kind: 'image',
      width: 400,
      height: 300,
      createdAt: '2026-01-01T00:00:00.000Z'
    }));
    const added = applyOperations(state, planOperations(plan, new Map(plan.media.map((m, i) => [m.key, assets[i].id])), assets)).state;
    const booking = Object.values(added.pages).find((p) => p.title === 'Open studio')!;
    // The booking page moves after the import: the photo's link goes with it.
    const moved = applyOperations(added, [{ type: 'page.update', pageId: booking.id, route: '/book/studio/' }]).state;
    const files = generateProject(moved);
    const css: string[] = [];
    const body = await renderRoute(files, 'src/routes/classes/kiln/+page.svelte', { css });
    const sheets = ['tokens', 'theme', 'components', 'site'].map((f) => files.get(`src/lib/siteorigin/styles/${f}.css`) ?? '');
    html = `<!doctype html><html lang="en"><head><style>${[...sheets, routeCss(files), ...css].join('\n')}</style></head><body>${body}</body></html>`;
    browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function open() {
    const page = await browser.newPage();
    await page.route('**/*', (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== ORIGIN) return route.abort();
      if (pathname === '/classes/kiln/') return route.fulfill({ contentType: 'text/html', body: html });
      if (pathname === '/book/studio/') return route.fulfill({ contentType: 'text/html', body: '<h1>Open studio</h1>' });
      return route.fulfill({ contentType: 'image/svg+xml', body: PHOTO });
    });
    await page.goto(`${ORIGIN}/classes/kiln/`);
    return page;
  }

  it('goes to the page when it is clicked', async () => {
    const page = await open();
    await page.getByRole('img', { name: 'Book an open studio session' }).click();
    await page.waitForURL(`${ORIGIN}/book/studio/`);
    await page.close();
  });

  it('goes to the page on Enter, reached with Tab', async () => {
    const page = await open();
    const focused = page.locator('a:focus', { has: page.getByRole('img', { name: 'Book an open studio session' }) });
    for (let i = 0; i < 20 && !(await focused.count()); i++) await page.keyboard.press('Tab');
    expect(await focused.count()).toBe(1);
    await page.keyboard.press('Enter');
    await page.waitForURL(`${ORIGIN}/book/studio/`);
    await page.close();
  });

  it('leaves the photo that was no link opening full size', async () => {
    const page = await open();
    const viewer = page.locator('a.so-action--image');
    expect(await viewer.count()).toBe(1);
    expect(await viewer.getByRole('img', { name: 'The wheel' }).count()).toBe(1);
    expect(await viewer.getAttribute('href')).toMatch(/\/assets\/photo\d-1a2b3c4d\.jpg$/);
    await page.close();
  });
});
