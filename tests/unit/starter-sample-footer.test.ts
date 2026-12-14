/**
 * The Business kit's footer as Foundation's release writes it (#6243): a copyright line that adds the sample business
 * to the site's name, and a tagline of its own that is no description. Project health names both while the footer
 * still shows them, and a project made from a WordPress site lets both go with its import (#6130), keeping the holder
 * and the year. The committed development release still has the plain line and a tagline that says the description,
 * so this file gives the loaded kit the release's footer before anything reads it.
 */
import { describe, expect, it } from 'vitest';
import { findTheme } from '@catalogue/index';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { samplePlace } from '@pipeline/sample-content';
import { starterPartMarks } from '@shared/starter-parts';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';
import { starterContent } from '../../src/main/posts-import/starter-content';

const SAMPLE_LINE = '© {year} {siteName}. Interior design for homes and small workplaces in Millbrook.';
const SAMPLE_TAGLINE = 'The first thing we make you is easy to change.';

const kit = findTheme('foundation')!.siteKits!.find((k) => k.id === 'business')!;
const footerProps = (Object.values(kit.footer!.nodes)[0] as unknown as { props: Record<string, unknown> }).props;
footerProps.copyright = SAMPLE_LINE;
footerProps.tagline = SAMPLE_TAGLINE;

const apply = (state: ProjectState, ops: unknown[]) => applyOperations(state, ops as EditOperation[]).state;
const footerNode = (state: ProjectState) => state.site.shell.footer.rootIds[0];
const footer = (state: ProjectState) =>
  (state.site.shell.footer.nodes[footerNode(state)] as unknown as { props: Record<string, unknown> }).props;
const setFooter = (state: ProjectState, prop: string, value: unknown) =>
  apply(state, [{ type: 'instance.setProp', owner: { kind: 'shell', id: 'footer' }, nodeId: footerNode(state), prop, value }]);
const footerSamples = (state: ProjectState) =>
  validateState(state)
    .filter((d) => d.code === 'SAMPLE_STARTER_COPY' && d.owner?.kind === 'shell' && d.owner.id === 'footer')
    .map((d) => (samplePlace(d) as { prop?: string }).prop);

/** A new Business site whose Home has none of the starter's sections, as Replace Home leaves it. */
function business(name = 'Tide Kiln Review'): ProjectState {
  const state = createStarterState('business', name, false);
  const home = state.pages[state.site.homePageId];
  return apply(
    state,
    home.rootIds.map((nodeId) => ({ type: 'node.remove', owner: { kind: 'page', id: home.id }, nodeId }))
  );
}

describe('the Business kit’s footer copyright and tagline (#6243)', () => {
  it('names the copyright line while it adds the sample business, and not once it is the site’s own', () => {
    const state = business();
    expect(footer(state).copyright).toBe('© {year} Tide Kiln Review. Interior design for homes and small workplaces in Millbrook.');
    expect(footerSamples(state)).toEqual(expect.arrayContaining(['copyright', 'tagline']));
    // Project health shows the line's words, the sample business and all.
    const named = validateState(state).find(
      (d) => d.code === 'SAMPLE_STARTER_COPY' && (samplePlace(d) as { prop?: string }).prop === 'copyright'
    )!;
    expect(named.sample?.words).toMatch(/Tide Kiln Review\. Interior design for homes and small workplaces in Millbrook\.$/);
    // A rename carries the holder, and the sample words are still the kit's.
    const renamed = apply(state, [{ type: 'site.update', name: 'Kalk Bay Pottery' }]);
    expect(footer(renamed).copyright).toBe('© {year} Kalk Bay Pottery. Interior design for homes and small workplaces in Millbrook.');
    expect(footerSamples(renamed)).toContain('copyright');
    // The holder and the year alone, or a credit the author wrote, are the site's own.
    for (const line of [
      '© {year} Tide Kiln Review.',
      '© {year} Tide Kiln Review. All rights reserved.',
      '© 2026 Tide Kiln Review. Photos by Ama.'
    ])
      expect(footerSamples(setFooter(state, 'copyright', line))).not.toContain('copyright');
  });

  it('lets the sample words of the copyright line and the kit’s own tagline go with a WordPress import', () => {
    const before = business();
    const after = apply(before, [{ type: 'site.update', description: 'A teaching pottery on the harbor in Kalk Bay' }]);
    const out = starterContent(before, after)!;
    const year = String(new Date().getFullYear());
    expect(out.preview.tagline).toBe(SAMPLE_TAGLINE);
    expect(out.preview.copyright).toEqual({
      line: `© ${year} Tide Kiln Review. Interior design for homes and small workplaces in Millbrook.`,
      plain: `© ${year} Tide Kiln Review.`
    });
    const cleaned = apply(after, out.operations);
    expect(footer(cleaned).tagline).toBe('');
    expect(footer(cleaned).copyright).toBe('© {year} Tide Kiln Review.');
    // Project health has no sample left in the footer.
    expect(footerSamples(cleaned)).toEqual([]);
  });

  it('follows a site name the import brings', () => {
    const before = business();
    const after = apply(before, [{ type: 'site.update', name: 'Kalk Bay Pottery' }]);
    const out = starterContent(before, after)!;
    expect(footer(apply(after, out.operations)).copyright).toBe('© {year} Kalk Bay Pottery.');
  });

  it('takes the kit’s words from a footer changed otherwise, such as by a rename before the import', () => {
    const renamed = apply(business(), [{ type: 'site.update', name: 'Kalk Bay Pottery' }]);
    const linked = setFooter(business(), 'links', []);
    for (const state of [renamed, linked]) {
      const cleaned = apply(state, starterContent(state, state)!.operations);
      expect(footer(cleaned).tagline).toBe('');
      expect(footer(cleaned).copyright).toBe(`© {year} ${state.site.name}.`);
    }
  });

  it('leaves the author’s own credit and tagline as they are', () => {
    const written = setFooter(business(), 'copyright', '© {year} Tide Kiln Review. Website by Ama.');
    const own = setFooter(written, 'tagline', 'Classes on the harbor.');
    const out = starterContent(own, own);
    expect(out?.preview.copyright).toBeUndefined();
    expect(out?.preview.tagline).toBeUndefined();
    const cleaned = out ? apply(own, out.operations) : own;
    expect(footer(cleaned).copyright).toBe('© {year} Tide Kiln Review. Website by Ama.');
    expect(footer(cleaned).tagline).toBe('Classes on the harbor.');
    // Marked as the kit made it, the author's own credit still stays.
    const marked = { ...written, manifest: { ...written.manifest, starterParts: starterPartMarks(written) } };
    expect(starterContent(marked, marked)?.preview.copyright).toBeUndefined();
  });
});
