// What the AI composer's next message may change (issue #513) starts again from the selected element, or the page
// with none, whenever the editor shows something else: a choice of the whole site, or of a whole component while it
// is edited everywhere, never carries into the next view. An update that names its own scope keeps it.
import { describe, expect, it, vi } from 'vitest';
import type { ElementRef } from '@shared/types';

vi.stubGlobal('window', { builder: { project: { saveLocalState: async () => {} }, ai: { stop: async () => {} }, platform: 'darwin' } });

// The editor's store is DOM code, outside this test project's types: loaded by a path the type checker does not
// follow, with just the shapes this test uses.
interface EditorState {
  conversation: { id: string } | null;
  chatMode: 'ask' | 'edit';
  chatVariations: string | null;
  chatDraftSettings: Record<string, { mode: 'ask' | 'edit'; pageOnly?: true }>;
  chatDrafts: Record<string, string>;
  chatImages: Record<string, string[]>;
  chatTargetSite: string | null;
  chatDraftScopes: Record<string, EditorState['chatContextEnabled']>;
  pageId: string | null;
  selection: ElementRef | null;
  definitionMode: { definitionId: string; returnPageId: string } | null;
  chatContextEnabled: { page: boolean; scope: 'selection' | 'page' | 'site' };
  toasts: unknown[];
}
const load = (path: string) => import(/* @vite-ignore */ path);
const { getState, setState } = (await load('../../src/renderer/src/store')) as {
  getState: () => EditorState;
  setState: (p: Partial<EditorState>) => void;
};

const ref = (nodeId: string): ElementRef => ({ owner: { kind: 'page', id: 'pg_home' }, instancePath: [], nodeId });
const scope = () => getState().chatContextEnabled.scope;
const choose = (s: 'page' | 'site') => setState({ chatContextEnabled: { page: true, scope: s } });

