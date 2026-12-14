/**
 * Links to sections their pages do not have stop the website's build, which refuses each (#6260): the Publish dialog
 * says them as what stops the website, before a folder is chosen, and not among what is only worth checking. A link on
 * a draft, which is not built, does not stop it, nor does anything while the holding page is all the website builds.
 */
import { describe, expect, it } from 'vitest';
import type { InstanceNode, PageDoc, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { validateState } from '@pipeline/validate';
import * as readiness from '../../src/renderer/src/lib/publish-readiness';

const placed = (s: ProjectState, pageId: string, componentId: string) =>
  Object.values(s.pages[pageId].nodes).find(
    (n): n is InstanceNode => n.kind === 'instance' && s.components[n.definitionId]?.componentId === componentId
  )!;

/** The business starter with Home's hero button going to #booking, which no section has. */
function site(): ProjectState {
  const s = createStarterState('business', 'Studio', false);
  placed(s, s.site.homePageId, 'hero.split').props.primaryLink = { type: 'anchor', target: 'booking' };
  return s;
}

const facts = (r: ReturnType<typeof readiness.websiteReadiness>) =>
  readiness.publishStops({
    readOnly: false,
    aiBusy: false,
    heldBack: false,
    toolsSettingUp: false,
    ...readiness.contentFacts({ ...r, sourceSyncs: [] }, [])
  });

describe('links to missing sections before the website goes out', () => {
  it('stop the website, named as Project health names them, at the link', () => {
    const s = site();
    const r = readiness.websiteReadiness(s, '2026-12-14');
    expect(r.sectionLinkStops.map((d) => d.code)).toEqual(['LINK_SECTION_MISSING']);
    expect(r.sectionLinkStops[0].message).toMatch(/goes to #booking/);
    expect(facts(r)).toContainEqual({ at: 'section-links', kind: 'blocker' });
    expect(readiness.firstBlocker(facts(r))?.at).toBe('section-links');
    // Its element, which the dialog's row opens, as Project health's does.
    expect(r.sectionLinkStops[0]).toMatchObject({ owner: { kind: 'page', id: s.site.homePageId } });
    expect(r.sectionLinkStops[0].nodeId).toBe(placed(s, s.site.homePageId, 'hero.split').id);
  });

  it('are not counted again among Project health’s advice', () => {
    const s = site();
    const r = readiness.websiteReadiness(s, '2026-12-14');
    const health = validateState(s);
    expect(health.some((d) => d.code === 'LINK_SECTION_MISSING')).toBe(true);
    const left = readiness.withoutSectionLinkStops(health, r.sectionLinkStops);
    expect(left.some((d) => d.code === 'LINK_SECTION_MISSING')).toBe(false);
    expect(left).toHaveLength(health.length - 1);
  });

  it('leave out a link on a draft, which the build never reaches, though Project health still lists it', () => {
    const s = createStarterState('business', 'Studio', false);
    const home = s.pages[s.site.homePageId];
    const draft: PageDoc = { ...structuredClone(home), id: 'p_draft', title: 'Spring offer', route: '/spring-offer/', draft: true };
    s.pages[draft.id] = draft;
    s.site.pageOrder.push(draft.id);
    placed(s, draft.id, 'hero.split').props.primaryLink = { type: 'anchor', target: 'booking' };
    expect(validateState(s).filter((d) => d.code === 'LINK_SECTION_MISSING')).toHaveLength(1);
    const r = readiness.websiteReadiness(s, '2026-12-14');
    expect(r.sectionLinkStops).toEqual([]);
    expect(facts(r).some((stop) => stop.kind === 'blocker')).toBe(false);
  });

  it('stop nothing while Coming soon or Maintenance is on', () => {
    const s = site();
    for (const visibility of ['coming-soon', 'maintenance']) {
      const r = readiness.websiteReadiness({ ...s, site: { ...s.site, visibility } } as ProjectState, '2026-12-14');
      expect(r.sectionLinkStops).toEqual([]);
      expect(facts(r).some((stop) => stop.at === 'section-links')).toBe(false);
    }
  });

  it('leave a starter with none free to go out', () => {
    const r = readiness.websiteReadiness(createStarterState('business', 'Studio', false), '2026-12-14');
    expect(r.sectionLinkStops).toEqual([]);
  });
});
