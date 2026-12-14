/**
 * An entry's comment region (#5779, generator/comments.ts) in a real headless Chromium: the generated CommentRegion.svelte
 * and the fixture provider's generated client, given the props a generated entry page gives it. It loads nothing until
 * the visitor may see the comments (a press of Load comments, a yes on a site that asks), mounts each thread once with
 * what its provider is told, takes it away as the page goes, as the page moves to another entry, and before a withdrawal
 * reloads the page; work a provider started for a page that has gone adds nothing; the comments follow the page's
 * palette; and the editor's region loads nothing at all. The page's own consent script and banner run beside it.
 */
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';
import { compile } from 'svelte/compiler';
import { build, type Rolldown } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CollectionComments, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { RUNTIME_DIR, entryFile, generateProject, publishedHead } from '@generator/index';
import { COMMENT_REGION_FILE, commentClientFile } from '@generator/comments';
import { CONSENT_BANNER, CONSENT_CSS, CONSENT_SETTINGS, consentStorageKey } from '@generator/privacy-consent';
import { CONSENT_CHOICE_EVENT } from '@generator/turnstile';
import { isDraftEntry, siteEntries } from '@shared/collections';
import { registerCommentAdapter } from '@shared/comments';
import { builtInVisitorText } from '@shared/visitor-text';
import { FIXTURE_CLIENT, FIXTURE_COMMENTS } from './fixtures/comment-adapter';

const browserInstalled = existsSync(chromium.executablePath());
const SITE = 'https://blog.test';
const HOST = 'https://comments.example.com';
const CDN = 'https://cdn.fixture-comments.example';
const REGION = `${RUNTIME_DIR}/${COMMENT_REGION_FILE}`;
const CLIENT = `${RUNTIME_DIR}/${commentClientFile('fixture-comments')}`;
const words = builtInVisitorText('en') as Record<string, string>;
/** The fixture's client as a provider that can't change palette in place. */
const PLAIN_CLIENT = FIXTURE_CLIENT.replace('setColorScheme(scheme) {', 'notSetColorScheme(scheme) {');

const COMMENTS: CollectionComments = {
  provider: 'fixture-comments',
  enabled: true,
  clickToLoad: true,
  settings: { host: HOST, siteId: 'journal' }
};
const journal = (asks: boolean): ProjectState =>
  applyOperations(createStarterState('journal', 'Studio', false), [
    { type: 'collection.update', collectionId: 'journal', comments: COMMENTS },
    ...(asks ? [{ type: 'site.update' as const, privacyConsent: true }] : [])
  ]).state;

/** Each live entry's region props as its generated page writes them, less `load`, which the bundle gives. */
function entryProps(state: ProjectState, files: Map<string, string>): Array<Record<string, unknown>> {
  return siteEntries(state)
    .filter((e) => !isDraftEntry(e.entry))
    .map((e) => {
      const page = files.get(entryFile(e.route))!;
      const at = page.indexOf('<So_CommentRegion');
      const tag = page.slice(at, page.indexOf('/>', at));
      const props = Object.fromEntries([...tag.matchAll(/^\t(\w+)=\{(.*)\}$/gm)].map((m) => [m[1], m[2]]));
      // The editor's region is given its provider alone.
      return Object.fromEntries(
        Object.entries(Object.keys(props).length ? props : { provider: /provider=\{(.*?)\}/.exec(tag)![1] })
          .filter(([k]) => k !== 'load')
          .map(([k, v]) => [k, JSON.parse(v)])
      );
    });
}

/**
 * The region as a page shows it, with a page component around it that a move to another entry takes away; `dev` as the
 * exported project's development server runs it. The page loads the provider's client as told: at once, held until the
 * test lets it go (`holdLoad`, `releaseLoads`), or not at all (`failLoad`).
 */
