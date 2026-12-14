/**
 * DataFast (#5759): added from its website ID and domain, typed or out of its pasted snippet. What `site.update` keeps
 * and refuses, the cookieless script the published website gets, at once or once a visitor accepts, and how a yes taken
 * back silences it. What its real script records on a built site is tests/e2e/published-analytics.ts; its event calls
 * are link-count.test.ts and form-events-browser.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { validateOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject, publishedHead } from '@generator/index';
import { CONSENT_TEMPLATE_IDS, publishedHeadParts } from '@generator/privacy-consent';
import { consentDenials, integration, integrationHead, quietRequest, setsCookies } from '@shared/integrations';
import { projectSummary } from '../../src/agent/context';

const ID = 'dfid_AbC123xyz789';
const SETTINGS = { websiteId: ID, domain: 'riverside.test' };
const SCRIPT = 'https://datafa.st/js/script.cookieless.js';
const TAG = `<script defer src="${SCRIPT}" data-website-id="${ID}" data-domain="riverside.test"></script>`;
/** What DataFast's dashboard shows: its standard script, which the website never gets. */
const STANDARD = `<script\n  defer\n  data-website-id="${ID}"\n  data-domain="riverside.test"\n  src="https://datafa.st/js/script.js">\n</script>`;
const QUEUE = `<script id="datafast-queue">window.datafast = window.datafast || function () {};</script>`;
/** The same queue as DataFast's guides print it, without an ID. */
const BARE_QUEUE = `<script>\n  window.datafast = window.datafast || function () {\n    window.datafast.q.push(arguments);\n  };\n</script>`;
const LAYOUT = 'src/routes/+layout.svelte';

const fresh = () => createStarterState('blank', 'Riverside Studio', false);
const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const datafast = (settings: Record<string, unknown> | null): EditOperation =>
  ({ type: 'site.update', integrations: { datafast: settings } }) as EditOperation;
const kept = (settings: Record<string, unknown>) => run(fresh(), datafast(settings)).site.integrations?.datafast;

