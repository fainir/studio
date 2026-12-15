/**
 * The TikTok Pixel (#5790) on the published website, in a real headless Chromium: the published head of a site that
 * asks for consent, its banner as the layout writes it, and a stand-in for TikTok's code that reads the ttq queue as the
 * real one does (every call waiting on it in order, then each call as it is made), measures single-page application
 * pageviews itself (a page for each change of address through history), honours Cookie Consent Mode, and notes each call
 * with the page it was taken on. Nothing loads before the visitor accepts Marketing, Analytics alone included; then the
 * page they are on is counted once and each page moved to without a reload once more (the layout's page-change event
 * adds none), a sent form is SubmitForm named by the form alone, and a withdrawal revokes consent, drops what still waits
 * for it (the pixel its code would set up included), and clears its cookies and storage before the page reloads without it.
 */
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { publishedHead } from '@generator/index';
import { CONSENT_CSS, CONSENT_PURPOSES_BANNER, CONSENT_PURPOSES_CSS, CONSENT_SETTINGS } from '@generator/privacy-consent';
import { FORM_SUBMITTED_EVENT, PAGE_CHANGE_EVENT } from '@shared/integrations';
import { builtInVisitorText } from '@shared/visitor-text';

const browserInstalled = existsSync(chromium.executablePath());
/** A www host, as TikTok's code sets its cookies on the domain above it. */
const SITE = 'http://www.tt.test';
const ID = 'C4A1B2C3D4E5F6G7H8I9';
const SCRIPT = /^https:\/\/analytics\.tiktok\.com\/i18n\/pixel\/events\.js\?sdkid=C4A1B2C3D4E5F6G7H8I9&lib=ttq$/;

/**
 * TikTok's code as it reads its queue: the pixels `load` set up, each call already waiting, in order, then each call as
 * it is made. It counts a page for each change of address through history after that (its single-page application
 * measurement), sends nothing once consent is revoked, and notes each call with the page it was taken on, in the tab's
 * session so what it took just before a reload is still there after it. Loading sets its cookies and session storage.
 */
const CODE = `(() => {
  const log = () => JSON.parse(sessionStorage.getItem('ttlog') || '[]');
  const note = (c) => sessionStorage.setItem('ttlog', JSON.stringify([...log(), c]));
  const ttq = window[window.TiktokAnalyticsObject];
  let revoked = false;
  let last = location.pathname;
  const page = () => {
    if (revoked) return;
    last = location.pathname;
    note(['page', last]);
  };
  const take = (args) => {
    const [name, ...rest] = args;
    if (name === 'revokeConsent') revoked = true;
    if (name === 'grantConsent') revoked = false;
    if (name === 'revokeConsent' || name === 'grantConsent' || name === 'holdConsent') return note([name]);
    if (revoked) return;
    if (name === 'page') return page();
    note([name, ...rest, location.pathname]);
  };
  for (const id of Object.keys(ttq._i || {})) {
    note(['load', id, location.pathname]);
    for (const c of ['_ttp', 'ttcsid', 'ttcsid_' + id]) document.cookie = c + '=1; path=/; domain=.tt.test; max-age=3600';
    sessionStorage.setItem('tt_sessionId', '1');
  }
  const waiting = ttq.splice(0);
  ttq.push = (...calls) => calls.forEach(take);
  waiting.forEach(take);
  const changed = () => location.pathname !== last && page();
  for (const method of ['pushState', 'replaceState']) {
    const own = history[method];
    history[method] = function (...args) {
      const result = own.apply(this, args);
      changed();
      return result;
    };
  }
  addEventListener('popstate', changed);
})();`;

function site(): ProjectState {
  return applyOperations(createStarterState('blank', 'Riverside Studio', false), [
    { type: 'site.update', privacyConsent: true, integrations: { tiktokPixel: { pixelId: ID } } }
  ]).state;
}

const words = builtInVisitorText('en') as Record<string, string>;
const plain = (svelte: string) =>
  svelte.replace(/ lang=\{textLang\('\w+'\)\}/g, '').replace(/\{text\(\)\.(\w+)\}/g, (_, k: string) => words[k]);