async function bundle(files: Map<string, string>, dev = false): Promise<string> {
  const compiled = (source: string, filename: string) =>
    compile(source, { filename, generate: 'client', css: 'injected', runes: true }).js.code;
  const modules: Record<string, string> = {
    '\0entry': `import { flushSync, mount, unmount } from 'svelte'; import Page from '\\0page';
let shown = null;
// A move to another entry's page: the page component goes, and the next one comes.
window.navigate = (props) => {
	if (shown) unmount(shown);
	shown = props ? mount(Page, { target: document.getElementById('comments'), props: { initial: props } }) : null;
	flushSync();
};
if (window.FIRST) window.navigate(window.FIRST);`,
    '\0page': compiled(
      `<script>
	import Region from '\\0region';
	let { initial } = $props();
	let props = $state({ ...initial });
	// The same page told of another entry: the component stays.
	window.changeEntry = (next) => (props = { ...props, ...next });
	const client = () => (window.rudeClient ? import('\\0rude') : window.plainClient ? import('\\0plain') : import('\\0client'));
	// A held client is there already: let go, it arrives in the next microtask, ahead of any update Svelte has queued.
	const ready = {};
	import('\\0client').then((m) => (ready.client = m));
	import('\\0plain').then((m) => (ready.plain = m));
	window.releaseLoads = () => (window.loading ?? []).splice(0).forEach((go) => go());
	const load = () =>
		window.failLoad
			? Promise.reject(new Error('The client could not be fetched'))
			: window.holdLoad
				? new Promise((resolve, reject) =>
						(window.loading ??= []).push(() =>
							window.failLoad ? reject(new Error('The client could not be fetched')) : resolve(window.plainClient ? ready.plain : ready.client)
						)
					)
				: client();
</script>
<Region {...props} {load} />`,
      'Page.svelte'
    ),
    '\0region': compiled(files.get(REGION)!, COMMENT_REGION_FILE),
    './visitor-text.js': files.get(`${RUNTIME_DIR}/visitor-text.js`)!,
    $app_env: `export const dev = ${dev};`,
    '\0client': files.get(CLIENT) ?? 'export function mount() { throw new Error("The editor loaded a client"); }',
    '\0plain': PLAIN_CLIENT,
    // A provider whose own mount sets off a withdrawal (a click on the banner's Reject) before it returns.
    '\0rude': `import { mount as mounted } from '\\0client';
export function mount(target, context) {
	const made = mounted(target, context);
	document.querySelector('[data-so-consent="reject"]').click();
	return made;
}`
  };
  const out = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'comment-region',
        resolveId: (id) => (id === '$app/env' ? '$app_env' : id in modules ? id : null),
        load: (id) => modules[id] ?? null
      }
    ],
    build: { write: false, minify: false, rolldownOptions: { input: '\0entry', output: { format: 'iife', codeSplitting: false } } }
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The region did not bundle');
  return chunk.code;
}

/** The visitor's stored Analytics answer (yes or no) for what `state`'s pages wait on, as the consent script keeps it. */
function answered(state: ProjectState, analytics: boolean): string {
  const policy = JSON.parse(/POLICY = (\{[^}]*\})/.exec(publishedHead(state))![1]) as Record<string, string>;
  return JSON.stringify({ policy: { analytics: policy.analytics }, analytics, expires: Date.now() + 864e5 });
}

/** The layout's Svelte markup as a page in English shows it. */
const plain = (svelte: string) =>
  svelte.replace(/ lang=\{textLang\('\w+'\)\}/g, '').replace(/\{text\(\)\.(\w+)\}/g, (_, k: string) => words[k]);

type Record_ = {
  collectionId: string;
  entryId: string;
  thread: string;
  url: string;
  title: string;
  language: string;
  colorScheme: string;
  settings: Record<string, string>;
  disposed: number;
  schemes: string[];
  answered: boolean;
};

