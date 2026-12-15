/**
 * A page already open in a visitor's browser loads whole once a newer build of the website is published (#6452): the
 * published website's root layout starts runtime/new-version.js, which is written beside it; the editor's preview has
 * neither. Its behaviour in a browser is in new-version-browser.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { NEW_VERSION_FILE, NEW_VERSION_JS } from '@generator/runtime-files';
import { RUNTIME_DIR, generateProject } from '@generator/index';
import { GenerationCache } from '@generator/cache';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';

const runtime = `${RUNTIME_DIR}/${NEW_VERSION_FILE}`;
const LAYOUT = 'src/routes/+layout.svelte';

/** Whether the layout starts the version check and its file is there: all or none. */
function checks(files: Map<string, string>): boolean {
  const layout = files.get(LAYOUT) ?? '';
  const parts = [
    files.has(runtime),
    layout.includes(`import { loadNewVersion } from '../lib/siteorigin/runtime/${NEW_VERSION_FILE}';`),
    /^\tloadNewVersion\(\);$/m.test(layout)
  ];
  expect(new Set(parts).size, 'the file and its start go together').toBe(1);
  return parts[0];
}

describe('a newer build of the website', () => {
  it('is loaded whole by every page of the published website as the visitor moves to another', () => {
    const files = generateProject(createStarterState('business', 'Studio', false));
    expect(checks(files)).toBe(true);
    expect(files.get(runtime)).toBe(NEW_VERSION_JS);
    // Started once, as the layout's script runs, beside the history keeper, so its callbacks are registered while the
    // layout is set up as SvelteKit's navigation hooks require.
    const layout = files.get(LAYOUT) ?? '';
    expect(layout.match(/loadNewVersion\(\);/g)).toHaveLength(1);
    expect(layout.indexOf('loadNewVersion();')).toBeGreaterThan(layout.indexOf('keepHistoryScroll();'));
  });

  it('is never asked for in the editor’s preview', () => {
    expect(checks(generateProject(createStarterState('business', 'Studio', false), { instrument: true }))).toBe(false);
  });

  it('is asked for whatever else the site does: a cross-fade between pages, or another starter', () => {
    const fading = applyOperations(createStarterState('business', 'Studio', false), [
      { type: 'token.setMotion', motion: { entrance: 'none', speed: 'standard', pageTransition: 'cross-fade' } }
    ]).state;
    expect(checks(generateProject(fading))).toBe(true);
    expect(checks(generateProject(createStarterState('journal', 'Studio', false)))).toBe(true);
  });

  it('gives the same files through cached runs as a full one', () => {
    const cache = new GenerationCache();
    const state = createStarterState('business', 'Studio', false);
    for (const opts of [{}, { instrument: true }, {}]) {
      const files = generateProject(state, opts, cache);
      expect([...files]).toEqual([...generateProject(state, opts)]);
      expect(checks(files)).toBe(!('instrument' in opts));
    }
  });

  it('asks SvelteKit, as each move to another page starts, and loads the next page whole once the answer is a newer build', () => {
    // The runtime is plain JavaScript a site's build reads as it is.
    expect(NEW_VERSION_JS).not.toMatch(/\$\{/);
    expect(NEW_VERSION_JS).toContain("import { beforeNavigate, onNavigate } from '$app/navigation';");
    expect(NEW_VERSION_JS).toContain("import { updated } from '$app/state';");
    expect(NEW_VERSION_JS).toContain('updated.check()');
    expect(NEW_VERSION_JS).toContain('location.reload();');
  });
});
