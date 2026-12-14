/**
 * A first-party theme installed from its signed release (#4981) is SiteOrigin's own, as a committed one is: its code
 * places as the app's when Add page brings its sections in (#5866), rather than being held to the assistant's policy,
 * and so does an earlier signed release kept for the project that adopted it. An unsigned installed release whose code
 * nobody reviewed still is, and its contact form's defaults are still the batch's to answer for.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OwnerRef, ProjectState } from '@shared/types';
import { findTheme, registerPacks, type ThemePack } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { formRoutingChanges } from '@engine/form-routing';
import { ProjectSession } from '../../src/main/project/session';
import { releaseAs, restorePacks, type ReleaseKind } from './fixtures/packs';

const INTRO = 'foundation.intro.page';
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  await restorePacks();
});

/** Foundation as it reached the app as `kind`, its code changed by `change`. */
function foundationAs(kind: ReleaseKind, change: (source: string) => string = (s) => s, over: Partial<ThemePack> = {}): ThemePack {
  const f = structuredClone(findTheme('foundation')!);
  return {
    ...f,
    ...releaseAs(kind),
    ...over,
    components: f.components.map((c) => (c.kind === 'code' && c.source ? { ...c, source: change(c.source) } : c))
  };
}

/** `pack` with its contact form's tone starting on `tone`. */
function withFormTone(pack: ThemePack, tone: string): ThemePack {
  return {
    ...pack,
    components: pack.components.map((c) =>
      c.id === 'foundation.contact.form' && c.variantAxes?.tone
        ? { ...c, variantAxes: { ...c.variantAxes, tone: { ...c.variantAxes.tone, default: tone } } }
        : c
    )
  };
}

/**
 * The catalogue as a person who installed Foundation alone has it: `pack`, and `kept` kept for the projects that adopted
 * them. No other release (the committed development theme reuses Foundation's code) vouches for its code.
 */
function register(pack: ThemePack, kept: ThemePack[] = []): void {
  registerPacks([pack], kept);
}

/** A blank Foundation site, which has not placed the page introduction yet: Add page installs it. */
async function session(state = createStarterState('blank', 'Harbour', false)): Promise<ProjectSession> {
  expect(state.components[INTRO]).toBeUndefined();
  const dir = mkdtempSync(join(tmpdir(), 'so-first-party-session-'));
  dirs.push(dir);
  return ProjectSession.create(dir, state);
}

/** Add page with the dialog's defaults (the theme's page introduction, in both menus), or with both menus off. */
const addPage = (s: ProjectSession, title: string, menus = true) =>
  s.apply(
    {
      operations: [{ type: 'page.create', title, layoutId: 'intro', ...(menus ? { addToNavigation: true } : { addToFooter: false }) }]
    },
    { label: `Add page ${title}`, source: 'user' }
  );

const pageCount = (state: ProjectState) => Object.keys(state.pages).length;

describe('Add page on a signed first-party theme (#5866)', () => {
  it.each([
    ['Client stories', true],
    ['Site search', false]
  ] as const)('adds “%s” with the page introduction in one undoable step (menus %s)', async (title, menus) => {
    register(foundationAs('signed'));
    const s = await session();
    const before = structuredClone(s.state);
    const revision = s.revision;
    const r = await addPage(s, title, menus);
    expect(r.error).toBeUndefined();
    expect(r.ok).toBe(true);
    expect(s.revision).toBe(revision + 1);
    expect(pageCount(s.state)).toBe(pageCount(before) + 1);
    expect(s.state.components[INTRO]).toMatchObject({ owner: 'theme', kind: 'code' });
    const result = r.results![0] as { pageId: string; addedToNavigation?: boolean };
    const linked = JSON.stringify(s.state.site.shell).includes(result.pageId);
    expect(linked).toBe(menus);
    // One step: a single undo takes the page, its section and its links back out.
    expect((await s.undo()).ok).toBe(true);
    expect(pageCount(s.state)).toBe(pageCount(before));
    expect(s.state.components[INTRO]).toBeUndefined();
  });

  it('places the code of an earlier signed release kept for the project that adopted it', async () => {
    const v1 = foundationAs('signed', (src) => src, { version: '0.0.9', digest: 'a'.repeat(64) });
    register(v1);
    const state = createStarterState('blank', 'Harbour', false);
    expect(state.themeLock.theme).toMatchObject({ version: '0.0.9', digest: 'a'.repeat(64) });
    // A newer signed release is installed since, whose page introduction's code is not the adopted one's.
    register(
      foundationAs('signed', (src) => `${src}\n<!-- 1.0 -->\n`, { version: '1.0.0', digest: 'b'.repeat(64) }),
      [v1]
    );
    const s = await session(state);
    const r = await addPage(s, 'Client stories');
    expect(r.error).toBeUndefined();
    expect(s.state.components[INTRO].source).toBe(v1.components.find((c) => c.id === INTRO)!.source);
  });

  it('still holds an unsigned installed release’s own code to the assistant’s policy', async () => {
    // A copy of Foundation installed without a signature, whose code differs from any reviewed release's.
    register(foundationAs('unsigned', (src) => `${src}\n<!-- changed -->\n`));
    const s = await session();
    const r = await addPage(s, 'Client stories');
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(/may not use elements whose tag is computed/);
    expect(s.state.components[INTRO]).toBeUndefined();
  });

  it.each([
    ['signed', false],
    ['unsigned', true]
  ] as const)('asks about a %s release’s contact form, as it ships: %s', (kind, asked) => {
    register(foundationAs(kind));
    const blank = createStarterState('blank', 'Forms', false);
    const home: OwnerRef = { kind: 'page', id: blank.site.homePageId };
    const after = applyOperations(blank, [{ type: 'node.insert', owner: home, parentId: null, componentId: 'contact.form' }]).state;
    // A first-party release's form sends where the app ships it to; an unsigned one's defaults are the batch's.
    expect(formRoutingChanges(blank, after).length > 0).toBe(asked);
  });

  it.each([
    ['as it ships', (f: ThemePack) => f, false],
    ['with another default variant', (f: ThemePack) => withFormTone(f, 'inverse'), true]
  ] as const)('asks about an unsigned release’s contact form %s, beside a kept signed release: %s', (_, change, asked) => {
    // A signed release kept for another project vouches only for a form exactly as it shipped it.
    const kept = foundationAs('signed', (src) => src, { version: '0.0.9', digest: 'a'.repeat(64) });
    register(change(foundationAs('unsigned')), [kept]);
    const blank = createStarterState('blank', 'Forms', false);
    const home: OwnerRef = { kind: 'page', id: blank.site.homePageId };
    const after = applyOperations(blank, [{ type: 'node.insert', owner: home, parentId: null, componentId: 'contact.form' }]).state;
    expect(formRoutingChanges(blank, after).length > 0).toBe(asked);
  });
});