describe.skipIf(!browserInstalled)('an entry’s comment region on the published website', { timeout: 30_000 }, () => {
  let browser: Browser;
  let context: BrowserContext;
  let tab: Page;
  type Site = 'free' | 'asks' | 'dev' | 'editor';
  const sites = {} as Record<Site, { state: ProjectState; script: string; props: Array<Record<string, unknown>> }>;
  /** The requests that went to the provider, its own origin or the author's. */
  let asked: string[];
  let held: Route[];
  let errors: string[];
  let unregister: () => void;

  beforeAll(async () => {
    unregister = registerCommentAdapter(FIXTURE_COMMENTS);
    const made = {
      free: { state: journal(false), instrument: false },
      asks: { state: journal(true), instrument: false },
      // A site that asks, as `vite dev` runs it: without the banner.
      dev: { state: journal(true), instrument: false, dev: true },
      editor: { state: journal(true), instrument: true }
    } as Record<Site, { state: ProjectState; instrument: boolean; dev?: boolean }>;
    const [launched, ...bundled] = await Promise.allSettled([
      chromium.launch({ headless: true }),
      ...Object.values(made).map(async ({ state, instrument, dev }) => {
        const files = generateProject(state, { instrument });
        return { state, script: await bundle(files, dev), props: entryProps(state, files) };
      })
    ]);
    if (launched.status === 'fulfilled') browser = launched.value;
    for (const r of [launched, ...bundled]) if (r.status === 'rejected') throw r.reason;
    Object.keys(made).forEach(
      (k, i) => (sites[k as keyof typeof made] = (bundled[i] as PromiseFulfilledResult<(typeof sites)['free']>).value)
    );
  }, 90_000);
  afterAll(async () => {
    unregister?.();
    await browser?.close();
  }, 60_000);

  beforeEach(() => {
    [asked, held, errors] = [[], [], []];
  });
  afterEach(async () => {
    for (const route of held.splice(0)) await route.abort().catch(() => {});
    await context?.close();
    expect(errors).toEqual([]);
  });

  /**
   * Opens an entry page of `site` with its first entry's region (`first`, changed by `props`), or none, at `path`. `hold`
   * keeps the provider's answers for the test to give, and `holdLoad` its client; `accepted` opens it with the visitor's
   * yes already given.
   */
  async function open(
    site: Site,
    { props = {}, hold = false, holdLoad = false, accepted = false, scheme = 'light' as 'light' | 'dark', path = '/journal/first/' } = {}
  ) {
    const { state, script, props: entries } = sites[site];
    context = await browser.newContext({ viewport: { width: 900, height: 900 }, colorScheme: scheme });
    context.setDefaultTimeout(5_000);
    tab = await context.newPage();
    tab.on('pageerror', (e) => errors.push(e.message));
    await context.route(
      (url) => url.origin === HOST || url.origin === CDN,
      (route) => {
        asked.push(route.request().url());
        if (hold) return void held.push(route);
        const id = new URL(route.request().url()).searchParams.get('id');
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'text/plain', body: `Thread ${id}` });
      }
    );
    // The development server leaves out the banner and its script.
    const head = site === 'asks' ? publishedHead(state) : '';
    if (accepted) {
      await context.addInitScript(
        ([key, record]) => localStorage.getItem(key) ?? localStorage.setItem(key, record),
        [consentStorageKey(state), answered(state, true)]
      );
    }
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Post</title>${head ? `<style>${CONSENT_CSS}</style>${head}` : ''}</head><body>${head ? plain(CONSENT_BANNER) : ''}<main id="main"><article><h1>Post</h1></article><div id="comments"></div></main>${head ? plain(CONSENT_SETTINGS) : ''}<script>addEventListener('pagehide', () => sessionStorage.setItem('left', JSON.stringify((window.fixtureComments ?? []).map((r) => r.disposed))));</script><script>window.FIRST = ${JSON.stringify({ ...entries[0], ...props })}; window.holdLoad = ${holdLoad};</script><script src="/comments.js"></script></body></html>`;
    await context.route(`${SITE}/**`, (route) =>
      new URL(route.request().url()).pathname === '/comments.js'
        ? route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script })
        : route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
    );
    await tab.goto(`${SITE}${path}`);
  }

  const region = () => tab.locator('section.so-comments');
  const records = () => tab.evaluate<Record_[]>('(window.fixtureComments ?? []).map((r) => ({ ...r }))');
  const load = () => region().getByRole('button', { name: words.commentsLoad });
  const settle = () => tab.waitForTimeout(200);

  it('loads nothing until the visitor presses Load comments, then mounts the thread once and takes it away as the page goes', async () => {
    await open('free', { path: '/journal/first/?ref=feed#comments' });
    const [first, second] = sites.free.props;
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(await region().getByRole('heading', { level: 2 }).innerText()).toBe(words.commentsTitle);
    expect(await region().innerText()).toContain('Comments are provided by Fixture Comments.');
    await settle();
    expect(asked).toEqual([]);
    expect(await records()).toEqual([]);
    await load().press('Enter');
    await expect.poll(async () => (await records()).length).toBe(1);
    const [mounted] = await records();
    expect(mounted).toMatchObject({
      collectionId: 'journal',
      entryId: first.entryId,
      thread: `journal/${first.entryId}`,
      // No public address: the page's own, without its query or fragment.
      url: `${SITE}/journal/first/`,
      title: first.title,
      language: 'en',
      colorScheme: 'light',
      settings: { host: HOST, siteId: 'journal' },
      disposed: 0
    });
    // Focus goes on into the comments, where the button was.
    expect(await tab.evaluate(`document.activeElement?.classList.contains('so-comments__thread')`)).toBe(true);
    await expect.poll(() => region().innerText()).toContain(`Thread journal/${first.entryId}`);
    expect(asked).toEqual([`${HOST}/thread?id=${encodeURIComponent(`journal/${first.entryId}`)}`]);
    // A move to another entry's page takes the comments away, and the next entry's wait for their own press.
    await tab.evaluate(`window.navigate(${JSON.stringify(second)})`);
    expect((await records()).map((r) => r.disposed)).toEqual([1]);
    expect(await tab.locator('.fixture-thread').count()).toBe(0);
    await expect.poll(() => load().isVisible()).toBe(true);
    await settle();
    expect(await records()).toHaveLength(1);
    await load().click();
    await expect
      .poll(async () => (await records()).map((r) => [r.thread, r.disposed]))
      .toEqual([
        [`journal/${first.entryId}`, 1],
        [`journal/${second.entryId}`, 0]
      ]);
    // Off the page altogether.
    await tab.evaluate('window.navigate(null)');
    expect((await records()).map((r) => r.disposed)).toEqual([1, 1]);
  });

  it('forgets a press when the same page is told of another entry, so coming back to the first asks again', async () => {
    await open('free');
    const [first, second] = sites.free.props;
    await load().click();
    await expect.poll(async () => (await records()).length).toBe(1);
    await tab.evaluate(`window.changeEntry(${JSON.stringify({ entryId: second.entryId, title: second.title })})`);
    await expect.poll(() => load().isVisible()).toBe(true);
    expect((await records()).map((r) => r.disposed)).toEqual([1]);
    await tab.evaluate(`window.changeEntry(${JSON.stringify({ entryId: first.entryId, title: first.title })})`);
    await settle();
    expect(await load().isVisible()).toBe(true);
    expect(await records()).toHaveLength(1);
  });

  it('mounts only the entry the page shows when the provider’s client arrives, in the palette the page has then', async () => {
    await open('free', { props: { clickToLoad: false, scheme: 'toggle' }, holdLoad: true });
    const [, second] = sites.free.props;
    const waiting = () => tab.evaluate<number>('window.loading?.length ?? 0');
    await expect.poll(waiting).toBe(1);
    await tab.evaluate(`document.documentElement.dataset.soTheme = 'dark'`);
    await settle();
    // The client arrives in the same task as the page moves to another entry: the first entry's comments never mount.
    await tab.evaluate(`window.releaseLoads(); window.changeEntry(${JSON.stringify({ entryId: second.entryId, title: second.title })})`);
    await expect.poll(waiting).toBe(1);
    await settle();
    expect(await records()).toEqual([]);
    // The palette changes in the same task as the client arrives: mounted in it, and never told of it again.
    await tab.evaluate(`document.documentElement.dataset.soTheme = 'light'; window.releaseLoads()`);
    await expect.poll(async () => (await records()).length).toBe(1);
    await settle();
    expect((await records()).map((r) => [r.thread, r.colorScheme, r.schemes, r.disposed])).toEqual([
      [`journal/${second.entryId}`, 'light', [], 0]
    ]);
    // A provider that can't follow the palette in place mounts once, in the palette the page has when its client comes.
    await tab.evaluate('window.plainClient = true; window.navigate(window.FIRST)');
    await expect.poll(waiting).toBe(1);
    // This time the client arrives first, and the palette changes after it in the same task.
    await tab.evaluate(`window.releaseLoads(); document.documentElement.dataset.soTheme = 'dark'`);
    await expect.poll(async () => (await records()).length).toBe(2);
    await settle();
    expect((await records()).map((r) => [r.colorScheme, r.disposed])).toEqual([
      ['light', 1],
      ['dark', 0]
    ]);
  });

  it('offers Load comments again, with focus on it, when the comments can’t load', async () => {
    await open('free');
    await tab.evaluate('window.failLoad = true');
    await load().click();
    await expect.poll(() => region().getByRole('alert').innerText()).toBe(words.actionFailed);
    expect(await tab.evaluate('document.activeElement?.textContent')).toBe(words.commentsLoad);
    expect(await records()).toEqual([]);
    await tab.evaluate('window.failLoad = false');
    await load().click();
    await expect.poll(async () => (await records()).length).toBe(1);
    expect(await region().getByRole('alert').count()).toBe(0);
    // A visitor who moved on while the comments loaded keeps their place.
    await context.close();
    await open('free', { holdLoad: true });
    await load().click();
    await tab.locator('h1').click();
    await tab.evaluate('window.failLoad = true; window.releaseLoads()');
    await expect.poll(() => region().getByRole('alert').isVisible()).toBe(true);
    expect(await tab.evaluate('document.activeElement === document.body')).toBe(true);
    // Without click-to-load too: the region doesn't try again by itself.
    await context.close();
    await open('free', { props: { clickToLoad: false }, holdLoad: true });
    await tab.evaluate('window.failLoad = true; window.holdLoad = false; window.navigate(window.FIRST)');
    await expect.poll(() => load().isVisible()).toBe(true);
    await settle();
    expect(await records()).toEqual([]);
  });

  it('takes comments that fail after they mounted away and offers Load comments again, and hears nothing from ones that have gone', async () => {
    await open('free');
    await load().click();
    await expect.poll(async () => (await records()).length).toBe(1);
    await tab.evaluate(`window.fixtureFails[0](new Error('The service never came'))`);
    await expect.poll(() => region().getByRole('alert').innerText()).toBe(words.actionFailed);
    expect((await records()).map((r) => r.disposed)).toEqual([1]);
    expect(await tab.evaluate('document.activeElement?.textContent')).toBe(words.commentsLoad);
    await load().click();
    await expect.poll(async () => (await records()).length).toBe(2);
    // The first comments' failure, told late, is not the second's.
    await tab.evaluate(`window.fixtureFails[0](new Error('Late'))`);
    await settle();
    expect((await records()).map((r) => r.disposed)).toEqual([1, 0]);
    expect(await load().count()).toBe(0);
  });

  it('loads at once without click-to-load, and what a provider started for an entry that has gone adds nothing', async () => {
    await open('free', { props: { clickToLoad: false }, hold: true });
    const [first, second] = sites.free.props;
    await expect.poll(async () => (await records()).length).toBe(1);
    expect(await load().count()).toBe(0);
    await expect.poll(() => held.length).toBe(1);
    // The same page told of another entry: its thread goes, and the other's comes.
    await tab.evaluate(`window.changeEntry(${JSON.stringify({ entryId: second.entryId, title: second.title })})`);
    await expect
      .poll(async () => (await records()).map((r) => [r.thread, r.disposed]))
      .toEqual([
        [`journal/${first.entryId}`, 1],
        [`journal/${second.entryId}`, 0]
      ]);
    // The first thread's answer comes after it went: nothing of it is added.
    await held[0].fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'text/plain', body: 'Late' }).catch(() => {});
    held.shift();
    await settle();
    expect((await records())[0].answered).toBe(false);
    expect(await region().innerText()).not.toContain('Late');
    expect(await tab.locator('.fixture-thread').count()).toBe(1);
  });

  it('waits for the visitor’s yes on a site that asks, and takes the comments away before a withdrawal reloads the page', async () => {
    await open('asks');
    await expect
      .poll(() => region().innerText())
      .toContain('Comments are provided by Fixture Comments. To see them, accept optional services in the privacy settings.');
    expect(await load().count()).toBe(0);
    // The region's own Privacy settings button opens the banner; with a yes, focus comes back to the region.
    await region().getByRole('button', { name: words.consentSettings }).click();
    await tab.locator('[data-so-consent="accept"]').click();
    expect(await tab.evaluate(`document.activeElement?.hasAttribute('data-so-comments')`)).toBe(true);
    await expect.poll(() => load().isVisible()).toBe(true);
    await settle();
    expect(asked).toEqual([]);
    await load().click();
    await expect.poll(async () => (await records()).length).toBe(1);
    await expect.poll(() => asked.length).toBe(1);
    // Withdrawn from the Privacy settings button after the footer: gone as the page hears it, before it reloads, and
    // not back after it.
    await tab.evaluate(
      `document.addEventListener(${JSON.stringify(CONSENT_CHOICE_EVENT)}, () => sessionStorage.setItem('heard', JSON.stringify(window.fixtureComments.map((r) => r.disposed))))`
    );
    await tab.locator('[data-so-consent="settings"]').click();
    await Promise.all([tab.waitForEvent('load'), tab.locator('[data-so-consent="reject"]').click()]);
    expect(await tab.evaluate(`sessionStorage.getItem('heard')`)).toBe('[1]');
    expect(await tab.evaluate(`sessionStorage.getItem('left')`)).toBe('[1]');
    await expect.poll(() => region().innerText()).toContain('To see them, accept optional services in the privacy settings.');
    await settle();
    expect(await records()).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  it('loads at once for a visitor who already said yes, where comments don’t wait for a press', async () => {
    await open('asks', { props: { clickToLoad: false }, accepted: true });
    await expect.poll(async () => (await records()).length).toBe(1);
    await expect.poll(() => region().innerText()).toContain('Thread journal/');
  });

  it('takes away comments whose own mount set off a withdrawal, before the page reloads', async () => {
    await open('asks', { accepted: true });
    await expect.poll(() => load().isVisible()).toBe(true);
    await tab.evaluate('window.rudeClient = true');
    await Promise.all([tab.waitForEvent('load'), load().click()]);
    expect(await tab.evaluate(`sessionStorage.getItem('left')`)).toBe('[1]');
    await expect.poll(() => region().innerText()).toContain('To see them, accept optional services in the privacy settings.');
  });

  it('takes the comments away before their own code hears the page come back into view after another tab’s no', async () => {
    await open('asks', { props: { clickToLoad: false }, accepted: true });
    await expect.poll(async () => (await records()).length).toBe(1);
    const { state } = sites.asks;
    const no = answered(state, false);
    // The provider's own listener, the first it could add (a page back from the back-forward cache comes into view so).
    await Promise.all([
      tab.waitForEvent('load'),
      tab.evaluate(`
        addEventListener('visibilitychange', () => sessionStorage.setItem('seen', JSON.stringify(window.fixtureComments.map((r) => r.disposed))), { capture: true, once: true });
        localStorage.setItem(${JSON.stringify(consentStorageKey(state))}, ${JSON.stringify(no)});
        document.dispatchEvent(new Event('visibilitychange'));
      `)
    ]);
    expect(await tab.evaluate(`sessionStorage.getItem('seen')`)).toBe('[1]');
    await expect.poll(() => region().innerText()).toContain('To see them, accept optional services in the privacy settings.');
    expect(await records()).toEqual([]);
  });

  it('takes the comments away before their own code hears the page resume after another tab’s no', async () => {
    await open('asks', { props: { clickToLoad: false }, accepted: true });
    await expect.poll(async () => (await records()).length).toBe(1);
    const { state } = sites.asks;
    const no = answered(state, false);
    // Chromium resumes a page back from the back-forward cache before it comes into view.
    await Promise.all([
      tab.waitForEvent('load'),
      tab.evaluate(`
        addEventListener('resume', () => sessionStorage.setItem('seen', JSON.stringify(window.fixtureComments.map((r) => r.disposed))), { capture: true, once: true });
        localStorage.setItem(${JSON.stringify(consentStorageKey(state))}, ${JSON.stringify(no)});
        document.addEventListener(${JSON.stringify(CONSENT_CHOICE_EVENT)}, () => sessionStorage.setItem('told', String(Number(sessionStorage.getItem('told') ?? 0) + 1)));
        document.dispatchEvent(new Event('resume'));
        // Then it comes into view: the page isn't told twice.
        document.dispatchEvent(new Event('visibilitychange'));
      `)
    ]);
    expect(await tab.evaluate(`sessionStorage.getItem('seen')`)).toBe('[1]');
    expect(await tab.evaluate(`sessionStorage.getItem('told')`)).toBe('1');
    expect(await records()).toEqual([]);
  });

  it('loads on a press under the development server, which shows no banner to wait on', async () => {
    await open('dev');
    await expect.poll(() => load().isVisible()).toBe(true);
    expect(await region().innerText()).not.toContain('privacy settings');
    await load().click();
    await expect.poll(async () => (await records()).length).toBe(1);
  });

  it('moves the comments to the page’s palette: in place where the provider can, else by loading them again', async () => {
    await open('free', { props: { clickToLoad: false, scheme: 'toggle' } });
    await expect.poll(async () => (await records()).length).toBe(1);
    expect((await records())[0].colorScheme).toBe('light');
    // The visitor's Light/Dark switch, then back to the device's palette.
    await tab.evaluate(`document.documentElement.dataset.soTheme = 'dark'`);
    await expect.poll(async () => (await records())[0].schemes).toEqual(['dark']);
    await tab.evaluate(`delete document.documentElement.dataset.soTheme`);
    await expect.poll(async () => (await records())[0].schemes).toEqual(['dark', 'light']);
    await tab.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(async () => (await records())[0].schemes).toEqual(['dark', 'light', 'dark']);
    expect(await records()).toHaveLength(1);
    // A provider that can't follow the palette in place is loaded again in the new one.
    await tab.evaluate(`window.plainClient = true; window.navigate(window.FIRST)`);
    await expect
      .poll(async () => (await records()).map((r) => [r.colorScheme, r.disposed]))
      .toEqual([
        ['light', 1],
        ['dark', 0]
      ]);
    await tab.emulateMedia({ colorScheme: 'light' });
    await expect
      .poll(async () => (await records()).map((r) => [r.colorScheme, r.disposed]))
      .toEqual([
        ['light', 1],
        ['dark', 1],
        ['light', 0]
      ]);
  });

  it('follows the device on a site with two palettes, and keeps the one palette a site with one has', async () => {
    await open('free', { props: { clickToLoad: false, scheme: 'system' }, scheme: 'dark' });
    await expect.poll(async () => (await records()).map((r) => r.colorScheme)).toEqual(['dark']);
    await context.close();
    await open('free', { props: { clickToLoad: false, scheme: 'light' }, scheme: 'dark' });
    await expect.poll(async () => (await records()).map((r) => r.colorScheme)).toEqual(['light']);
  });

  it('in the editor, names the provider and loads nothing of it, whatever the visitor’s consent', async () => {
    await open('editor', { accepted: true });
    await expect
      .poll(() => region().innerText())
      .toBe('Comments from Fixture Comments show here on your published site. The editor doesn’t load them.');
    expect(await region().getAttribute('aria-label')).toBe('Comments');
    expect(await tab.locator('button').count()).toBe(0);
    await settle();
    expect(asked).toEqual([]);
    expect(await records()).toEqual([]);
  });
});
