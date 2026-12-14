/**
 * The Pinterest Tag (#5791) on the published website, in a real headless Chromium: the published head of a site that
 * asks for consent, its banner as the layout writes it, and a stand-in for Pinterest's code that reads the tag's queue
 * as the real one does (every call waiting on it in order, then each call as it is made) and notes each call with the
 * page it was taken on. Nothing loads before the visitor accepts Marketing, Analytics alone included; then the page they
 * are on is counted once, each page moved to without a reload once more, a sent form is a lead named by the form alone,
 * and a withdrawal tells the tag no, drops what still waits for it, and clears its cookies and storage before the page
 * reloads without it.
 */
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { publishedHead } from '@generator/index';
import { CONSENT_CSS, CONSENT_PURPOSES_BANNER, CONSENT_PURPOSES_CSS, CONSENT_SETTINGS } from '@generator/privacy-consent';
import { FORM_SUBMITTED_EVENT, PAGE_CHANGE_EVENT, PINTEREST_SCRIPT } from '@shared/integrations';
import { builtInVisitorText } from '@shared/visitor-text';

const browserInstalled = existsSync(chromium.executablePath());
/** A www host, as Pinterest's code sets its cookies on the domain above it. */
const SITE = 'http://www.pin.test';
const ID = '2612345678901';

/**
 * Pinterest's code as it reads its queue (s.pinimg.com/ct/lib/main.*.js): each call already waiting, in order, then each
 * call as it is made, its name read in lower case. It notes each with the page it was taken on, in the tab's session so
 * what it took just before a reload is still there after it; `load` sets its cookies and keeps its ID in local storage,
 * and `setconsent` false deletes the cookies it set, as its own does.
 */
const CODE = `(() => {
  const log = () => JSON.parse(sessionStorage.getItem('pin') || '[]');
  const note = (c) => sessionStorage.setItem('pin', JSON.stringify([...log(), c]));
  const own = ['_epik', '_pin_unauth'];
  const take = (args) => {
    const [name, ...rest] = args;
    const command = String(name).trim().toLowerCase();
    if (command === 'setconsent') {
      note(['setconsent', rest[0]]);
      if (rest[0] === false) for (const c of own) document.cookie = c + '=; path=/; domain=.pin.test; max-age=0';
      return;
    }
    if (command === 'track') {
      note(['track', rest[0], rest[1], location.pathname]);
      return rest[2]?.(true);
    }
    note(command === 'load' ? ['load', rest[0], location.pathname] : [command, location.pathname]);
    if (command !== 'load') return;
    for (const c of own) document.cookie = c + '=1; path=/; domain=.pin.test; max-age=3600';
    localStorage.setItem('_epik_ls', '1');
  };
  const queue = window.pintrk.queue;
  while (queue.length) take(queue.shift());
  queue.push = take;
})();`;

function site(): ProjectState {
  return applyOperations(createStarterState('blank', 'Riverside Studio', false), [
    { type: 'site.update', privacyConsent: true, integrations: { pinterestTag: { tagId: ID } } }
  ]).state;
}

const words = builtInVisitorText('en') as Record<string, string>;
const plain = (svelte: string) =>
  svelte.replace(/ lang=\{textLang\('\w+'\)\}/g, '').replace(/\{text\(\)\.(\w+)\}/g, (_, k: string) => words[k]);
