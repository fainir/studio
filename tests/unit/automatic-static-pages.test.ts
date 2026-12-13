import { describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject, entryFile, STYLES_DIR } from '@generator/index';
import { archiveFile } from '@generator/archive';
import { HYDRATED_PAGE_JS, staticHtmlVerdict, staticPageIds, staticPageModule } from '@generator/static-pages';
import { archivePages, isIndexArchive } from '@shared/archives';
import { siteEntries } from '@shared/collections';
import type { ProjectState } from '@shared/types';

const journal = () => createStarterState('journal', 'Studio', false);
const moduleOf = (file: string) => file.replace('+page.svelte', '+page.js');

describe('automatic scripts on prebuilt routes', () => {
  it('uses the active release’s checks across themes and keeps an edited component interactive', () => {
    const s = createStarterState('studio', 'Studio', true, 'foundation-alt');
    expect(s.site.themeId).toBe('foundation-alt');
    const home = s.pages[s.site.homePageId];
    const first = home.nodes[home.rootIds[0]];
    if (first.kind !== 'instance') throw new Error('Expected the starter hero');
    const file = staticPageModule(home);
    expect(generateProject(s).get(file)).toContain('export const csr = false;');
    s.components[first.definitionId].source += '\n<script module>export const changed = true;</script>';
    expect(generateProject(s).has(file)).toBe(false);
    expect(staticHtmlVerdict(s, home.id)).toMatchObject({ static: false, blocker: 'code' });
  });

  it('defaults to HTML for checked content, while the gallery and the editor still run', () => {
    const s = createStarterState('business', 'Studio', false);
    const [home, about, contact] = s.site.pageOrder;
    expect(staticHtmlVerdict(s, home).static).toBe(false);
    expect(staticPageIds(s)).toEqual([about, contact]);
    const clean = generateProject(s);
    const dev = generateProject(s, { instrument: true });
    // The production build can inline the shared stylesheet in every document. Entrance effects have their
    // own public selectors so ordinary HTML stays free of the editor's data-so- markers.
    const css = clean.get(`${STYLES_DIR}/site.css`)!;
    expect(css).toContain('[data-appear-word]');
    expect(css).toContain('[data-appear-line]');
    expect(css).not.toContain('data-so-');
    expect(clean.has(staticPageModule(s.pages[home]))).toBe(false);
    for (const id of [about, contact]) {
      const file = staticPageModule(s.pages[id]);
      expect(clean.get(file)).toContain('export const csr = false;');
      expect(clean.get(file)).toContain('soStaticHeader: true');
      expect(dev.get(file)).toBe(HYDRATED_PAGE_JS);
    }
  });

  it('lets authors require scripts, prefer plain HTML or return to automatic', () => {
    const s = createStarterState('business', 'Studio', false);
    const pageId = s.site.pageOrder[1];
    const file = staticPageModule(s.pages[pageId]);
    const set = (state: ProjectState, preferStaticHtml: boolean | 'auto') =>
      applyOperations(state, [{ type: 'page.update', pageId, preferStaticHtml }]).state;
    const always = set(s, false);
    expect(always.pages[pageId].preferStaticHtml).toBe(false);
    expect(generateProject(always).has(file)).toBe(false);
    const plain = set(always, true);
    expect(generateProject(plain).get(file)).not.toContain('soStaticAppear');
    const auto = set(plain, 'auto');
    expect(Object.hasOwn(auto.pages[pageId], 'preferStaticHtml')).toBe(false);
    expect(generateProject(auto).get(file)).toContain('soStaticAppear: true');
    expect(generateProject(auto).get(file)).toBe(generateProject(s).get(file));
  });

  it('prebuilds posts and archive pages without hydration, retaining interactive browse controls only on their index', () => {
    const s = journal();
    const entries = siteEntries(s);
    const archives = archivePages(s);
    expect(entries.length).toBeGreaterThan(0);
    expect(archives.some(isIndexArchive)).toBe(true);
    expect(archives.some((a) => !isIndexArchive(a))).toBe(true);
    const posts = entries.map(({ route }) => moduleOf(entryFile(route)));
    const pages = archives.map(({ route }) => moduleOf(archiveFile(route)));
    const files = generateProject(s);
    const dev = generateProject(s, { instrument: true });
    for (const path of [...posts, ...pages]) {
      expect(files.get(path), path).toContain('export const csr = false;');
      expect(files.get(path), path).toContain('soStaticHeader: true');
      expect(dev.get(path), path).toBe(HYDRATED_PAGE_JS);
    }
    const browsing = applyOperations(s, [{ type: 'collection.update', collectionId: 'journal', browse: { search: true } }]).state;
    const filtered = generateProject(browsing);
    for (const [i, path] of pages.entries()) expect(filtered.has(path), path).toBe(!isIndexArchive(archives[i]));
    for (const path of posts) expect(filtered.get(path)).toBe(files.get(path));
  });

  it('keeps scripts for an interactive entry template and for unverified shared code', () => {
    const s = journal();
    const { template } = s.collections.journal.settings;
    const root = template.nodes[template.rootIds[0]];
    if (root.kind !== 'element') throw new Error('Missing entry section');
    root.appear = 'lift';
    const files = generateProject(s);
    for (const { route } of siteEntries(s)) expect(files.has(moduleOf(entryFile(route)))).toBe(false);
    for (const { route } of archivePages(s)) expect(files.has(moduleOf(archiveFile(route)))).toBe(true);
    const header = Object.values(s.site.shell!.header!.nodes).find((n) => n.kind === 'instance')!;
    s.components[header.definitionId].source += '\n<!-- user code -->';
    const edited = generateProject(s);
    for (const { route } of archivePages(s)) expect(edited.has(moduleOf(archiveFile(route)))).toBe(false);
  });
});