describe('DataFast', () => {
  it('keeps the website ID and the domain, out of whatever an author pastes for them', () => {
    expect(kept({ websiteId: ` ${ID} `, domain: 'https://Riverside.test/about/' })).toEqual(SETTINGS);
    expect(kept({ websiteId: `data-website-id="${ID}"`, domain: "data-domain='riverside.test'" })).toEqual(SETTINGS);
    expect(kept({ websiteId: '677248aa14d2e904484d3433', domain: 'riverside.test' })?.websiteId).toBe('677248aa14d2e904484d3433');
    // Its whole snippet for either one brings the other.
    for (const pasted of [TAG, STANDARD, `${QUEUE}\n${STANDARD}`, `${BARE_QUEUE}\n${TAG}`, `<!-- DataFast -->\n${TAG}`]) {
      for (const key of ['websiteId', 'domain']) {
        expect(validateOperation(datafast({ [key]: pasted })).ok, pasted).toBe(true);
        expect(kept({ [key]: pasted }), pasted).toEqual(SETTINGS);
      }
    }
    const s = run(fresh(), datafast(SETTINGS));
    expect(projectSummary(s, 1).site).toHaveProperty('integrations', { datafast: SETTINGS });
    expect(run(s, datafast({ websiteId: TAG.replace('riverside.test', 'oak.test') })).site.integrations?.datafast?.domain).toBe('oak.test');
    expect(run(s, datafast(null)).site.integrations).toBeUndefined();
  });

  it('refuses what is no website ID or domain, and a snippet that disagrees with what is given beside it', () => {
    for (const [settings, message] of [
      [{}, /^DataFast: Enter the website ID/],
      [{ websiteId: ID }, /^DataFast: Enter the website’s domain/],
      [{ websiteId: 'dfid_', domain: 'riverside.test' }, /website ID starts dfid_/],
      [{ websiteId: `${ID}"><script>`, domain: 'riverside.test' }, /website ID starts dfid_/],
      [{ websiteId: ID, domain: 'localhost' }, /domain as DataFast knows it/],
      // Another service's tag, a collector of the author's own, a second script and a repeated attribute.
      [{ websiteId: TAG.replace(SCRIPT, 'https://other.example/a.js') }, /website ID starts dfid_/],
      [{ websiteId: TAG.replace('defer', 'defer data-api-url="/api/events"') }, /website ID starts dfid_/],
      [{ websiteId: `${TAG}\n${TAG}` }, /website ID starts dfid_/],
      [{ websiteId: TAG.replace('defer', 'data-domain="oak.test"') }, /website ID starts dfid_/],
      [{ websiteId: TAG, domain: 'oak.test' }, /the pasted snippet gives another Domain/],
      // Two snippets of one domain for two websites.
      [{ websiteId: TAG, domain: TAG.replace(ID, 'dfid_Other456') }, /the pasted snippet gives another Website ID/],
      [{ websiteId: `<script>alert(1)</script>\n${TAG}` }, /website ID starts dfid_/]
    ] as const)
      expect(() => run(fresh(), datafast(settings)), JSON.stringify(settings)).toThrow(message);
  });

  it('is listed among the services without cookies, and follows page changes itself', () => {
    const i = integration('datafast');
    expect([i.category, setsCookies(i, SETTINGS), i.pageChanges]).toEqual(['cookieless', false, undefined]);
    expect(i.fields.find((f) => f.key === 'domain')?.siteDomain).toBe(true);
    expect(i.fields[0].fills?.(TAG)).toEqual(SETTINGS);
    expect(i.fields[0].fills?.(ID)).toBeNull();
  });

  it('puts only the cookieless script in the published website’s head, after its queue, never in the editor’s preview', () => {
    const s = run(fresh(), datafast({ websiteId: STANDARD }));
    const head = integrationHead(s.site);
    expect(head.endsWith(`\n${TAG}`)).toBe(true);
    expect(head).toContain('window.datafast.q');
    expect(head.indexOf('window.datafast.q')).toBeLessThan(head.indexOf(TAG));
    expect(head).not.toContain('datafa.st/js/script.js');
    expect(generateProject(s).get(LAYOUT)).toContain(SCRIPT);
    for (const [path, text] of generateProject(s, { instrument: true }))
      if (path.startsWith('src/')) expect(String(text), path).not.toContain('datafa.st');
  });

  it('waits for the visitor’s consent on a site that asks, with all it adds', () => {
    const s = run(fresh(), datafast(SETTINGS), { type: 'site.update', privacyConsent: true });
    const { now, waits } = publishedHeadParts(s.site);
    expect(waits.analytics).toContain(TAG);
    expect(waits.analytics).toContain('window.datafast.q');
    expect(now).not.toContain('datafa.st');
    expect(now).not.toContain('window.datafast.q');
    const head = publishedHead(s);
    expect(head.indexOf(TAG)).toBeGreaterThan(head.indexOf(`<template id="${CONSENT_TEMPLATE_IDS.analytics}">`));
    expect(head.indexOf(TAG)).toBeLessThan(head.indexOf('</template>'));
  });

  it('silences its script in the document where a yes is taken back, storing nothing', () => {
    const s = run(fresh(), datafast(SETTINGS), { type: 'site.update', privacyConsent: true });
    const [denied] = consentDenials(s.site, 'analytics');
    expect(integration('datafast').consent!(SETTINGS).granted).toBeUndefined();
    const stored = new Map([['datafast_visitor', 'v1']]);
    class Store {
      getItem(key: string) {
        return stored.get(key) ?? null;
      }
    }
    const localStorage = new Store();
    const window = { datafast: { q: [['form_submitted']] } };
    // oxlint-disable-next-line typescript/no-implied-eval -- runs the generated code under test
    new Function('window', 'Storage', denied)(window, Store);
    expect(window.datafast.q).toEqual([]);
    // What DataFast's script asks before each thing it sends, and everything else as it was.
    expect(localStorage.getItem('datafast_ignore')).toBe('true');
    expect([localStorage.getItem('datafast_visitor'), localStorage.getItem('other')]).toEqual(['v1', null]);
    expect([...stored.keys()]).toEqual(['datafast_visitor']);
  });

  it('has its script and reports left out of SiteOrigin Studio’s hidden windows', () => {
    for (const url of [SCRIPT, 'https://datafa.st/js/script.js', 'https://datafa.st/api/events'])
      expect(quietRequest(url, 'xhr'), url).toBe(true);
  });
});
