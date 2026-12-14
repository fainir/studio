/**
 * A draft page chosen as a link's destination (#5849) says it is a draft where it is named, and a link that stops the
 * website export says so under it, while a draft's own links, which the website never shows, do not.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { InstanceNode, LinkValue, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { installComponent, makeInstance } from '@engine/install';

/** Renderer code, outside the Node type-check project: loaded by path at run time. */
const EDITOR = '../../src/renderer/src/panels/prop-editors/link-editor';
const STOPS = '../../src/renderer/src/lib/draft-stops';
const PROVIDER = '../../src/renderer/src/components/DraftStopsAt';

type Place = Record<string, unknown>;
let draftStopsAt: (state: ProjectState, place: Place) => (pageId: string) => boolean;
let LinkEditor: FunctionComponent<{ value: LinkValue; state: ProjectState; onChange: () => void }>;
let DraftStopsAt: FunctionComponent<{ state: ProjectState; place: Place; children?: ReactNode }>;

beforeAll(async () => {
  ({ draftStopsAt } = (await import(/* @vite-ignore */ STOPS)) as { draftStopsAt: typeof draftStopsAt });
  ({ LinkEditor } = (await import(/* @vite-ignore */ EDITOR)) as { LinkEditor: typeof LinkEditor });
  ({ DraftStopsAt } = (await import(/* @vite-ignore */ PROVIDER)) as { DraftStopsAt: typeof DraftStopsAt });
});

const DRAFT = 'pg_winter01';
const link: LinkValue = { type: 'page', target: DRAFT };

/** The starter site with a draft page, linked from a button on Home. */
function site(): { state: ProjectState; home: string; place: Place } {
  const state = applyOperations(createStarterState('business', 'Studio', false), [
    { type: 'page.create', pageId: DRAFT, title: 'Winter preview' },
    { type: 'page.update', pageId: DRAFT, draft: true }
  ]).state;
  const home = state.site.homePageId;
  state.pages[home].nodes.n_winter01 = { id: 'n_winter01', kind: 'link', label: 'Winter', appearance: 'primary', link };
  state.pages[home].rootIds.push('n_winter01');
  return { state, home, place: { owner: { kind: 'page', id: home }, instancePath: [], nodeId: 'n_winter01' } };
}

describe('draftStopsAt', () => {
  it('flags a link the published website shows, at its own element only', () => {
    const { state, home, place } = site();
    expect(draftStopsAt(state, place)(DRAFT)).toBe(true);
    expect(draftStopsAt(state, place)(home)).toBe(false);
    expect(draftStopsAt(state, { ...place, nodeId: 'n_other001' })(DRAFT)).toBe(false);
  });

  it('leaves a draft page’s own links alone, and a site held behind one page', () => {
    const { state, home, place } = site();
    const about = state.site.pageOrder.find((p) => p !== home && p !== DRAFT)!;
    state.pages[about].nodes.n_winter02 = { ...state.pages[home].nodes.n_winter01, id: 'n_winter02' };
    state.pages[about].rootIds.push('n_winter02');
    const there = { owner: { kind: 'page', id: about }, instancePath: [], nodeId: 'n_winter02' };
    expect(draftStopsAt(state, there)(DRAFT)).toBe(true);
    state.pages[about].draft = true;
    expect(draftStopsAt(state, there)(DRAFT)).toBe(false);
    state.site.visibility = 'coming-soon';
    expect(draftStopsAt(state, place)(DRAFT)).toBe(false);
  });

  it('flags a contact form’s redirect, from the part selected inside it and from the form’s design', () => {
    const { state, home } = site();
    const def = state.components[installComponent(state, 'contact.form')];
    const form = makeInstance(def, { redirect: link }) as InstanceNode;
    state.pages[home].nodes[form.id] = form;
    state.pages[home].rootIds.unshift(form.id);
    const placed = { owner: { kind: 'page', id: home }, instancePath: [form.id], nodeId: 'n_inside01' };
    const design = { owner: { kind: 'component', id: def.id }, instancePath: [], nodeId: 'n_inside01' };
    expect(draftStopsAt(state, placed)(DRAFT)).toBe(true);
    expect(draftStopsAt(state, design)(DRAFT)).toBe(true);
    expect(draftStopsAt(state, { ...design, owner: { kind: 'component', id: 'c_missing1' } })(DRAFT)).toBe(false);
  });

  it('flags the link of a component’s design that the website shows, not another of the same design', () => {
    const { state, home } = site();
    const node = (id: string) => ({ id, kind: 'link', label: 'Winter', appearance: 'primary', link });
    // The second link is in the design and shown by no placement.
    const def = {
      id: 'c_winter01',
      kind: 'managed',
      owner: 'project',
      name: 'Winter',
      properties: {},
      tree: { rootIds: ['n_shown001'], nodes: { n_shown001: node('n_shown001'), n_unused01: node('n_unused01') } }
    } as never;
    state.components.c_winter01 = def;
    const placed = makeInstance(def, {}) as InstanceNode;
    state.pages[home].nodes[placed.id] = placed;
    state.pages[home].rootIds.push(placed.id);
    const design = (nodeId: string) => ({ owner: { kind: 'component', id: 'c_winter01' }, instancePath: [], nodeId });
    expect(draftStopsAt(state, design('n_shown001'))(DRAFT)).toBe(true);
    expect(draftStopsAt(state, design('n_unused01'))(DRAFT)).toBe(false);
  });

  it('flags the shared header’s link, and nothing while the site is under maintenance', () => {
    const { state } = site();
    const header = state.site.shell.header;
    header.nodes.n_winter04 = { id: 'n_winter04', kind: 'link', label: 'Winter', appearance: 'primary', link };
    header.rootIds.push('n_winter04');
    const place = { owner: { kind: 'shell', id: 'header' }, instancePath: [], nodeId: 'n_winter04' };
    expect(draftStopsAt(state, place)(DRAFT)).toBe(true);
    state.site.visibility = 'maintenance';
    expect(draftStopsAt(state, place)(DRAFT)).toBe(false);
  });
});

