/**
 * The Studio Help reader (#5809) in a real browser, with the editor's stylesheets and the app's own section reader
 * behind a stand-in bridge, under React's StrictMode: it opens on the topics or at a section, however far down that is;
 * links, Back and Escape go where they say with focus following; an answer another has overtaken is dropped; a page
 * that isn't there, Help that can't be read and words not yet translated each say so; and it only ever lists and reads.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'http://help-reader.test';
const src = (path: string) => JSON.stringify(resolve('src', path));

const ENTRY = `
import ${src('renderer/src/styles/index.css')};
import { createElement as h, Fragment, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { listHelpSections, readHelpSection } from ${src('shared/help-docs/reader')};
import { HelpReader } from ${src('renderer/src/components/StudioHelp')};
import { ConfirmHost } from ${src('renderer/src/components/ConfirmDialog')};
import { followEditorLocale, setEditorLocale } from ${src('renderer/src/lib/i18n')};
import { useStore } from ${src('renderer/src/store')};

const section = (ref, heading, markdown, destinations = []) => ({ ref, anchor: ref.split('#')[1] ?? null, heading, markdown, text: markdown, destinations });
const filler = Array.from({ length: 30 }, (_, i) => 'Paragraph ' + (i + 1) + ' of the opening.').join('\\n\\n');
const content = { locales: [
  { locale: 'en', articles: [
    { id: 'a.one', title: 'First topic', summary: 'One.', sections: [
      section('a.one', 'First topic', 'See [the far part](help:a.one#far), [the other topic](help:b.two#part), [a page that went](help:b.two#gone) or [the website](https://example.com/guide).\\n\\n' + filler),
      section('a.one#far', 'The far part', 'Far down. Back to [the start](help:a.one).', ['import.wordpress']),
      section('a.one#last', 'The last part', filler)
    ] },
    { id: 'b.two', title: 'Second topic', summary: 'Two.', sections: [
      section('b.two#part', 'A part', 'Words of the part.'),
      section('b.two#end', 'The end', 'Words of the end.')
    ] }
  ] },
  { locale: 'ar', articles: [
    { id: 'b.two', title: 'الموضوع الثاني', summary: '٢', sections: [section('b.two#part', 'جزء', 'كلمات الجزء.')] }
  ] }
] };
window.calls = [];
window.broken = false;
window.held = null;
const answer = async (make) => {
  if (window.held) await new Promise((go) => window.held.push(go));
  return window.broken ? { status: 'unavailable' } : make();
};
answers['help.list'] = (locale) => answer(() => ({ status: 'ok', sections: listHelpSections(content, locale) }));
answers['help.read'] = (ref, locale) => answer(() => {
  const r = readHelpSection(content, ref, locale);
  return r.status === 'ok' ? r : { status: 'missing', ref };
});
followEditorLocale();
window.setLocale = setEditorLocale;
window.openHelp = (ref) => useStore.setState({ modal: { kind: 'help', ref } });
window.closeHelp = () => useStore.setState({ modal: null });
function App() {
  const modal = useStore((s) => s.modal);
  return h(Fragment, null, h('button', { id: 'opener', onClick: () => window.openHelp() }, 'Open Help'), modal?.kind === 'help' && h(HelpReader, { start: modal.ref }), h(ConfirmHost));
}
createRoot(document.getElementById('root')).render(h(StrictMode, null, h(App)));
window.ready = true;
`;

/** The preload bridge: every call is recorded by its path, and one with no answer here resolves to nothing. */
const BRIDGE = `
  const answers = {};
  const any = (path) => new Proxy(function () {}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : key === 'platform' ? 'darwin' : any(path ? path + '.' + key : key)),
    apply: (_, __, args) => {
      if (path === 'on') return () => {};
      (window.calls ||= []).push([path, ...args]);
      return Promise.resolve(answers[path] ? answers[path](...args) : undefined);
    }
  });
  window.answers = answers;
  window.builder = any('');
`;

async function bundle(): Promise<Map<string, string | Uint8Array>> {
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: Object.fromEntries(
        ['shared', 'engine', 'generator', 'pipeline', 'catalogue', 'agent', 'runtime'].map((n) => [`@${n}`, resolve('src', n)])
      )
    },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'help-reader',
        enforce: 'pre',
        resolveId: (id) => (id === '\0entry' ? id : null),
        load: (id) => (id === '\0entry' ? ENTRY : null)
      }
    ],
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: '\0entry',
        output: {
          format: 'es',
          entryFileNames: 'app.js',
          assetFileNames: 'assets/[name][extname]',
          chunkFileNames: 'chunks/[name]-[hash].js'
        }
      }
    }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const files = new Map<string, string | Uint8Array>();
  for (const o of (Array.isArray(out) ? out[0] : out).output) files.set(o.fileName, o.type === 'chunk' ? o.code : o.source);
  return files;
}

const TYPES: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };

