/**
 * The tagline and language a WordPress export's channel gives (#5966): offered beside the project's own with the whole
 * site, brought unasked only over what a new project's starter gave it, and published in the site's pages and feed.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { taglinePlacements } from '@shared/site-name';
import { applyOperations } from '@pipeline/apply';
import { generateProject } from '@generator/index';
import { checkPlan, planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { readWordPress, readWxr } from '../../src/main/posts-import/wxr';
import { bakeryExport } from './fixtures/posts-import/bakery-export';

const scratch = mkdtempSync(join(tmpdir(), 'export-settings-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const TAGLINE = 'Ateliers de boulangerie artisanale sur le quai du Cap.';
const read = (xml = bakeryExport(), withPages = true) => {
  const file = join(mkdtempSync(join(scratch, 'wxr-')), 'export.xml');
  writeFileSync(file, xml);
  return readWordPress(file, {}, undefined, undefined, withPages);
};
const starter = (): ProjectState => createStarterState('business', 'Le Pain du Cap', false);
const STARTING = ['tagline', 'language'] as const;
const chosen = (plan: ReturnType<typeof planPostImport>) => plan.settings?.map((x) => [x.key, x.chosen]);

describe('the tagline and language of a WordPress export (#5966)', () => {
  it('reads them from the channel itself, never from an item', async () => {
    expect(readWxr(bakeryExport(), 'export.xml')).toMatchObject({ language: 'fr-FR', description: TAGLINE });
    expect((await read()).settings).toEqual({ offered: true, tagline: TAGLINE, language: 'fr-FR' });
    // Text as the site shows it, however the export writes its characters.
    const written = async (description: string) => (await read(bakeryExport({ description }))).settings?.tagline;
    expect(await written('Pain &amp; caf&#233;\n  du Cap')).toBe('Pain & café du Cap');
    expect(await written('<![CDATA[Pain &amp; café]]>')).toBe('Pain & café');
    // An export that gives neither offers neither, though its post has a description of its own.
    // Each comes without the other, and a blank tagline says the site has none.
    expect((await read(bakeryExport({ language: '' }))).settings).toEqual({ offered: true, tagline: TAGLINE });
    expect((await read(bakeryExport({ description: null }))).settings).toEqual({ offered: true, language: 'fr-FR' });
    expect((await read(bakeryExport({ description: ' ' }))).settings).toEqual({ offered: true, tagline: '', language: 'fr-FR' });
    expect((await read(bakeryExport({ description: null, language: null }))).settings).toBeUndefined();
    // Into one collection, the site's settings are not what is being imported.
    expect((await read(bakeryExport(), false)).settings).toBeUndefined();
  });

  it('offers them unticked to an established site, and ticks those a new project still has from its starter', async () => {
    const source = await read();
    const state = starter();
    const plan = (opts: Parameters<typeof planPostImport>[3]) => planPostImport(state, structuredClone(source), '2026-12-14', opts);
    const established = plan({});
    expect(established.settings).toEqual([
      { key: 'tagline', value: TAGLINE, now: state.site.description, chosen: false },
      { key: 'language', value: 'fr-FR', now: state.site.language ?? '', chosen: false }
    ]);
    expect(planOperations(established, new Map()).some((o) => o.type === 'site.update')).toBe(false);
    expect(chosen(plan({ starting: STARTING }))).toEqual([
      ['tagline', true],
      ['language', true]
    ]);
    expect(chosen(plan({ starting: ['language'] }))).toEqual([
      ['tagline', false],
      ['language', true]
    ]);
    // The author's choice stands over either default.
    expect(chosen(plan({ starting: STARTING, settings: [] }))).toEqual([
      ['tagline', false],
      ['language', false]
    ]);
    expect(chosen(plan({ settings: ['tagline'] }))).toEqual([
      ['tagline', true],
      ['language', false]
    ]);
  });

  it('says why a language can’t come, and brings the tagline without it', async () => {
    const plan = planPostImport(starter(), await read(bakeryExport({ language: 'not a language' })), '2026-12-14', { starting: STARTING });
    expect(plan.settings).toEqual([
      expect.objectContaining({ key: 'tagline', chosen: true }),
      expect.objectContaining({ key: 'language', chosen: false, problem: 'Language must be a code such as "en" or "en-AU".' })
    ]);
    checkPlan(starter(), plan);
    expect(plan.problems).toEqual([]);
    const { site } = applyOperations(starter(), planOperations(plan, new Map())).state;
    expect([site.description, site.language]).toEqual([TAGLINE, starter().site.language]);
  });

  it('clears a new project’s sample description when the old site has no tagline, and offers an established one nothing', async () => {
    const state = starter();
    const source = await read(bakeryExport({ description: '', language: null }));
    const plan = planPostImport(state, structuredClone(source), '2026-12-14', { starting: STARTING });
    expect(plan.settings).toEqual([{ key: 'tagline', value: '', now: state.site.description, chosen: true }]);
    expect(applyOperations(state, planOperations(plan, new Map())).state.site.description).toBe('');
    expect(planPostImport(state, structuredClone(source), '2026-12-14').settings).toEqual([]);
  });

  it('says why a footer that shows the description can’t hold the tagline, and brings the rest without it', async () => {
    const state = starter();
    const [footer] = taglinePlacements(state);
    footer.node.props.tagline = state.site.description!;
    (footer.def.properties.tagline as { maxLength?: number }).maxLength = TAGLINE.length - 1;
    const plan = planPostImport(state, await read(), '2026-12-14', { starting: STARTING });
    expect(plan.settings).toEqual([
      expect.objectContaining({
        key: 'tagline',
        chosen: false,
        problem: expect.stringContaining('The footer’s tagline shows the site’s description')
      }),
      expect.objectContaining({ key: 'language', chosen: true })
    ]);
    checkPlan(state, plan);
    expect(plan.problems).toEqual([]);
    expect(planOperations(plan, new Map()).filter((o) => o.type === 'site.update')).toEqual([{ type: 'site.update', language: 'fr-FR' }]);
  });

  it('still says an export has nothing to import, unless its settings are chosen on their own', async () => {
    const empty = bakeryExport({ items: '' });
    const none = planPostImport(starter(), await read(empty), '2026-12-14', { starting: STARTING });
    expect(none.problems).toEqual(['export.xml has no posts or pages to import.']);
    const alone = planPostImport(starter(), await read(), '2026-12-14', { starting: STARTING, content: false });
    expect([alone.problems, alone.posts.length, alone.pages.length]).toEqual([[], 0, 0]);
    expect(planOperations(alone, new Map())).toEqual([{ type: 'site.update', description: TAGLINE, language: 'fr-FR' }]);
  });

  it('publishes them in every page’s language, the home page’s description and the feed', async () => {
    const state = starter();
    const plan = selectPlan(planPostImport(state, await read(), '2026-12-14', { starting: STARTING, frontPage: 'replace' }), 'skip');
    expect(plan.problems).toEqual([]);
    expect(postImportPreview('r', plan).frontPage).toMatchObject({ into: true, replace: true });
    const imported = applyOperations(state, planOperations(plan, new Map())).state;
    const live = applyOperations(imported, [{ type: 'site.update', baseUrl: 'https://pain.example' } as EditOperation]).state;
    expect(live.site.name).toBe('Le Pain du Cap');
    const files = generateProject(live);
    expect(files.get('src/app.html')).toContain('lang="fr-FR"');
    const feed = files.get('static/rss.xml');
    expect(feed).toContain('<language>fr-FR</language>');
    expect(feed).toContain(`<description>${TAGLINE}</description>`);
    expect(files.get('src/routes/+page.svelte')).toContain(`<meta name="description" content={${JSON.stringify(TAGLINE)}} />`);
    expect([...files].filter(([, text]) => typeof text === 'string' && text.includes('interior design studio')).map(([f]) => f)).toEqual(
      []
    );
  });
});