describe('the scope of the next AI message', () => {
  it('starts again when the page, the component edited everywhere or the selected element changes', () => {
    setState({ pageId: 'pg_home', selection: null, definitionMode: null, chatContextEnabled: { page: true, scope: 'selection' } });
    choose('site');
    // Nothing the editor shows has changed.
    setState({ pageId: 'pg_home', toasts: [] });
    setState({ selection: null });
    expect(scope()).toBe('site');
    setState({ pageId: 'pg_about' });
    expect(scope()).toBe('selection');
    choose('page');
    setState({ selection: ref('n_hero') });
    expect(scope()).toBe('selection');
    choose('site');
    // The same element, picked again.
    setState({ selection: ref('n_hero') });
    expect(scope()).toBe('site');
    setState({ selection: null });
    expect(scope()).toBe('selection');
    // Whole component, chosen while editing a component everywhere, ends with it, selection or not.
    setState({ definitionMode: { definitionId: 'proj.hero', returnPageId: 'pg_about' }, selection: null });
    choose('site');
    setState({ definitionMode: null });
    expect(scope()).toBe('selection');
    setState({ definitionMode: { definitionId: 'proj.hero', returnPageId: 'pg_about' }, selection: ref('heading') });
    choose('site');
    setState({ definitionMode: null, selection: null });
    expect(scope()).toBe('selection');
  });

  it('keeps the scope an update names with what it shows', () => {
    setState({ pageId: 'pg_home', selection: ref('n_hero'), definitionMode: null, chatContextEnabled: { page: true, scope: 'selection' } });
    // "Edit and try again": the request's page, as far as it reached.
    setState({ pageId: 'pg_about', selection: null, chatContextEnabled: { page: true, scope: 'site' } });
    expect(scope()).toBe('site');
    setState({ pageId: 'pg_contact', selection: ref('n_intro'), chatContextEnabled: { page: true, scope: 'page' } });
    expect(scope()).toBe('page');
  });

  it('keeps a question read-only until its author chooses Edit for the draft itself', () => {
    const conversation = { id: 'c_question' };
    setState({ conversation, chatMode: 'ask', chatDrafts: { c_question: 'Can I change this?' } });
    const external = { chatMode: 'edit', selection: ref('heading'), chatContextEnabled: { page: true, scope: 'selection' } } as const;
    setState(external);
    expect(getState().chatMode).toBe('edit');
    expect(getState().chatDraftSettings.c_question.mode).toBe('ask');
    // Changing the target or adding to this text is not consent to edit.
    choose('site');
    setState({ chatDrafts: { c_question: 'Can I change this everywhere?' } });
    expect(getState().chatDraftSettings.c_question.mode).toBe('ask');
    setState({ conversation: { id: 'c_other' } });
    setState({ conversation });
    expect(getState().chatMode).toBe('ask');
    setState(external);
    setState({ chatMode: 'edit' });
    expect(getState().chatDraftSettings.c_question.mode).toBe('edit');
    setState({ chatDrafts: {} });
    setState({ conversation: null });
  });

  it('leaves Try variations behind on changing mode, target or chat', () => {
    setState({ pageId: 'pg_home', selection: ref('heading'), conversation: { id: 'c_element' }, chatMode: 'edit' });
    const arm = () => setState({ chatVariations: 'for this selection' });
    arm();
    setState({ selection: ref('heading') });
    expect(getState().chatVariations).toBe('for this selection');
    setState({ selection: ref('body') });
    expect(getState().chatVariations).toBeNull();
    arm();
    choose('site');
    expect(getState().chatVariations).toBeNull();
    arm();
    setState({ chatMode: 'ask' });
    setState({ chatMode: 'edit' });
    expect(getState().chatVariations).toBeNull();
    arm();
    setState({ conversation: { id: 'c_other' } });
    expect(getState().chatVariations).toBeNull();
    setState({ conversation: null });
  });

  it('restores the mode and reach of text and image drafts together without widening another chat', () => {
    const a = { id: 'c_a' },
      b = { id: 'c_b' };
    setState({ pageId: 'pg_home', selection: null, conversation: a, chatMode: 'ask', chatDrafts: { c_a: 'Is this clear?' } });
    choose('page');
    setState({ conversation: b });
    expect(scope()).toBe('selection');
    setState({ chatMode: 'edit', chatImages: { c_b: ['image'] }, chatTargetSite: 'post' });
    choose('site');
    setState({ conversation: a });
    expect(getState().chatMode).toBe('ask');
    expect(scope()).toBe('page');
    expect(getState().chatTargetSite).toBeNull();
    expect(getState().chatDraftSettings).toEqual({ c_a: { mode: 'ask', pageOnly: true }, c_b: { mode: 'edit' } });
    setState({ conversation: b });
    expect(scope()).toBe('site');
    expect(getState().chatMode).toBe('edit');
    setState({ conversation: a });
    // The selection changed while this draft was put aside. Its site choice can no longer follow it.
    setState({ selection: ref('heading') });
    setState({ conversation: b });
    expect(scope()).toBe('selection');
    expect(getState().chatDraftScopes).toEqual({});
    setState({ chatImages: {} });
    expect(getState().chatDraftSettings).toEqual({ c_a: { mode: 'ask', pageOnly: true } });
    setState({ conversation: a, chatMode: 'edit' });
    expect(getState().chatMode).toBe('edit');
    expect(getState().chatDraftSettings).toEqual({ c_a: { mode: 'edit', pageOnly: true } });
    setState({ chatDrafts: {} });
    expect(getState().chatDraftSettings).toEqual({});
  });

  it('clears a wider draft scope when the editor moves even if the current chat already follows the selection', () => {
    const a = { id: 'c_all' },
      b = { id: 'c_page' };
    setState({ pageId: 'pg_home', selection: null, conversation: a, chatDrafts: { c_all: 'Make it warmer' } });
    choose('site');
    setState({ conversation: b });
    expect(scope()).toBe('selection');
    setState({ pageId: 'pg_about' });
    setState({ conversation: a });
    expect(scope()).toBe('selection');
  });
});
