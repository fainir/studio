/**
 * Ahrefs Web Analytics (#5757): added from its data key, pasted alone or in Ahrefs' snippet. What `site.update` keeps
 * and refuses, and the tags the published website gets, at once or once a visitor accepts. What its real script records
 * on a built site is tests/e2e/published-analytics.ts; its event calls are link-count.test.ts and
 * form-events-browser.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { validateOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject, publishedHead } from '@generator/index';
import { CONSENT_TEMPLATE_ID, publishedHeadParts } from '@generator/privacy-consent';
import { integration, integrationHead, setsCookies } from '@shared/integrations';
import { projectSummary } from '../../src/agent/context';

const KEY = '1Dzcrz0P33jiAmdWB+YnVg';
const TAG = `<script async src="https://analytics.ahrefs.com/analytics.js" data-key="${KEY}"></script>`;
const OTHER = '<script src="https://other.example/a.js" data-key="AnotherServicesKey0000"></script>';
const LAYOUT = 'src/routes/+layout.svelte';

const fresh = () => createStarterState('blank', 'Riverside Studio', false);
const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const ahrefs = (settings: Record<string, unknown> | null): EditOperation =>
  ({ type: 'site.update', integrations: { ahrefs: settings } }) as EditOperation;
const kept = (dataKey: string) => run(fresh(), ahrefs({ dataKey })).site.integrations?.ahrefs?.dataKey;

describe('Ahrefs Web Analytics', () => {
  it('keeps the data key alone, out of whatever an author pastes for it', () => {
    for (const pasted of [
      ` ${KEY} `,
      TAG,
      `<script src='https://analytics.ahrefs.com/analytics.js' data-key='${KEY}' async></script>`,
      `<script\n  data-key=${KEY}\n  src="https://analytics.ahrefs.com/analytics.js"></script>`,
      `data-key="${KEY}"`,
      // The snippet for a tag manager, which adds the script itself.
      `<script>\n  var s = document.createElement('script');\n  s.async = true;\n  s.src = 'https://analytics.ahrefs.com/analytics.js';\n  s.setAttribute('data-key', '${KEY}');\n  document.getElementsByTagName('head')[0].appendChild(s);\n</script>`,
      // However a browser would read the tag, and whatever was left commented out beside it.
      TAG.replace('src="https:', 'SRC=" '),
      TAG.replace('data-key', 'x-data-key="AnotherAttributes00000" data-key'),
      `<!-- ${TAG.replace(KEY, 'AnOldProjectsKey000000')} -->\n${TAG}`
    ]) {
      expect(validateOperation(ahrefs({ dataKey: pasted })).ok, pasted).toBe(true);
      expect(kept(pasted), pasted).toBe(KEY);
    }
    expect(kept(`${KEY}==`)).toBe(`${KEY}==`);
    const s = run(fresh(), ahrefs({ dataKey: KEY }));
    expect(projectSummary(s, 1).site).toHaveProperty('integrations', { ahrefs: { dataKey: KEY } });
    expect(run(s, ahrefs(null)).site.integrations).toBeUndefined();
  });

  it('refuses what is no data key, saying why', () => {
    for (const [settings, message] of [
      [{}, /^Ahrefs Web Analytics: Enter the data key/],
      [{ dataKey: 'YOUR_DATA_KEY' }, /^Ahrefs Web Analytics: An Ahrefs data key is/],
      [{ dataKey: `${KEY}"><script>` }, /An Ahrefs data key is/],
      [{ dataKey: OTHER }, /An Ahrefs data key is/],
      [{ dataKey: `<!-- ${TAG} -->` }, /An Ahrefs data key is/],
      // Which of two keys, or of two scripts, is meant is the author's to say; another service's is none of Ahrefs'.
      [{ dataKey: `${OTHER}\n${TAG}` }, /An Ahrefs data key is/],
      [{ dataKey: `${OTHER}\n${TAG.replace(/ data-key="[^"]*"/, '')}` }, /An Ahrefs data key is/],
      [{ dataKey: TAG.replace('data-key', `data-note='data-key="AnotherServicesKey0000"' data-key`) }, /An Ahrefs data key is/],
      [{ dataKey: `<link rel="preload" as="script" href="https://analytics.ahrefs.com/analytics.js">\n${OTHER}` }, /An Ahrefs data key is/],
      [{ dataKey: OTHER.replace(' data-key', ' data-note="https://analytics.ahrefs.com/analytics.js" data-key') }, /An Ahrefs data key is/],
      [{ dataKey: OTHER.replace('a.js', 'a.js?from=https://analytics.ahrefs.com/analytics.js') }, /An Ahrefs data key is/],
      [{ dataKey: TAG.replace(/ data-key="[^"]*"/, '') }, /An Ahrefs data key is/]
    ] as const)
      expect(() => run(fresh(), ahrefs(settings)), JSON.stringify(settings)).toThrow(message);
  });

  it('is listed among the services without cookies, and follows page changes itself', () => {
    const i = integration('ahrefs');
    expect([i.category, setsCookies(i, { dataKey: KEY }), i.pageChanges]).toEqual(['cookieless', false, undefined]);
    expect(i.setup).toContain('add “Form submitted” as a custom event');
  });

  it('puts its script in the published website’s head, never in the editor’s preview', () => {
    const s = run(fresh(), ahrefs({ dataKey: KEY }));
    expect(integrationHead(s.site).startsWith(`${TAG}\n`)).toBe(true);
    expect(generateProject(s).get(LAYOUT)).toContain('https://analytics.ahrefs.com/analytics.js');
    for (const [path, text] of generateProject(s, { instrument: true }))
      if (path.startsWith('src/')) expect(String(text), path).not.toContain('analytics.ahrefs.com');
  });

  it('waits for the visitor’s consent on a site that asks, with all it adds', () => {
    const s = run(fresh(), ahrefs({ dataKey: KEY }), { type: 'site.update', privacyConsent: true });
    const { now, waits } = publishedHeadParts(s.site);
    expect(waits).toContain(TAG);
    expect(waits).toContain("addEventListener('submit'");
    expect(now).not.toContain('analytics.ahrefs.com');
    expect(now).not.toContain("addEventListener('submit'");
    const head = publishedHead(s);
    expect(head.indexOf(TAG)).toBeGreaterThan(head.indexOf(`<template id="${CONSENT_TEMPLATE_ID}">`));
    expect(head.indexOf(TAG)).toBeLessThan(head.indexOf('</template>'));
  });
});