/** A page that keeps the visitor (an unsent form, say) when a withdrawal reloads it. */
const STAYS = `<script>addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; });</script>`;
const page = (head: string, body = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title><style>${CONSENT_CSS}${CONSENT_PURPOSES_CSS}</style>\n${head}\n</head><body>${body}\n${plain(CONSENT_PURPOSES_BANNER)}\n<main id="main"><h1>Riverside</h1></main>\n${plain(CONSENT_SETTINGS)}</body></html>`;

describe.skipIf(!browserInstalled)('the TikTok Pixel on the published website', { timeout: 30_000 }, () => {
  let browser: Browser;
  let context: BrowserContext;
  let tab: Page;
  let head: string;
  let loads: number;
  let errors: string[];

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    head = publishedHead(site());
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  beforeEach(() => {
    loads = 0;
    errors = [];
  });
  afterEach(async () => {
    await context?.close();
    expect(errors).toEqual([]);
  });

  /** Opens the home page; TikTok's code arrives `delay` ms after it is asked for. */
  const open = async (options: { delay?: number; body?: string } = {}) => {
    context = await browser.newContext();
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(`${SITE}/**`, (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: page(head, options.body) })
    );
    // Nothing reaches TikTok: its code is the stand-in, and every other request is refused.
    await context.route(/^https:\/\//, async (route) => {
      if (!SCRIPT.test(route.request().url())) return route.abort();
      loads++;
      if (options.delay) await new Promise((done) => setTimeout(done, options.delay));
      await route.fulfill({ contentType: 'text/javascript', body: CODE }).catch(() => {});
    });
    await tab.goto(`${SITE}/`, { waitUntil: 'load' });
  };
  const calls = () => tab.evaluate<unknown[][]>(`JSON.parse(sessionStorage.getItem('ttlog') || '[]')`);
  const pages = async () => (await calls()).filter((c) => c[0] === 'page');
  const settle = () => tab.waitForTimeout(400);
  const answer = async (boxes: { Analytics?: boolean; Marketing?: boolean }) => {
    if ((await tab.getByRole('button', { name: 'Save choices' }).isVisible()) === false)
      await tab.getByRole('button', { name: 'Privacy settings' }).click();
    for (const [name, on] of Object.entries(boxes)) await tab.getByRole('checkbox', { name, exact: true }).setChecked(on);
    await tab.getByRole('button', { name: 'Save choices' }).click();
  };
  /** Moves to another page without a reload, as SvelteKit's router does, and tells of it as the layout does. */
  const move = (path: string) =>
    tab.evaluate(`(() => {
      history.pushState({}, '', ${JSON.stringify(path)});
      dispatchEvent(new CustomEvent(${JSON.stringify(PAGE_CHANGE_EVENT)}, { detail: { url: location.href, title: document.title } }));
    })()`);
  const cookies = () => tab.evaluate<string[]>(`document.cookie.split('; ').filter(Boolean).map((c) => c.split('=')[0]).sort()`);

  it('loads nothing before Marketing is accepted, Analytics alone included, then counts the page in view once and grants consent', async () => {
    await open();
    await settle();
    expect([loads, await calls(), await tab.evaluate('typeof window.ttq')]).toEqual([0, [], 'undefined']);
    await answer({ Analytics: true });
    await settle();
    expect([loads, await calls(), await tab.evaluate('typeof window.ttq')]).toEqual([0, [], 'undefined']);
    // A page moved to and a form sent before then tell it nothing either.
    await move('/about/');
    await tab.evaluate(`document.dispatchEvent(new CustomEvent(${JSON.stringify(FORM_SUBMITTED_EVENT)}, { detail: { form: 'contact' } }))`);
    await answer({ Marketing: true });
    await expect.poll(calls).toEqual([['load', ID, '/about/'], ['page', '/about/'], ['grantConsent']]);
    await settle();
    expect([loads, (await calls()).length]).toEqual([1, 3]);
    // Its consent methods are on its queue, as Cookie Consent Mode asks.
    expect(await tab.evaluate(`['holdConsent', 'grantConsent', 'revokeConsent'].every((m) => window.ttq.methods.includes(m))`)).toBe(true);
  });

  it('counts the first page and each page moved to without a reload exactly once', async () => {
    await open();
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await expect.poll(pages).toEqual([['page', '/']]);
    await move('/about/');
    await move('/contact/');
    await move('/');
    await tab.goBack();
    await expect.poll(pages).toHaveLength(5);
    await settle();
    expect(await pages()).toEqual([
      ['page', '/'],
      ['page', '/about/'],
      ['page', '/contact/'],
      ['page', '/'],
      ['page', '/contact/']
    ]);
  });

  it('counts the page in view once when the visitor moves on while its code loads', async () => {
    await open({ delay: 600 });
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await move('/about/');
    await expect.poll(pages).toEqual([['page', '/about/']]);
    await move('/contact/');
    await expect.poll(pages).toHaveLength(2);
    await settle();
    expect(await pages()).toEqual([
      ['page', '/about/'],
      ['page', '/contact/']
    ]);
  });

  it('records a sent form as SubmitForm named by the form, never with what the visitor typed', async () => {
    await open();
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await expect.poll(calls).toHaveLength(3);
    const reported = await tab.evaluate(`new Promise((done) => {
      const waits = [];
      document.dispatchEvent(new CustomEvent(${JSON.stringify(FORM_SUBMITTED_EVENT)}, {
        detail: { form: 'contact', email: 'visitor@example.com', fields: { message: 'Hello' }, waitUntil: (p) => waits.push(p) }
      }));
      Promise.all(waits).then(() => done(waits.length));
    })`);
    expect(reported).toBe(1);
    await expect.poll(calls).toHaveLength(4);
    expect((await calls()).slice(3)).toEqual([['track', 'SubmitForm', { description: 'contact' }, '/']]);
    expect(JSON.stringify(await calls())).not.toMatch(/visitor@example\.com|Hello/);
  });

  it('revokes consent on a withdrawal, clears its cookies and storage, and reloads without it', async () => {
    await open();
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await expect.poll(calls).toHaveLength(3);
    // Its cookies as its code sets them, others TikTok names on the host, and another app's.
    await tab.evaluate(`(() => {
      document.cookie = '_tt_enable_cookie=1; path=/; max-age=3600';
      document.cookie = 'ttclid=1; path=/; domain=.tt.test; max-age=3600';
      document.cookie = 'keep=1; path=/; max-age=3600';
      for (const key of ['tt_appInfo', 'tt_pixel_session_index', 'keep']) { localStorage.setItem(key, '1'); sessionStorage.setItem(key, '1'); }
    })()`);
    // Withdrawn on another page than the one it started on.
    await move('/about/');
    await expect.poll(calls).toHaveLength(4);
    expect(await cookies()).toEqual(['_tt_enable_cookie', '_ttp', 'keep', 'ttclid', 'ttcsid', `ttcsid_${ID}`]);
    await Promise.all([tab.waitForEvent('load'), answer({ Marketing: false })]);
    await settle();
    expect((await calls()).slice(4)).toEqual([['revokeConsent']]);
    expect(await cookies()).toEqual(['keep']);
    await tab.goto(`${SITE}/`, { waitUntil: 'load' });
    expect(await cookies()).toEqual(['keep']);
    expect(
      await tab.evaluate(
        `['tt_appInfo', 'tt_sessionId', 'tt_pixel_session_index', 'keep'].map((key) => [localStorage.getItem(key), sessionStorage.getItem(key)])`
      )
    ).toEqual([
      [null, null],
      [null, null],
      [null, null],
      ['1', '1']
    ]);
    expect([loads, await tab.evaluate('typeof window.ttq')]).toEqual([1, 'undefined']);
  });

  it('drops what still waits for it on a withdrawal in a page that stays, so its code sends nothing when it arrives', async () => {
    await open({ delay: 1000, body: STAYS });
    await tab.getByRole('button', { name: 'Accept all' }).click();
    // The page call and the yes wait on the queue.
    await expect.poll(() => tab.evaluate('window.ttq?.length')).toBe(2);
    const stayed = tab.waitForEvent('dialog').then((dialog) => dialog.dismiss());
    await answer({ Marketing: false });
    await stayed;
    // Moved on and a form sent meanwhile: none is told to it.
    await move('/about/');
    await tab.evaluate(`document.dispatchEvent(new CustomEvent(${JSON.stringify(FORM_SUBMITTED_EVENT)}, { detail: { form: 'contact' } }))`);
    // Its code arrives with no pixel left to set up: it hears the no, and sets no cookie or storage of its own.
    await expect.poll(calls, { timeout: 3_000 }).toEqual([['revokeConsent']]);
    await settle();
    expect(await calls()).toEqual([['revokeConsent']]);
    expect(await cookies()).toEqual([]);
    expect(await tab.evaluate(`sessionStorage.getItem('tt_sessionId')`)).toBeNull();
  });
});
