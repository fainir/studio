import { afterEach, describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { siteTheme } from '@catalogue/index';
import type { AiExample } from '@catalogue/pack';
import { keywordScore, retrieveExamples } from '@agent/examples';

// Phrases theme authors supply as keywords (#6332), checked against fixture examples without a model.

describe('keywordScore', () => {
  it('credits a supplied phrase only when its words are adjacent and in order', () => {
    expect(keywordScore(['floor plan'], 'Show the floor plan')).toBe(2);
    expect(keywordScore(['floor plan'], 'Show the FLOOR   Plan!')).toBe(2);
    expect(keywordScore(['floor plan'], 'Our plan for the floor')).toBe(0);
    expect(keywordScore(['floor plan'], 'A pricing plan')).toBe(0);
    expect(keywordScore(['floor plan'], 'The ground floor')).toBe(0);
    // Never across clauses.
    expect(keywordScore(['floor plan'], 'Redo the floor. Plan the rooms')).toBe(0);
  });

  it('keeps a phrase from scoring for one generic word of it', () => {
    expect(keywordScore(['case study'], 'In case you need it, a contact form')).toBe(0);
    expect(keywordScore(['case study'], 'Study our showcase')).toBe(0);
    expect(keywordScore(['case study'], 'Add a case study')).toBe(2);
    expect(keywordScore(['case study'], 'Add a case-study section')).toBe(2);
    expect(keywordScore(['case study'], 'Two case studies')).toBe(2);
  });

  it('matches joined and plural forms either way', () => {
    for (const ask of ['floor plans', 'compare floor plans', 'compare floorplans', 'a floorplan', 'Floor-plans please'])
      expect(keywordScore(['floor plan'], ask), ask).toBe(2);
    expect(keywordScore(['latest news'], 'latest new products')).toBe(0);
    expect(keywordScore(['research lab'], 'our research labs')).toBe(2);
    expect(keywordScore(['site maps'], 'a sitemap')).toBe(2);
    expect(keywordScore(['site map', 'site maps'], 'site map and site maps')).toBe(2);
    expect(keywordScore(['case study'], 'four case studies')).toBe(2);
    expect(keywordScore(['axi'], 'the axis')).toBe(0);
    // A one-word keyword never matches two request words joined: the author lists the split form when it means it.
    expect(keywordScore(['floorplan'], 'compare floor plans')).toBe(0);
    expect(keywordScore(['online'], 'Move the link on line 2')).toBe(0);
    expect(keywordScore(['homepage', 'home page'], 'a new home page')).toBe(2);
    expect(keywordScore(['plans'], 'one plan')).toBe(1);
    // Short words and -ss endings keep their s.
    expect(keywordScore(['new'], 'latest news')).toBe(0);
    expect(keywordScore(['business'], 'my business')).toBe(1);
  });

  it('normalises non-ASCII words and phrases the same on both sides', () => {
    expect(keywordScore(['étude de cas'], 'Ajoutez une étude de cas client')).toBe(3);
    expect(keywordScore(['étude de cas'], 'AJOUTEZ UNE ÉTUDE DE CAS')).toBe(3);
    // Composed and decomposed accents are one word.
    expect(keywordScore(['étude de cas'], 'une étude de cas')).toBe(3);
    expect(keywordScore(['étude de cas'], 'une étude du cas')).toBe(0);
    expect(keywordScore(['café'], 'notre café')).toBe(1);
    expect(keywordScore(['café'], 'notre cafe')).toBe(0);
    expect(keywordScore(['grundriss'], 'Zeige den Grundriss')).toBe(1);
    expect(keywordScore(['straße'], 'ZUR STRASSE')).toBe(1);
    expect(keywordScore(['straße'], 'ZUR STRAẞE')).toBe(1);
    expect(keywordScore(['ｆｌｏｏｒ ｐｌａｎ'], 'floor plan')).toBe(2);
    // Words inside apostrophes and underscores are words too.
    expect(keywordScore(['étude de cas'], 'un exemple d’étude de cas')).toBe(3);
    expect(keywordScore(['team'], 'Show our team’s profiles')).toBe(1);
    expect(keywordScore(['case study'], 'a case_study block')).toBe(2);
    // Unspaced scripts are split into words too.
    expect(keywordScore(['公司简介'], '请添加公司简介')).toBeGreaterThan(0);
    expect(keywordScore(['公司简介'], '请添加公司')).toBe(0);
    expect(keywordScore(['मंज़िल योजना'], 'मंज़िल योजना दिखाएँ')).toBe(2);
  });

  it('never matches a phrase across a sentence or paragraph', () => {
    expect(keywordScore(['मंज़िल योजना'], 'मंज़िल। योजना')).toBe(0);
    expect(keywordScore(['floor plan'], 'A new floor\n\nplan the rooms')).toBe(0);
    expect(keywordScore(['floor plan'], 'A new floor\nplan')).toBe(2);
    expect(keywordScore(['floor plan'], 'A new floor\u2029plan')).toBe(0);
    expect(keywordScore(['floor plan'], 'The floor, plan it')).toBe(0);
    expect(keywordScore(['floor plan'], 'floor and plan')).toBe(0);
  });

  it('counts each keyword once, whatever form the author listed', () => {
    expect(keywordScore(['plan', 'plans', 'Plan'], 'three plans')).toBe(1);
    expect(keywordScore(['floor plan', 'floorplan', 'plan'], 'compare floor plans')).toBe(3);
    expect(keywordScore(['', '  ', '!'], 'anything')).toBe(0);
    // Whichever order the aliases come in, the one the request uses counts.
    expect(keywordScore(['ataglance', 'at a glance'], 'at a glance')).toBe(3);
    expect(keywordScore(['at a glance', 'ataglance'], 'at a glance')).toBe(3);
    expect(keywordScore(['ataglance', 'at a glance'], 'an ataglance view')).toBe(3);
  });
});

describe('retrieveExamples with supplied phrases', () => {
  const state = createStarterState('business', 'Test', false);
  const theme = siteTheme(state);
  const original = theme.aiProfile.examples;
  afterEach(() => {
    theme.aiProfile.examples = original;
  });

  /** The theme's own valid examples, on two different components (0 and 1), re-keyworded in order. */
  function fixture(...examples: [component: 0 | 1, id: string, keywords: string[]][]) {
    const valid = retrieveExamples(state, (original ?? []).flatMap((e) => e.keywords).join(' '), 50);
    const pair = [valid[0], valid[1]];
    expect(pair[0].componentId).not.toBe(pair[1].componentId);
    theme.aiProfile.examples = examples.map(([c, id, keywords]): AiExample => ({ ...pair[c], id, keywords }));
  }

  it('ranks the exact phrase above a competing generic word', () => {
    fixture([0, 'generic', ['plan']], [1, 'phrase', ['floor plan', 'layout']]);
    const ids = (ask: string, limit = 3) => retrieveExamples(state, ask, limit).map((e) => e.id);
    expect(ids('Show the floor plan')).toEqual(['phrase', 'generic']);
    expect(ids('compare floorplans')).toEqual(['phrase']);
    expect(ids('compare floor plans')).toEqual(['phrase', 'generic']);
    expect(ids('a pricing plan')).toEqual(['generic']);
    expect(ids('Redo the floor. Plan the rooms')).toEqual(['generic']);
    // The result budget still holds.
    expect(ids('Show the floor plan', 1)).toEqual(['phrase']);
  });

  it('puts a keyword the request uses as written ahead of one it uses through a plural', () => {
    fixture([0, 'folded', ['plan']], [1, 'exact', ['plans']]);
    expect(retrieveExamples(state, 'three plans', 3).map((e) => e.id)).toEqual(['exact', 'folded']);
    expect(retrieveExamples(state, 'one plan', 3).map((e) => e.id)).toEqual(['folded', 'exact']);
  });

  it('keeps one result per component, in deterministic order', () => {
    fixture([0, 'first', ['case study']], [0, 'better', ['case study', 'client']], [1, 'other', ['case study']]);
    const ids = (ask: string) => retrieveExamples(state, ask, 5).map((e) => e.id);
    expect(ids('Add a case study')).toEqual(['first', 'other']);
    expect(ids('Add a client case study')).toEqual(['better', 'other']);
    expect(ids('Just in case, a contact form')).toEqual([]);
  });

  it('retrieves by a non-English phrase', () => {
    fixture([0, 'generic', ['cas']], [1, 'phrase', ['étude de cas']]);
    expect(retrieveExamples(state, 'Ajoutez une Étude de cas', 3).map((e) => e.id)).toEqual(['phrase', 'generic']);
    expect(retrieveExamples(state, 'une étude', 3)).toEqual([]);
  });
});
