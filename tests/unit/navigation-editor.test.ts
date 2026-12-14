import { describe, expect, it } from 'vitest';
import type { ListItem, OwnerRef, ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { shellMenu } from '@engine/tree';
import { menuMoveAnnouncement, menuPlaces, moveLandsUnder, planRowMove } from '../../src/renderer/src/lib/list-editor';
import { menuLinkSummary, shortAddress } from '../../src/renderer/src/lib/menu-links';
import { headerOrderDifferences, menuOrderNote } from '../../src/renderer/src/lib/page-navigation';

// The header menu's editor (#5926): where each link stands in the menu visitors see, where a move takes it, what a
// closed row says about where it goes, and where the menu's own order parts from Pages.

const HEADER: OwnerRef = { kind: 'shell', id: 'header' };
const apply = (s: ProjectState, ops: EditOperation[]) => applyOperations(s, ops).state;
const menu = (s: ProjectState) => shellMenu(s, 'header')!.node;
const links = (s: ProjectState) => menu(s).props.links as ListItem[];
const row = (id: string, sub = false): ListItem => ({ id, label: id, sub });

describe('a menu link’s place (#5926)', () => {
  const items = [row('home'), row('work'), row('w1', true), row('w2', true), row('contact')];

  it('names its submenu, its place there, and the top-level link above it', () => {
    expect(menuPlaces(items)).toEqual([
      { parent: null, position: 0, count: 3, above: null },
      { parent: null, position: 1, count: 3, above: 0 },
      { parent: 1, position: 0, count: 2, above: 1 },
      { parent: 1, position: 1, count: 2, above: 1 },
      { parent: null, position: 2, count: 3, above: 1 }
    ]);
  });

  it('says where a move lands: into the submenu above, out of its own, or nowhere new', () => {
    expect(moveLandsUnder(items, 2, 1)).toBe('home');
    expect(moveLandsUnder(items, 3, 2)).toBe('work');
    expect(moveLandsUnder(items, 3, 4)).toBe('contact');
    expect(moveLandsUnder(items, 2, 2)).toBeUndefined();
  });

  it('keeps a link that was at the top level there, as the move plan does', () => {
    // A link moved to the top keeps its "show under" setting; moving it down again does not put it in a submenu.
    const first = [row('x', true), row('home'), row('work')];
    expect(planRowMove(first, true, 0, 1)!.top).toEqual(['x']);
    expect(moveLandsUnder(first, 0, 1)).toBeNull();
  });

  it('is said after a move among its own submenu or the top level, with the links that went with it', () => {
    const [, , w1] = menuPlaces(items);
    expect(menuMoveAnnouncement('Residential', w1, 'Work')).toBe('Residential is now 1 of 2 under Work.');
    expect(menuMoveAnnouncement('Work', menuPlaces(items)[1], null, 2)).toBe(
      'Work is now 2 of 3 in the menu itself, with the 2 links under it.'
    );
  });
});

describe('where a closed menu row says it goes (#5926)', () => {
  const s = createStarterState('business', 'Test Studio', false);
  const id = (title: string) => s.site.pageOrder.find((p) => s.pages[p].title === title)!;
  const say = (label: string, link: Record<string, unknown>, state = s) => menuLinkSummary(state, { id: 'l', label, link });

  it('says nothing more for a page link named as its page', () => {
    expect(say('About', { type: 'page', target: id('About') })).toBeUndefined();
    expect(say('About', { type: 'page', target: id('About'), newTab: true })).toBe('Opens in a new tab');
  });

  it('names the page of a link labelled otherwise, and a section by its ID when the page has no such section', () => {
    expect(say('Our studio', { type: 'page', target: id('About') })).toBe('About page');
    expect(say('Approach', { type: 'page', target: id('Home'), anchor: 'nowhere' })).toBe('Home, the #nowhere section');
  });

  it('names a page by its address when another page has its title', () => {
    const twin = apply(s, [{ type: 'page.create', pageId: 'pg_about2', title: 'About', route: '/studio/about/' }]);
    expect(say('About', { type: 'page', target: 'pg_about2' }, twin)).toBe('The page at /studio/about/');
  });

  it('says the address of another site, an email or a phone, and a link that goes nowhere', () => {
    expect(say('Journal', { type: 'url', target: 'https://www.journal.example.com/' })).toBe('journal.example.com');
    expect(say('Instagram', { type: 'url', target: 'https://instagram.com/studio', newTab: true })).toBe(
      'instagram.com/studio, in a new tab'
    );
    expect(say('Root', { type: 'url', target: '/' })).toBe('/');
    expect(say('Email', { type: 'email', target: 'hello@example.com' })).toBe('Email to hello@example.com');
    expect(say('Call', { type: 'tel', target: '+44 20 7946 0000' })).toBe('Call +44 20 7946 0000');
    expect(say('Soon', { type: 'url', target: '' })).toBe('Goes nowhere yet');
    expect(say('Soon', { type: 'none', target: '' })).toBe('Goes nowhere yet');
  });

  it('shortens an address without losing a lone slash', () => {
    expect(shortAddress('https://www.example.com/a/')).toBe('example.com/a');
    expect(shortAddress('/')).toBe('/');
  });
});

describe('where the header menu’s own order parts from Pages (#5926)', () => {
  /** The business starter with Lookbook, and Kitchens and Baths in its submenu. */
  function site(): ProjectState {
    return apply(createStarterState('business', 'Test Studio', false), [
      { type: 'page.create', pageId: 'pg_lookbook', title: 'Lookbook', addToNavigation: true },
      { type: 'page.create', pageId: 'pg_kitchens', title: 'Kitchens', route: '/lookbook/kitchens/', addToNavigation: true },
      { type: 'page.create', pageId: 'pg_baths001', title: 'Baths', route: '/lookbook/baths/', addToNavigation: true }
    ]);
  }
  const move = (s: ProjectState, label: string, index: number): EditOperation => ({
    type: 'instance.listMove',
    owner: HEADER,
    nodeId: menu(s).id,
    prop: 'links',
    itemId: links(s).find((l) => l.label === label)!.id,
    index
  });

  it('finds nothing while the menu is in Pages order', () => {
    expect(headerOrderDifferences(site(), menu(site()).id)).toEqual([]);
  });

  it('names the submenu and the first pair in another order, in Pages’ own titles', () => {
    let s = site();
    const at = links(s).findIndex((l) => l.label === 'Kitchens');
    s = apply(s, [move(s, 'Baths', at)]);
    const lookbook = links(s).find((l) => l.label === 'Lookbook')!.id;
    const kitchens = links(s).find((l) => l.label === 'Kitchens')!.id;
    const renamed = links(s).map((l) => (l.id === kitchens ? { ...l, label: 'Cabinets' } : l));
    s = apply(s, [{ type: 'instance.setProp', owner: HEADER, nodeId: menu(s).id, prop: 'links', value: renamed }]);
    const differs = headerOrderDifferences(s, menu(s).id);
    expect(differs).toEqual([{ under: lookbook, underLabel: 'Lookbook', pages: 'Kitchens', menu: 'Baths' }]);
    expect(menuOrderNote(differs[0], true)).toBe('Under Lookbook, Pages lists Kitchens before Baths');
    expect(menuOrderNote(differs[0])).toBe('Pages lists Kitchens before Baths');
  });

  it('finds nothing while the menu follows the pages', () => {
    let s = site();
    s = apply(s, [
      move(
        s,
        'Baths',
        links(s).findIndex((l) => l.label === 'Kitchens')
      )
    ]);
    s = apply(s, [{ type: 'site.update', headerMenuOrder: 'follow' }]);
    expect(headerOrderDifferences(s, menu(s).id)).toEqual([]);
  });
});