/** A page that keeps the visitor (an unsent form, say) when a withdrawal reloads it. */
const STAYS = `<script>addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; });</script>`;
const page = (head: string, body = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title><style>${CONSENT_CSS}${CONSENT_PURPOSES_CSS}</style>\n${head}\n</head><body>${body}\n${plain(CONSENT_PURPOSES_BANNER)}\n<main id="main"><h1>Riverside</h1></main>\n${plain(CONSENT_SETTINGS)}</body></html>`;

describe.skipIf(!browserInstalled)('the Pinterest Tag on the published website', { timeout: 30_000 }, () => {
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

  /** Opens the home page; Pinterest's code arrives `delay` ms after it is asked for. */
  const open = async (options: { delay?: number; body?: string } = {}) => {
    context = await browser.newContext();
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(`${SITE}/**`, (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: page(head, options.body) })
    );
    await context.route(PINTEREST_SCRIPT, async (route) => {
      loads++;
      if (options.delay) await new Promise((done) => setTimeout(done, options.delay));
      await route.fulfill({ contentType: 'text/javascript', body: CODE }).catch(() => {});
    });
    // Nothing else reaches Pinterest.
    await context.route(/^https:\/\/(?!s\.pinimg\.com\/ct\/core\.js$)/, (route) => route.abort());
    await tab.goto(`${SITE}/`, { waitUntil: 'load' });
  };
  const calls = () => tab.evaluate<unknown[][]>(`JSON.parse(sessionStorage.getItem('pin') || '[]')`);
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

  it('loads nothing before Marketing is accepted, Analytics alone included, then counts the page in view once', async () => {
    await open();
    await settle();
    expect([loads, await calls(), await tab.evaluate('typeof window.pintrk')]).toEqual([0, [], 'undefined']);
    await answer({ Analytics: true });
    await settle();
    expect([loads, await calls(), await tab.evaluate('typeof window.pintrk')]).toEqual([0, [], 'undefined']);
    // A page moved to and a form sent before then tell it nothing either.
    await move('/about/');
    await tab.evaluate(`document.dispatchEvent(new CustomEvent(${JSON.stringify(FORM_SUBMITTED_EVENT)}, { detail: { form: 'contact' } }))`);
    await answer({ Marketing: true });
    await expect.poll(calls).toEqual([
      ['load', ID, '/about/'],
      ['page', '/about/']
    ]);
    await settle();
    expect([loads, (await calls()).length]).toEqual([1, 2]);
    expect(await tab.locator('noscript').count()).toBe(0);
  });

  it('counts each page moved to without a reload once, one moved to while its code loads included, and a page brought back whole', async () => {
    await open({ delay: 600 });
    await tab.getByRole('button', { name: 'Accept all' }).click();
    // Moved on, and brought back whole from the back-forward cache, while Pinterest's code is still loading: the page
    // waiting on the queue counts the page then in view, once.
    await move('/about/');
    await tab.evaluate(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`);
    expect(await tab.evaluate('window.pintrk.queue.length')).toBe(2);
    await expect.poll(calls).toEqual([
      ['load', ID, '/about/'],
      ['page', '/about/']
    ]);
    await move('/contact/');
    await move('/');
    await expect.poll(calls).toHaveLength(4);
    expect((await calls()).slice(2)).toEqual([
      ['page', '/contact/'],
      ['page', '/']
    ]);
    // Shown again from the back-forward cache: counted once more; a page shown as it loads is no return.
    await tab.evaluate(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))`);
    await tab.evaluate(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`);
    await expect.poll(calls).toHaveLength(5);
    await settle();
    expect((await calls()).slice(4)).toEqual([['page', '/']]);
  });

  it('records a sent form as a lead named by the form, never with what the visitor typed', async () => {
    await open();
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await expect.poll(calls).toHaveLength(2);
    const reported = await tab.evaluate(`new Promise((done) => {
      const waits = [];
      document.dispatchEvent(new CustomEvent(${JSON.stringify(FORM_SUBMITTED_EVENT)}, {
        detail: { form: 'contact', email: 'visitor@example.com', fields: { message: 'Hello' }, waitUntil: (p) => waits.push(p) }
      }));
      Promise.all(waits).then(() => done(waits.length));
    })`);
    expect(reported).toBe(1);
    expect((await calls()).slice(2)).toEqual([['track', 'lead', { lead_type: 'contact' }, '/']]);
    expect(JSON.stringify(await calls())).not.toMatch(/visitor@example\.com|Hello/);
  });

  it('tells the tag no on a withdrawal, clears its cookies and storage, and reloads without it', async () => {
    await open();
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await expect.poll(calls).toHaveLength(2);
    // Its cookies as its code sets them, others Pinterest names on the host and the domain above it, and another app's.
    await tab.evaluate(`(() => {
      document.cookie = '_pinterest_ct_ua=1; path=/; max-age=3600';
      document.cookie = '_pin_aem=1; path=/; domain=.pin.test; max-age=3600';
      document.cookie = 'keep=1; path=/; max-age=3600';
      for (const key of ['_pin_a6_ls', '_pin_aem_ls', 'keep']) localStorage.setItem(key, '1');
    })()`);
    // Withdrawn on another page than the one it started on.
    await move('/about/');
    await expect.poll(calls).toHaveLength(3);
    await tab.evaluate(`document.cookie = '_epik_fast=1; path=/; max-age=3600'`);
    expect(await cookies()).toEqual(['_epik', '_epik_fast', '_pin_aem', '_pin_unauth', '_pinterest_ct_ua', 'keep']);
    await Promise.all([tab.waitForEvent('load'), answer({ Marketing: false })]);
    await settle();
    expect((await calls()).slice(3)).toEqual([['setconsent', false]]);
    expect(await cookies()).toEqual(['keep']);
    await tab.goto(`${SITE}/`, { waitUntil: 'load' });
    expect(await cookies()).toEqual(['keep']);
    expect(await tab.evaluate(`['_epik_ls', '_pin_a6_ls', '_pin_aem_ls', 'keep'].map((key) => localStorage.getItem(key))`)).toEqual([
      null,
      null,
      null,
      '1'
    ]);
    expect([loads, await tab.evaluate('typeof window.pintrk')]).toEqual([1, 'undefined']);
  });

  it('drops what still waits for the tag on a withdrawal in a page that stays, so its code sends nothing when it arrives', async () => {
    await open({ delay: 1000, body: STAYS });
    await tab.getByRole('button', { name: 'Accept all' }).click();
    await expect.poll(() => tab.evaluate('window.pintrk?.queue?.length')).toBe(2);
    const stayed = tab.waitForEvent('dialog').then((dialog) => dialog.dismiss());
    await answer({ Marketing: false });
    await stayed;
    // Moved on, brought back whole, and a form sent meanwhile: none is told to it.
    await move('/about/');
    await tab.evaluate(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`);
    await tab.evaluate(`document.dispatchEvent(new CustomEvent(${JSON.stringify(FORM_SUBMITTED_EVENT)}, { detail: { form: 'contact' } }))`);
    await expect.poll(calls, { timeout: 3_000 }).toEqual([['setconsent', false]]);
    await settle();
    expect(await calls()).toEqual([['setconsent', false]]);
  });
});