describe('draftStopsAt in an entry’s fields', () => {
  /** The journal starter with a draft page and two entries whose link fields go to it, shown by the layout’s button. */
  function journal() {
    const state = applyOperations(createStarterState('journal', 'Studio', false), [
      { type: 'page.create', pageId: DRAFT, title: 'Winter preview' },
      { type: 'page.update', pageId: DRAFT, draft: true }
    ]).state;
    const collection = Object.values(state.collections).find((c) => c.settings.template && Object.keys(c.entries).length > 1)!;
    collection.settings.fields.more = { type: 'link', label: 'Read more' } as never;
    collection.settings.fields.spare = { type: 'link', label: 'Reference' } as never;
    const [first, second] = Object.values(collection.entries);
    for (const e of [first, second]) {
      e.draft = false;
      e.values = { ...e.values, more: link, spare: link };
    }
    const template = collection.settings.template!;
    const button = { id: 'n_more0001', kind: 'link', label: 'More', appearance: 'primary', link: { $entry: 'field.more' } };
    template.nodes.n_more0001 = button as never;
    template.rootIds.push('n_more0001');
    const place = (entryId: string, field: string) => ({ collectionId: collection.settings.id, entryId, field });
    return { state, template, first, second, place };
  }

  it('flags the field a layout shows, in each entry that fills it, and no field the website never shows', () => {
    const { state, first, second, place } = journal();
    expect(draftStopsAt(state, place(first.id, 'more'))(DRAFT)).toBe(true);
    expect(draftStopsAt(state, place(second.id, 'more'))(DRAFT)).toBe(true);
    expect(draftStopsAt(state, place(first.id, 'spare'))(DRAFT)).toBe(false);
  });

  it('leaves an unused field alone while a fixed button of the layout stops the export', () => {
    const { state, template, first, place } = journal();
    template.nodes.n_winter03 = { id: 'n_winter03', kind: 'link', label: 'Winter', appearance: 'primary', link };
    template.rootIds.push('n_winter03');
    expect(draftStopsAt(state, place(first.id, 'spare'))(DRAFT)).toBe(false);
  });

  it('flags a list field whose rows leave their link to the field’s default', () => {
    const { state, first, place } = journal();
    const collection = state.collections[place(first.id, 'rows').collectionId];
    collection.settings.fields.rows = {
      type: 'list',
      label: 'Rows',
      itemLabel: 'Row',
      fields: { to: { type: 'link', label: 'To', default: link } }
    } as never;
    first.values = { ...first.values, rows: [{ id: 'row_one1' }] as never };
    expect(draftStopsAt(state, place(first.id, 'rows'))(DRAFT)).toBe(true);
    expect(draftStopsAt(state, place(first.id, 'spare'))(DRAFT)).toBe(false);
  });

  it('flags nothing in an entry that is itself a draft', () => {
    const { state, first, place } = journal();
    first.draft = true;
    expect(draftStopsAt(state, place(first.id, 'more'))(DRAFT)).toBe(false);
  });
});

describe('the link editor', () => {
  const render = (state: ProjectState, place: Place, value: LinkValue) =>
    renderToStaticMarkup(createElement(DraftStopsAt, { state, place }, createElement(LinkEditor, { value, state, onChange: () => {} })));

  it('names a chosen draft as one and says, on the control, that it stops the export', () => {
    const { state, place } = site();
    const html = render(state, place, link);
    expect(html).toContain('aria-label="Page: Winter preview, Draft, /winter-preview/"');
    expect(html).toContain('<span class="badge">Draft</span>');
    const note = /<div class="field-hint" id="([^"]+)"><span class="field-warning">Winter preview is a draft/.exec(html);
    expect(note).not.toBeNull();
    expect(html).toContain(`aria-describedby="${note![1]}"`);
  });

  it('keeps the draft badge, without the warning, where the link holds nothing back', () => {
    const { state, place } = site();
    const html = render(state, { ...place, nodeId: 'n_other001' }, link);
    expect(html).toContain('<span class="badge">Draft</span>');
    expect(html).not.toContain('field-warning');
  });

  it('says nothing of a published page', () => {
    const { state, home, place } = site();
    const html = render(state, place, { type: 'page', target: home });
    expect(html).not.toContain('Draft');
    expect(html).not.toContain('field-warning');
  });
});