describe.skipIf(!browserInstalled)('the Studio Help reader', { timeout: 30_000 }, () => {
  let browser: Browser;
  let files: Map<string, string | Uint8Array>;
  let context: BrowserContext;
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    [files, browser] = await Promise.all([bundle(), chromium.launch({ headless: true })]);
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(async () => {
    errors = [];
    context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    context.setDefaultTimeout(5_000);
    page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const sheets = [...files.keys()].filter((f) => f.endsWith('.css'));
    await page.route(`${SITE}/**`, (route) => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (!path)
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><html lang="en" dir="ltr"><meta charset="utf-8">${sheets.map((s) => `<link rel="stylesheet" href="/${s}">`).join('')}<body><div id="root"></div><script>${BRIDGE}</script><script type="module" src="/app.js"></script>`
        });
      const body = files.get(path);
      return body === undefined
        ? route.fulfill({ status: 404 })
        : route.fulfill({ contentType: TYPES[path.split('.').pop()!] ?? 'application/octet-stream', body: Buffer.from(body) });
    });
    await page.goto(`${SITE}/`);
    await page.waitForFunction('window.ready === true');
  });
  afterEach(async () => {
    // Help is only ever listed and read: never searched, nor anything else of the app's asked for by it.
    const asked = await page.evaluate<string[][]>('window.calls');
    expect(asked.map(([path]) => path).filter((p) => /^(help|ai|edit|project)\./.test(p) && !/^help\.(list|read)$/.test(p))).toEqual([]);
    await context.close();
    expect(errors).toEqual([]);
  });

  const help = () => page.getByRole('dialog', { name: 'Studio Help' });
  const link = (name: string) => help().getByRole('link', { name, exact: true });
  const focused = () => page.evaluate<string>('document.activeElement?.textContent ?? ""');
  const openHelp = (ref?: string) => page.evaluate(`window.openHelp(${JSON.stringify(ref)})`);
  const scrolled = () => page.evaluate<number>(`document.querySelector('.modal-body').scrollTop`);
  /** How far a heading sits under the top of the scrolled page. */
  const fromTop = (heading: string) =>
    page.evaluate<number>(
      `(() => { const b = document.querySelector('.modal-body'); const h = [...b.querySelectorAll('h3, h4')].find((x) => x.textContent === ${JSON.stringify(heading)}); return h.getBoundingClientRect().top - b.getBoundingClientRect().top; })()`
    );
  const landedOn = async (heading: string) => {
    await expect.poll(focused).toBe(heading);
    const top = await fromTop(heading);
    expect(top, heading).toBeGreaterThanOrEqual(0);
    expect(top, heading).toBeLessThan(60);
  };

  it('opens on the topics, and goes to an article, a section below the fold, and back to each place and link', async () => {
    await page.locator('#opener').click();
    await expect.poll(focused).toBe('First topic');
    expect(await help().getByRole('link').allInnerTexts()).toEqual([
      'First topic',
      'The far part',
      'The last part',
      'Second topic',
      'A part',
      'The end'
    ]);
    // Nothing is behind the topics, so no way back is drawn.
    expect(await help().getByRole('button').count()).toBe(1);

    await link('First topic').click();
    await expect.poll(focused).toBe('First topic');
    await help().getByRole('heading', { level: 3, name: 'First topic' }).waitFor();
    expect(await scrolled()).toBe(0);
    // An article's editor destinations are for a later change: nothing of them is drawn.
    expect(await help().innerText()).not.toContain('import.wordpress');

    await link('the far part').click();
    await landedOn('The far part');
    expect(await scrolled()).toBeGreaterThan(300);

    await link('the start').click();
    await landedOn('First topic');
    await help().getByRole('button', { name: 'Back' }).click();
    await expect.poll(focused).toBe('the start');
    expect(await scrolled()).toBeGreaterThan(300);
    await help().getByRole('button', { name: 'Back' }).click();
    await expect.poll(focused).toBe('the far part');
    expect(await scrolled()).toBe(0);
    await help().getByRole('button', { name: 'Back' }).click();
    await expect.poll(focused).toBe('First topic');
    await help().getByRole('link', { name: 'The last part' }).waitFor();

    await page.keyboard.press('Escape');
    await help().waitFor({ state: 'detached' });
    await expect.poll(() => page.evaluate('document.activeElement?.id')).toBe('opener');
  });

  it('opens straight at a section, with all the topics as the way on', async () => {
    await page.locator('#opener').focus();
    await openHelp('a.one#far');
    await landedOn('The far part');
    expect(await help().getByRole('button', { name: 'Back' }).count()).toBe(0);
    await help().getByRole('button', { name: 'All topics' }).click();
    await link('Second topic').waitFor();
    await help().getByRole('button', { name: 'Close' }).click();
    await expect.poll(() => page.evaluate('document.activeElement?.id')).toBe('opener');
    // Opened again with its code already here, it lands as it did the first time.
    await openHelp('b.two');
    await landedOn('Second topic');
  });

  it('asks before opening a website, and Escape answers that question alone', async () => {
    await openHelp('a.one');
    await link('the website').click();
    const question = page.getByRole('dialog', { name: 'Open this link in your browser?' });
    await question.waitFor();
    expect(await question.innerText()).toContain('https://example.com/guide');
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'detached' });
    await expect.poll(focused).toBe('the website');
    expect(await page.evaluate<string[][]>('window.calls')).not.toContainEqual(['app.openExternal', 'https://example.com/guide']);
    await link('the website').click();
    await question.getByRole('button', { name: 'Open in browser' }).click();
    await expect.poll(() => page.evaluate<string[][]>('window.calls')).toContainEqual(['app.openExternal', 'https://example.com/guide']);
    // A reader that closes with its question up takes the question with it.
    await link('the website').click();
    await question.waitFor();
    await page.evaluate('window.closeHelp()');
    await question.waitFor({ state: 'detached' });
    expect(await page.getByRole('dialog').count()).toBe(0);
  });

  it('says a page isn’t in Help, and Back returns to the link', async () => {
    await openHelp('a.one');
    await link('a page that went').click();
    await expect.poll(focused).toBe('This page isn’t in Help');
    await help().getByRole('button', { name: 'Back' }).click();
    await expect.poll(focused).toBe('a page that went');
    await page.evaluate('window.closeHelp()');
    for (const ref of ['gone.article', 'a.one#gone', '../../package.json']) {
      await openHelp(ref);
      await expect.poll(focused, ref).toBe('This page isn’t in Help');
      expect(await help().innerText(), ref).not.toContain(ref);
      await page.evaluate('window.closeHelp()');
    }
  });

  it('says Help can’t be opened, and Try again opens the page asked for', async () => {
    await page.evaluate('window.broken = true');
    await openHelp('a.one#far');
    await expect.poll(focused).toBe('Help can’t be opened');
    await page.evaluate('window.broken = false');
    await help().getByRole('button', { name: 'Try again' }).click();
    await landedOn('The far part');
  });

  it('keeps the page shown until the next has been read, and drops an answer another has overtaken', async () => {
    await openHelp('a.one');
    await link('the other topic').waitFor();
    await page.evaluate('window.held = []');
    await link('the other topic').click();
    await link('the other topic').click();
    await expect.poll(() => page.evaluate('window.held.length')).toBeGreaterThan(0);
    await help().getByRole('heading', { name: 'First topic' }).waitFor();
    await link('the far part').click();
    await expect.poll(() => page.evaluate('document.querySelector(".help-body").ariaBusy')).toBe('true');
    // Answered in any order, the last page asked for is the one shown.
    await page.evaluate('(() => { const all = window.held; window.held = null; all.reverse().forEach((go) => go()); })()');
    await landedOn('The far part');
    await expect.poll(() => page.evaluate('document.querySelector(".help-body").ariaBusy')).toBe('false');
    // One step back is the page they were followed from, and one more is all the topics.
    await help().getByRole('button', { name: 'Back' }).click();
    await expect.poll(focused).toBe('the far part');
    await help().getByRole('button', { name: 'All topics' }).waitFor();
    expect(await help().getByRole('button', { name: 'Back' }).count()).toBe(0);
  });

  it('reads right to left in Arabic, with what isn’t translated in English and saying so', async () => {
    await openHelp('b.two#part');
    await expect.poll(focused).toBe('A part');
    // The language changes under the open reader: it stays on the section, in the words it has.
    await page.evaluate('window.setLocale("ar")');
    const arabic = page.getByRole('dialog', { name: 'مساعدة Studio' });
    await arabic.getByRole('heading', { name: 'جزء' }).waitFor();
    await arabic.getByText('لم تُترجم بعض أجزاء هذا الموضوع بعد', { exact: false }).waitFor();
    const shown = await page.evaluate(
      `[...document.querySelectorAll('.help-article section')].map((s) => [s.lang, getComputedStyle(s).direction])`
    );
    expect(shown).toEqual([
      ['', 'rtl'],
      ['en', 'ltr']
    ]);
    await arabic.getByRole('button', { name: 'كل المواضيع' }).click();
    await arabic.getByRole('link', { name: 'الموضوع الثاني' }).waitFor();
    const untranslated = arabic.getByRole('link', { name: 'First topic' });
    expect(await untranslated.getAttribute('lang')).toBe('en');
    await untranslated.click();
    await arabic.getByText('لم يُترجم هذا الموضوع بعد', { exact: false }).waitFor();
    await page.evaluate('window.setLocale("en")');
  });

  it('fits a narrow window, with nothing cut off sideways, in light and dark', async () => {
    await page.setViewportSize({ width: 420, height: 560 });
    for (const appearance of ['light', 'dark']) {
      await page.evaluate(`document.documentElement.dataset.appearance = ${JSON.stringify(appearance)}`);
      await openHelp('a.one#far');
      await landedOn('The far part');
      const box = (await help().boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(420);
      expect(
        await page.evaluate(`(() => { const b = document.querySelector('.modal-body'); return b.scrollWidth - b.clientWidth; })()`)
      ).toBe(0);
      await page.evaluate('window.closeHelp()');
      await help().waitFor({ state: 'detached' });
    }
  });
});
